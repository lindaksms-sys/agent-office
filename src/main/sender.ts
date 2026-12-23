import { createHash, randomBytes } from 'node:crypto'
import { deliveryTarget } from '@shared/delivery'
import { SENDER_VERSION, staysHere, type HeldPost, type HeldRecord, type SenderReport, type SenderStatus } from '@shared/sender'
import type { Approval } from '@shared/types'
import { connectionStatuses, saveSenderAccount, senderAccount, signInFor } from './connections'
import { isPostingId, POSTING_IDS, type PostingId } from './connections/send'
import type { WebsiteAccount } from './connections/website'

/**
 * The app's side of the sender in the user's Cloudflare account: putting it there, handing approved posts over
 * and asking how they went. What runs there is src/sender.
 */

type Fetch = typeof fetch

/** What's kept (encrypted) about the sender. */
export interface SenderAccount {
  /** e.g. https://agent-office-sender.example.workers.dev */
  url: string
  /** What the sender checks before it does anything. Only this app and the sender have it. */
  key: string
  /** The version the sender last said it was. */
  version: number
  /** Which sign-ins it has been given, each as a fingerprint so a changed one is noticed. */
  given: Partial<Record<PostingId, string>>
}

const CLOUDFLARE = 'https://api.cloudflare.com/client/v4'
/** The sender's name in the user's Cloudflare account. */
export const SENDER_NAME = 'agent-office-sender'

/** Someone else's sender, or one from before the app was reinstalled, is already in the account. */
export class SenderTaken extends Error {}

/** The sender answered and said no, so what it was asked to do certainly hasn't been done. */
export class SenderRefusal extends Error {
  constructor(
    message: string,
    /** True when it said no because of something it already has. */
    readonly clash = false
  ) {
    super(message)
  }
}

// Putting it there

interface CloudflareAnswer {
  ok: boolean
  status: number
  result: unknown
  message: string
}

