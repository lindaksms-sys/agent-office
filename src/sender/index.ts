import { isLate, NothingSentError } from '@shared/batches'
import { deliveryTarget } from '@shared/delivery'
import { SENDER_MEDIA_MAX, SENDER_VERSION, type HeldPost, type HeldRecord, type SenderReport } from '@shared/sender'
import { isPostingId, sendPost, type PostingAccounts, type PostingId } from '../main/connections/send'
import { renewThreads } from '../main/connections/threads'
import { needsRenewal, renewWebsite, signOutWebsite, type WebsiteAccount } from '../main/connections/website'

/**
 * The sender, as it runs in the user's own Cloudflare account. It holds posts the user has already approved and
 * sends each one at its time. It never decides anything: only the app, which holds the key, can put a post in,
 * and a post only ever goes out once.
 *
 * It's one Worker, which checks the key, in front of one Durable Object, which is a small private store with an
 * alarm clock. There's only ever one of the object, so two things can't happen to a post at the same time.
 */

/** The parts of a Durable Object's storage this uses. */
export interface Storage {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  delete(key: string | string[]): Promise<unknown>
  list<T>(options: { prefix: string }): Promise<Map<string, T>>
  setAlarm(at: number): Promise<void>
  deleteAlarm(): Promise<void>
  deleteAll(): Promise<void>
  /** Resolves once everything written so far is safely stored. */
  sync(): Promise<void>
}

export interface Env {
  /** The key the app made. Only this app and this Worker have it. */
  KEY: string
  BOX: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } }
}

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** Stored values can be up to 2 MB, so files are kept in pieces. */
const PIECE = 1024 * 1024
/** How long a post that was taken back is remembered, so a late copy of it can't slip in again. */
const REMEMBER_MS = 2 * DAY

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const refuse = (status: number, error: string) => json({ error }, status)

const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

/** Compares without giving away, by how long it takes, how much of a guess was right. */
async function sameKey(given: string, key: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(given), digest(key)])
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const given = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? ''
    // Anyone without the key learns nothing, not even what this is.
    if (!env.KEY || !given || !(await sameKey(given, env.KEY))) return new Response('Not found', { status: 404 })
    return env.BOX.get(env.BOX.idFromName('outbox')).fetch(request)
  }
}

type Kept = HeldPost & Omit<HeldRecord, 'id'> & { tryAt: number }

export class Outbox {
  private readonly storage: Storage

  constructor(
    state: { storage: Storage },
    private readonly env: Pick<Env, 'KEY'>
  ) {
    this.storage = state.storage
  }

  async fetch(request: Request): Promise<Response> {
    await this.mine()
    const { pathname } = new URL(request.url)
    const [, what = '', id = ''] = /^\/([a-z-]+)(?:\/([A-Za-z0-9_-]{1,80}))?$/.exec(pathname) ?? []
    const how = `${request.method} ${what}`
    if (how === 'GET status') return json(await this.report())
    if (how === 'DELETE everything') return this.clear()
    if (how === 'PUT media' && id) return this.keepMedia(id, new Uint8Array(await request.arrayBuffer()))
    if (how === 'PUT posts' && id) return this.keepPost(id, (await request.json()) as HeldPost)
    if (how === 'DELETE posts' && id) return this.takeBack(id, Number(request.headers.get('X-Rev')) || 0)
    if (how === 'DELETE done' && id) return this.forget(id)
    if (what === 'sign-ins' && isPostingId(id)) {
      if (request.method === 'PUT') return this.keepSignIn(id, (await request.json()) as PostingAccounts[PostingId])
      if (request.method === 'DELETE') return this.dropSignIn(id)
    }
    return refuse(404, 'Not found')
  }

  /** Someone who sets the sender up again has a new key. What an earlier owner left can't be theirs, so it goes. */
  private async mine(): Promise<void> {
    const owner = hex(await digest(`owner:${this.env.KEY}`))
    const was = await this.storage.get<string>('owner')
    if (was === owner) return
    if (was) await this.storage.deleteAll()
    await this.storage.put('owner', owner)
  }

  private async posts(): Promise<Kept[]> {
    return [...(await this.storage.list<Kept>({ prefix: 'post:' })).values()]
  }

  private async report(): Promise<SenderReport> {
    const posts = (await this.posts()).map(({ id, state, at, detail, link, note, late }) => ({ id, state, at, detail, link, note, late }))
    const signIns = [...(await this.storage.list({ prefix: 'sign-in:' })).keys()].map((k) => k.slice('sign-in:'.length))
    return { version: SENDER_VERSION, posts, signIns }
  }

  private async keepPost(id: string, post: HeldPost): Promise<Response> {
    const old = await this.storage.get<Kept>(`post:${id}`)
    if (old && old.state !== 'waiting') return refuse(409, 'That post has already gone out or is going out now.')
    const gone = await this.storage.get<{ rev: number }>(`gone:${id}`)
    if (post.rev <= Math.max(gone?.rev ?? 0, old?.rev ?? 0)) return refuse(409, 'A newer change to that post is already here.')
    if (!isPostingId(deliveryTarget(post.approval)) || !Number.isFinite(post.approval.sendAt)) return refuse(400, "That isn't a post this can send.")
    // The words never go out without the file that belongs to them.
    if (post.approval.media && !(await this.media(id, post.approval.media.size))) return refuse(400, "The post's file isn't here.")
    if (!post.approval.media) await this.dropMedia(id)
    const kept: Kept = { ...post, id, state: 'waiting', at: Date.now(), detail: '', tryAt: post.approval.sendAt }
    await this.storage.put(`post:${id}`, kept)
    await this.wake()
    return json({ ok: true })
  }

  /** Gives a post back to the app, which may then change it, drop it or send it itself. Only while it hasn't gone out. */
  private async takeBack(id: string, rev: number): Promise<Response> {
    const post = await this.storage.get<Kept>(`post:${id}`)
    if (post && post.state !== 'waiting') return refuse(409, 'That post has already gone out or is going out now.')
    await this.storage.put(`gone:${id}`, { rev: Math.max(rev, post?.rev ?? 0), at: Date.now() })
    await this.storage.delete(`post:${id}`)
    await this.dropMedia(id)
    await this.wake()
    return json({ ok: true })
  }

  /** The app has seen how a post went, so it needn't be kept any longer. */
  private async forget(id: string): Promise<Response> {
    const post = await this.storage.get<Kept>(`post:${id}`)
    if (post?.state === 'sent' || post?.state === 'failed') {
      await this.storage.put(`gone:${id}`, { rev: post.rev, at: Date.now() })
      await this.storage.delete(`post:${id}`)
    }
    return json({ ok: true })
  }

  /** Forgets everything, sign-ins included. Refused while a post is on its way out. */
  private async clear(): Promise<Response> {
    if ((await this.posts()).some((p) => p.state === 'sending')) return refuse(409, 'A post is going out right now. Try again in a minute.')
    const website = await this.signIn<WebsiteAccount>('website')
    await this.storage.deleteAlarm()
    await this.storage.deleteAll()
    if (website) await signOutWebsite(website)
    return json({ ok: true })
  }

  // Files

  private async keepMedia(id: string, data: Uint8Array): Promise<Response> {
    if (data.length === 0 || data.length > SENDER_MEDIA_MAX) return refuse(413, 'That file is too big to hold.')
    const post = await this.storage.get<Kept>(`post:${id}`)
    if (post) return refuse(409, 'Take the post back before changing its file.')
    await this.dropMedia(id)
    for (let at = 0; at < data.length; at += PIECE) {
      await this.storage.put(`media:${id}:${String(at / PIECE).padStart(3, '0')}`, data.slice(at, at + PIECE))
    }
    return json({ ok: true })
  }

  /** The whole file, or null when any of it is missing. */
  private async media(id: string, size: number): Promise<Uint8Array | null> {
    const pieces = [...(await this.storage.list<Uint8Array>({ prefix: `media:${id}:` })).values()]
    if (pieces.reduce((sum, p) => sum + p.length, 0) !== size) return null
    const data = new Uint8Array(size)
    let at = 0
    for (const piece of pieces) {
      data.set(piece, at)
      at += piece.length
    }
    return data
  }

  private async dropMedia(id: string): Promise<void> {
    const keys = [...(await this.storage.list({ prefix: `media:${id}:` })).keys()]
    if (keys.length > 0) await this.storage.delete(keys)
  }

  // Sign-ins are encrypted with the key, on top of Cloudflare's own encryption of what's stored.

  private async cipher(): Promise<CryptoKey> {
    return crypto.subtle.importKey('raw', await digest(`sign-ins:${this.env.KEY}`), 'AES-GCM', false, ['encrypt', 'decrypt'])
  }