async function cloudflare(token: string, fetchImpl: Fetch, method: string, path: string, body?: unknown): Promise<CloudflareAnswer> {
  let res: Response
  try {
    res = await fetchImpl(`${CLOUDFLARE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(60_000)
    })
  } catch {
    throw new Error("Couldn't reach Cloudflare. Check your internet connection and try again.")
  }
  const said = (await res.json().catch(() => ({}))) as { success?: boolean; result?: unknown; errors?: { message?: string }[] }
  return { ok: res.ok && said.success !== false, status: res.status, result: said.result, message: said.errors?.[0]?.message ?? '' }
}

function refused(answer: CloudflareAnswer, doing: string): Error {
  if (answer.status === 401 || answer.status === 403) {
    return new Error("Cloudflare didn't accept that token. Make a new one with the link above, change nothing on the page and copy all of it.")
  }
  return new Error(`Cloudflare couldn't ${doing}${answer.message ? `: ${answer.message}` : ` (error ${answer.status})`}`)
}

/**
 * Puts the sender in the user's Cloudflare account, or a newer one in place of an older one. The token is used
 * for this and then forgotten. `saved` is the sender this app already has: its key is kept, so everything it
 * holds stays put.
 */
export async function installSender(
  token: string,
  script: string,
  opts: { saved?: Pick<SenderAccount, 'url' | 'key'>; replace?: boolean; fetchImpl?: Fetch } = {}
): Promise<{ url: string; key: string }> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const pasted = token.trim()
  if (!pasted || /\s/.test(pasted)) throw new Error('Paste the whole token from Cloudflare, with no spaces.')
  const ask = (method: string, path: string, body?: unknown) => cloudflare(pasted, fetchImpl, method, path, body)

  const accounts = await ask('GET', '/accounts?per_page=5')
  if (!accounts.ok) throw refused(accounts, 'say which account the token is for')
  const list = (Array.isArray(accounts.result) ? accounts.result : []) as { id?: unknown }[]
  if (list.length > 1) throw new Error('That token covers more than one Cloudflare account. Make one and choose just the account to use under Account Resources.')
  const accountId = typeof list[0]?.id === 'string' ? list[0].id : ''
  if (!accountId) throw new Error("That token doesn't cover a Cloudflare account. Make a new one with the link above.")
  const workers = `/accounts/${encodeURIComponent(accountId)}/workers`

  const scripts = await ask('GET', `${workers}/scripts`)
  if (!scripts.ok) throw refused(scripts, 'look for an earlier sender')
  const there = (Array.isArray(scripts.result) ? (scripts.result as { id?: unknown }[]) : []).some((s) => s.id === SENDER_NAME)
  if (there && !opts.saved && !opts.replace) {
    throw new SenderTaken('There is already a sender in this account, from another computer or an earlier install. Replacing it drops any posts still waiting there.')
  }

  // Every account can have one address for its Workers. A new account hasn't picked its own yet.
  const domain = await ask('GET', `${workers}/subdomain`)
  let subdomain = String((domain.result as { subdomain?: unknown } | null)?.subdomain ?? '')
  if (!subdomain) {
    subdomain = `office-${randomBytes(5).toString('hex')}`
    const made = await ask('PUT', `${workers}/subdomain`, { subdomain })
    if (!made.ok) throw refused(made, 'set up an address for your account')
  }

  const url = `https://${SENDER_NAME}.${subdomain}.workers.dev`
  // Two senders holding the same posts would post them twice.
  if (opts.saved && opts.saved.url !== url) throw new Error('That token is for a different Cloudflare account. Switch the sender off first, then set it up there.')
  const key = opts.saved?.key ?? randomBytes(32).toString('base64url')
  const form = new FormData()
  const metadata = {
    main_module: 'sender.js',
    compatibility_date: '2026-12-01',
    bindings: [
      { type: 'durable_object_namespace', name: 'BOX', class_name: 'Outbox' },
      { type: 'secret_text', name: 'KEY', text: key }
    ],
    // Its storage is made once, the first time.
    ...(there ? {} : { migrations: { new_tag: 'v1', new_sqlite_classes: ['Outbox'] } }),
    observability: { enabled: false }
  }
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
  form.append('sender.js', new Blob([script], { type: 'application/javascript+module' }), 'sender.js')
  const put = await ask('PUT', `${workers}/scripts/${SENDER_NAME}`, form)
  if (!put.ok) throw refused(put, 'take the sender')
  const opened = await ask('POST', `${workers}/scripts/${SENDER_NAME}/subdomain`, { enabled: true, previews_enabled: false })
  if (!opened.ok) throw refused(opened, 'give the sender its address')
  return { url, key }
}

// Talking to it

const UNREACHABLE = "Couldn't reach your sender on Cloudflare."

/** One question to the sender. Only a refusal in the sender's own words is a SenderRefusal. */
async function call<T>(to: Pick<SenderAccount, 'url' | 'key'>, method: string, path: string, body?: unknown, rev?: number): Promise<T> {
  const file = body instanceof Uint8Array
  let res: Response
  try {
    res = await fetch(`${to.url}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${to.key}`,
        ...(body ? { 'Content-Type': file ? 'application/octet-stream' : 'application/json' } : {}),
        ...(rev ? { 'X-Rev': String(rev) } : {})
      },
      ...(body ? { body: file ? (body as BodyInit) : JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(file ? 180_000 : 30_000)
    })
  } catch {
    throw new Error(`${UNREACHABLE} Check your internet connection.`)
  }
  const said = (await res.json().catch(() => null)) as (T & { error?: string }) | null
  if (res.ok && said) return said
  if (said?.error && [400, 409, 413].includes(res.status)) throw new SenderRefusal(said.error, res.status === 409)
  if (res.status === 404) throw new Error("Your sender on Cloudflare isn't there or doesn't know this app. Set it up again in Settings.")
  throw new Error(`${UNREACHABLE} It answered with error ${res.status}.`)
}

let problem = ''
let checked = 0

let lastRev = 0
/** Each change's number is higher than the one before, even if the computer's clock is put back in between. */
const nextRev = () => (lastRev = Math.max(lastRev + 1, Date.now()))

/** Runs something against the sender and remembers whether it could be reached, for the user to see. */
async function withSender<T>(work: (to: SenderAccount) => Promise<T>): Promise<T> {
  const to = senderAccount()
  if (!to) throw new Error("The sender isn't set up.")
  try {
    const result = await work(to)
    problem = ''
    return result
  } catch (err) {
    if (!(err instanceof SenderRefusal)) problem = err instanceof Error ? err.message : String(err)
    throw err
  }
}

const fingerprint = (account: unknown) => createHash('sha256').update(JSON.stringify(account)).digest('hex')

async function noteGiven(id: PostingId, mark: string | null): Promise<void> {
  const to = senderAccount()
  if (!to) return
  const { [id]: _old, ...given } = to.given
  await saveSenderAccount({ ...to, given: mark ? { ...given, [id]: mark } : given })
}

/** Hands over a website sign-in made just for the sender. */
export async function giveWebsiteSignIn(account: WebsiteAccount): Promise<void> {
  await withSender((to) => call(to, 'PUT', '/sign-ins/website', account))
  await noteGiven('website', 'own')
}

/** What the orchestrator uses to have posts held elsewhere. */
export interface PostHolder {
  status(): SenderStatus | null
  /** True when the sender can take this post. */
  takes(approval: Approval): boolean
  look(): Promise<HeldRecord[]>
  /** Sees to it that the sender has the current sign-ins for these platforms and none for others. */
  signIns(needed: Set<string>): Promise<void>
  /** Hands a post over. Throws a SenderRefusal only when the sender certainly hasn't got it. */
  hold(post: Omit<HeldPost, 'rev'>): Promise<void>
  /** Gets a post back. Throws when it's going out or has gone, or when there's no way to know. */
  takeBack(id: string): Promise<void>
  forget(id: string): Promise<void>
}

export function senderStatus(): SenderStatus | null {
  const to = senderAccount()
  if (!to) return null
  return {
    address: new URL(to.url).host,
    problem,
    old: checked > 0 && to.version < SENDER_VERSION,
    needsWebsite: !to.given.website && connectionStatuses().some((c) => c.id === 'website' && c.connected)
  }
}

/** `file` reads the picture or video attached to a post. */
export function postHolder(file: (post: Omit<HeldPost, 'rev'>) => Uint8Array): PostHolder {
  return {
    status: senderStatus,
    takes: (approval) => {
      const status = senderStatus()
      return !!status && isPostingId(deliveryTarget(approval)) && !staysHere(approval, status)
    },
    look: () =>
      withSender(async (to) => {
        const report = await call<SenderReport>(to, 'GET', '/status')
        checked = Date.now()
        // One that was deleted and set up again has none of the sign-ins it was given before.
        const given = Object.fromEntries(Object.entries(to.given).filter(([id]) => report.signIns.includes(id)))
        if (report.version !== to.version || Object.keys(given).length < Object.keys(to.given).length) {
          await saveSenderAccount({ ...to, version: report.version, given })
        }
        return report.posts
      }),
    signIns: (needed) =>
      withSender(async (to) => {
        for (const id of POSTING_IDS) {
          // The website sign-in is the sender's own. It stays until the user disconnects their website.
          if (id === 'website') {
            if (!to.given.website || connectionStatuses().some((c) => c.id === 'website' && c.connected)) continue
          }
          const account = id !== 'website' && needed.has(id) ? signInFor(id) : null
          const mark = account ? fingerprint(account) : null
          if (mark === (to.given[id] ?? null)) continue
          await call(to, account ? 'PUT' : 'DELETE', `/sign-ins/${id}`, account ?? undefined)
          await noteGiven(id, mark)
        }
      }),
    hold: (post) =>
      withSender(async (to) => {
        try {
          if (post.approval.media) await call(to, 'PUT', `/media/${post.id}`, file(post))
          await call(to, 'PUT', `/posts/${post.id}`, { ...post, rev: nextRev() })
        } catch (err) {
          // An earlier try got there after all, so it may well be holding the post. Asking it again will tell.
          if (err instanceof SenderRefusal && err.clash) throw new Error(`Your sender said: ${err.message}`)
          throw err
        }
      }),
    takeBack: (id) => withSender(async (to) => void (await call(to, 'DELETE', `/posts/${id}`, undefined, nextRev()))),
    forget: (id) => withSender(async (to) => void (await call(to, 'DELETE', `/done/${id}`)))
  }
}

/** Sets the sender up, or replaces an old one with this app's version. */
export async function setUpSender(token: string, script: string, replace: boolean): Promise<void> {
  const saved = senderAccount()
  const made = await installSender(token, script, { saved: saved ?? undefined, replace })
  await saveSenderAccount({ ...made, version: SENDER_VERSION, given: saved?.given ?? {} })
  // A new address takes Cloudflare a moment to switch on and longer for an account's very first one.
  for (let tries = 0; tries < 12; tries++) {
    const up = await call(made, 'GET', '/status').then(
      () => true,
      () => false
    )
    if (up) {
      problem = ''
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 5000))
  }
  problem = 'Cloudflare is still switching your sender on. That can take a few minutes. Posts wait on this computer until it answers.'
}

/** Has the sender forget everything, then forgets the sender. `gone` skips asking, for one the user has deleted. */
export async function clearSender(gone: boolean): Promise<void> {
  if (!gone) {
    try {
      await withSender((to) => call(to, 'DELETE', '/everything'))
    } catch (err) {
      if (err instanceof SenderRefusal) throw err
      throw new Error(`${err instanceof Error ? err.message : err} Posts it holds may still go out, so it's still switched on here.`)
    }
  }
  await saveSenderAccount(null)
  problem = ''
}