  private async saveSignIn(id: PostingId, account: unknown): Promise<void> {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const text = new TextEncoder().encode(JSON.stringify(account))
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.cipher(), text))
    await this.storage.put(`sign-in:${id}`, { iv, data })
  }

  private async signIn<T>(id: PostingId): Promise<T | undefined> {
    const saved = await this.storage.get<{ iv: Uint8Array<ArrayBuffer>; data: Uint8Array<ArrayBuffer> }>(`sign-in:${id}`)
    if (!saved) return undefined
    const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv }, await this.cipher(), saved.data)
    return JSON.parse(new TextDecoder().decode(text)) as T
  }

  private async keepSignIn(id: PostingId, account: unknown): Promise<Response> {
    const old = id === 'website' ? await this.signIn<WebsiteAccount>('website') : undefined
    await this.saveSignIn(id, account)
    if (old) await signOutWebsite(old)
    await this.wake()
    return json({ ok: true })
  }

  private async dropSignIn(id: PostingId): Promise<Response> {
    const old = id === 'website' ? await this.signIn<WebsiteAccount>('website') : undefined
    await this.storage.delete(`sign-in:${id}`)
    if (old) await signOutWebsite(old)
    return json({ ok: true })
  }

  /** The website sign-in, renewed if it's about to run out. Each one only works once, so the new one is saved first. */
  private async freshWebsite(): Promise<WebsiteAccount> {
    const saved = await this.signIn<WebsiteAccount>('website')
    if (!saved) throw new Error('The account this would go out through is no longer connected.')
    if (!needsRenewal(saved, Date.now())) return saved
    const renewed = await renewWebsite(saved)
    await this.saveSignIn('website', renewed)
    await this.storage.sync()
    return renewed
  }

  // Sending

  /** Sets the alarm for whatever comes next: a post, or renewing the Threads sign-in. */
  private async wake(): Promise<void> {
    const waiting = (await this.posts()).filter((p) => p.state === 'waiting' || p.state === 'sending').map((p) => p.tryAt)
    if (waiting.length === 0) return this.storage.deleteAlarm()
    // While posts are waiting, look in once a day so the Threads sign-in never gets near running out.
    await this.storage.setAlarm(Math.max(Date.now(), Math.min(...waiting, Date.now() + DAY)))
  }

  /** Rings at the time of the next post. Sends one post at a time and sets the alarm again for the rest. */
  async alarm(): Promise<void> {
    await this.mine()
    const posts = await this.posts()
    // Only one alarm runs at a time, so a post still marked as going out was cut off halfway. It may have gone.
    for (const post of posts.filter((p) => p.state === 'sending')) {
      await this.finish(post, { state: 'failed', detail: 'Lost contact while this was going out. Check your account before you try again, in case it did go out.' })
    }
    const due = posts.filter((p) => p.state === 'waiting' && p.tryAt <= Date.now()).sort((a, b) => a.approval.sendAt - b.approval.sendAt)[0]
    if (due) await this.send(due)
    else await this.tidy()
    await this.wake()
  }

  private async send(post: Kept): Promise<void> {
    if (isLate(post.approval.sendAt, Date.now())) {
      return this.finish(post, { state: 'failed', late: true, detail: post.detail })
    }
    // Written down for certain before anything is sent, so nothing that happens next can send it twice.
    await this.storage.put(`post:${post.id}`, { ...post, state: 'sending', at: Date.now() })
    await this.storage.sync()
    try {
      const target = deliveryTarget(post.approval) as PostingId
      const account = await this.signIn(target)
      const file = post.approval.media
      const data = file ? await this.media(post.id, file.size) : null
      if (file && !data) throw new Error("The picture or video for this post is missing, so it wasn't posted.")
      const sent = await sendPost(post.approval, account ? ({ [target]: account } as PostingAccounts) : {}, {
        title: post.title,
        notes: post.notes,
        ...(file && data ? { media: { ...file, data } } : {}),
        freshWebsite: () => this.freshWebsite()
      })
      await this.finish(post, { state: 'sent', ...sent })
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      if (err instanceof NothingSentError) {
        // Nothing went out, so it's safe to have another go in a minute.
        await this.storage.put(`post:${post.id}`, { ...post, state: 'waiting', detail, tryAt: Date.now() + MINUTE })
        return
      }
      await this.finish(post, { state: 'failed', detail })
    }
  }

  private async finish(post: Kept, how: Omit<HeldRecord, 'id' | 'at'>): Promise<void> {
    await this.storage.put(`post:${post.id}`, { ...post, link: undefined, note: undefined, ...how, at: Date.now() })
    await this.dropMedia(post.id)
  }

  /** Small jobs for when no post is due. */
  private async tidy(): Promise<void> {
    const threads = await this.signIn<NonNullable<PostingAccounts['threads']>>('threads')
    const renewed = threads && (await renewThreads(threads))
    if (renewed) await this.saveSignIn('threads', renewed)
    for (const [key, { at }] of await this.storage.list<{ at: number }>({ prefix: 'gone:' })) {
      if (Date.now() - at > REMEMBER_MS) await this.storage.delete(key)
    }
  }
}
