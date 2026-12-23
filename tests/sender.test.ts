import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectAccount, disconnect, initConnections, saveSenderAccount, senderAccount } from '../src/main/connections'
import { setHost } from '../src/main/host'
import { nodeHost } from '../src/main/hosts/node'
import { Orchestrator, type OfficeState } from '../src/main/orchestrator'
import { clearSender, installSender, postHolder, SENDER_NAME, SenderTaken } from '../src/main/sender'
import worker, { Outbox, type Env, type Storage } from '../src/sender'
import { AGENTS } from '../src/shared/agents'
import { SENDER_MEDIA_MAX, SENDER_VERSION, staysHere } from '../src/shared/sender'
import type { Approval } from '../src/shared/types'

const NOW = new Date(2026, 11, 22, 8, 0).getTime()
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const URL_ = 'https://agent-office-sender.bakerco.workers.dev'
const KEY = 'test-key'

/** Cloudflare's storage for a Durable Object, near enough. Values are copied in and out, as they are there. */
function storage() {
  const kept = new Map<string, unknown>()
  let alarm: number | null = null
  const store: Storage = {
    get: async <T>(key: string) => structuredClone(kept.get(key)) as T | undefined,
    put: async (key, value) => void kept.set(key, structuredClone(value)),
    delete: async (key) => void [key].flat().forEach((k) => kept.delete(k)),
    list: async <T>({ prefix }: { prefix: string }) =>
      new Map([...kept].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, structuredClone(v) as T])),
    setAlarm: async (at) => void (alarm = at),
    deleteAlarm: async () => void (alarm = null),
    deleteAll: async () => kept.clear(),
    sync: async () => {}
  }
  return { store, kept, alarm: () => alarm, rang: () => void (alarm = null) }
}

/** The sender in Cloudflare and Threads, both behind one stand-in for the internet. */
function internet() {
  const cloud = storage()
  let env: Env
  let box: Outbox
  /** Starts the sender, as Cloudflare does whenever it's needed. */
  const start = (key: string) => {
    box = new Outbox({ storage: cloud.store }, { KEY: key })
    env = { KEY: key, BOX: { idFromName: (n) => n, get: () => ({ fetch: (r) => box.fetch(r) }) } }
  }
  start(KEY)
  const state = {
    posted: [] as string[],
    asked: [] as string[],
    /** Set to lose the connection: before the sender hears a request, or on the way back. */
    lose: null as null | ((request: string) => 'before' | 'after' | null),
    publish: null as null | (() => Response | Promise<Response>)
  }
  const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
  const fake = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input))
    if (url.origin === URL_) {
      const request = `${init?.method} ${url.pathname}`
      state.asked.push(request)
      const lost = state.lose?.(request)
      if (lost === 'before') throw new TypeError('fetch failed')
      const { signal: _signal, ...rest } = init ?? {}
      const res = await worker.fetch(new Request(url, rest), env)
      if (lost === 'after') throw new TypeError('fetch failed')
      return res
    }
    if (url.pathname.endsWith('/me')) return answer({ id: '1', username: 'bakerco' })
    if (url.pathname.endsWith('/refresh_access_token')) return answer({ access_token: 'renewed', expires_in: 60 * 24 * 3600 })
    if (url.pathname.endsWith('/threads')) return answer({ id: String(new URLSearchParams(String(init?.body)).get('text')) })
    if (url.pathname.endsWith('/threads_publish')) {
      const odd = await state.publish?.()
      if (odd) return odd
      state.posted.push(String(new URLSearchParams(String(init?.body)).get('creation_id')))
      return answer({ id: 'p1' })
    }
    return answer({ status: 'FINISHED', permalink: 'https://www.threads.com/@bakerco/post/1' })
  }
  vi.stubGlobal('fetch', vi.fn(fake))
  return {
    ...state,
    state,
    cloud,
    start,
    /** Moves the clock on, ringing the sender's alarm each time it's due. */
    async until(at: number) {
      for (let alarm = cloud.alarm(); alarm !== null && alarm <= at; alarm = cloud.alarm()) {
        vi.setSystemTime(Math.max(alarm, Date.now()))
        cloud.rang()
        await box.alarm()
      }
      vi.setSystemTime(at)
    },
    ring: () => box.alarm(),
    ask: (method: string, path: string, body?: unknown, key = KEY) =>
      worker.fetch(new Request(`${URL_}${path}`, { method, headers: { Authorization: `Bearer ${key}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), env)
  }
}

let dir = ''
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  dir = mkdtempSync(join(tmpdir(), 'office-sender-'))
  setHost(nodeHost({ dataDir: dir, passphrase: 'correct horse battery staple' }))
  await initConnections()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  rmSync(dir, { recursive: true, force: true })
})

/** An office with a batch of Threads posts, due an hour apart from 9:00 and a sender to hold them. */
async function office(count = 2) {
  const net = internet()
  await connectAccount('threads', '', '', 'token')
  await saveSenderAccount({ url: URL_, key: KEY, version: SENDER_VERSION, given: {} })
  let saved: OfficeState | null = null
  const fromHere: string[] = []
  const open = (state: Partial<OfficeState>) =>
    new Orchestrator({
      agents: AGENTS,
      load: () => ({ tasks: [], approvals: [], settings: { model: 'm', effort: 'medium', autopilot: false, searchLimit: 20, blogRules: '' }, ...state }),
      save: (s) => void (saved = JSON.parse(JSON.stringify(s)) as OfficeState),
      getApiKey: () => 'key',
      run: async (_k, _a, _t, _s, cb) => {
        const posts = Array.from({ length: count }, (_, i) => ({ channel: 'Threads post', destination: 'Threads', content: `Post ${i + 1}`, sendAt: NOW + (i + 1) * HOUR }))
        cb.onBatchRequest!({ name: 'January', reason: 'Why', posts })
        return { output: 'Done', approvalsRequested: 1 }
      },
      onChange: () => {},
      connections: () => [{ id: 'threads', connected: true, account: 'bakerco' }],
      canDeliver: () => true,
      sender: postHolder(() => new Uint8Array([1, 2, 3])),
      deliver: async (a) => {
        fromHere.push(a.content)
        return { detail: 'Posted' }
      }
    })
  let o = open({})
  o.createTask({ title: 'Schedule these', brief: '', assignee: 'social', tags: [] })
  await new Promise((r) => setTimeout(r, 0))
  const posts = () => o.snapshot().approvals as Approval[]
  return {
    net,
    fromHere,
    posts,
    app: () => o,
    /** Closes the app and opens it again with what it had saved. */
    reopen: () => void (o = open(saved!)),
    approve: async () => {
      o.decideBatch(posts()[0].batch!.id, true)
      await o.syncHeld()
    }
  }
}

describe('posts held by the sender', () => {
  it('go out at their times with the app closed and the app hears about it later', async () => {
    const { net, posts, app, approve, reopen, fromHere } = await office()
    await app().syncHeld()
    expect(net.asked.filter((r) => r.startsWith('PUT'))).toEqual([])

    await approve()
    expect(posts().map((p) => p.held)).toEqual(['held', 'held'])
    await net.until(NOW + HOUR - 1)
    expect(net.posted).toEqual([])
    await net.until(NOW + 3 * HOUR)
    expect(net.posted).toEqual(['Post 1', 'Post 2'])

    reopen()
    await Promise.all([app().syncHeld(), app().sendDue()])
    await app().sendDue()
    expect(fromHere).toEqual([])
    expect(posts()[0]).toMatchObject({ delivery: { state: 'sent', detail: 'Posted on Threads as @bakerco', at: NOW + HOUR, link: 'https://www.threads.com/@bakerco/post/1' } })
    expect(posts().map((p) => p.held)).toEqual([undefined, undefined])
    // Nothing is left there once the app knows and no sign-in once nothing needs it.
    expect([...net.cloud.kept.keys()].filter((k) => /^(post|sign-in|media):/.test(k))).toEqual([])
  })

  it('never go out from both places when the answer to a hand-over is lost', async () => {
    const { net, posts, app, approve, fromHere } = await office(1)
    // The post arrives, but the app never hears that it did.
    let lost = false
    net.state.lose = (r) => {
      if (r.startsWith('PUT /posts')) lost = true
      return lost ? 'after' : null
    }
    await approve()
    expect(posts()[0].held).toBe('going')
    await net.until(NOW + HOUR + MINUTE)
    // The app can't tell yet, so it leaves the post alone even though it's due.
    net.state.lose = () => 'before'
    await app().syncHeld()
    await app().sendDue()
    expect(fromHere).toEqual([])
    expect(app().snapshot().sender?.problem).toContain("Couldn't reach your sender")
    net.state.lose = null
    await app().syncHeld()
    expect(net.posted).toEqual(['Post 1'])
    expect(posts()[0].delivery?.state).toBe('sent')
  })

  it('go out from the computer when the sender never got them', async () => {
    const { net, posts, app, approve, fromHere } = await office(1)
    net.state.lose = (r) => (r.startsWith('PUT /posts') ? 'before' : null)
    await approve()
    expect(posts()[0].held).toBe('going')
    await net.until(NOW + HOUR + MINUTE)
    await app().syncHeld()
    await app().sendDue()
    expect(fromHere).toEqual(['Post 1'])
    // The lost hand-over turning up late is turned away.
    const late = { id: posts()[0].id, rev: NOW, approval: { channel: 'Threads post', destination: 'Threads', content: 'Post 1', sendAt: NOW + 2 * HOUR }, title: '', notes: '' }
    expect((await net.ask('PUT', `/posts/${late.id}`, late)).status).toBe(409)
    expect(net.posted).toEqual([])
  })

  it('are got back before they change and handed over again', async () => {
    const { net, posts, app, approve } = await office(1)
    await approve()
    const { id } = posts()[0]
    net.state.lose = () => 'before'
    expect(await app().changePost(id, () => app().editApproval(id, 'Better'))).toEqual({ problem: expect.stringContaining('Nothing was changed') })
    expect(posts()[0]).toMatchObject({ content: 'Post 1', held: 'held' })

    net.state.lose = null
    vi.setSystemTime(NOW + MINUTE)
    await app().changePost(id, () => app().editApproval(id, 'Better'))
    await app().syncHeld()
    expect(posts()[0]).toMatchObject({ content: 'Better', held: 'held' })
    await net.until(NOW + 2 * HOUR)
    expect(net.posted).toEqual(['Better'])
    expect(await app().changePost(id, () => app().editApproval(id, 'Too late'))).toEqual({ problem: expect.stringContaining('already gone out') })
  })

  it("don't go out once they're taken off the schedule", async () => {
    const { net, posts, app, approve } = await office()
    await approve()
    await app().changePost(posts()[0].id, () => app().cancelScheduled(posts()[0].id))
    await app().syncHeld()
    await net.until(NOW + 3 * HOUR)
    expect(net.posted).toEqual(['Post 2'])
  })

  it('are tried again only when nothing went out', async () => {
    const { net, posts, app, approve } = await office()
    await approve()
    let tries = 0
    net.state.publish = () => (++tries === 1 ? Promise.reject(new TypeError('fetch failed')) : new Response('{"error":{"message":"No"}}', { status: 400 }))
    await net.until(NOW + 5 * HOUR)
    await app().syncHeld()
    expect(tries).toBe(2)
    expect(net.posted).toEqual([])
    expect(posts().map((p) => p.delivery?.state)).toEqual(['failed', 'failed'])
  })

  it('are not sent again when the sender was cut off halfway', async () => {
    const { net, posts, app, approve } = await office(1)
    await approve()
    const key = `post:${posts()[0].id}`
    net.cloud.kept.set(key, { ...(net.cloud.kept.get(key) as object), state: 'sending' })
    await net.until(NOW + HOUR)
    await app().syncHeld()
    expect(net.posted).toEqual([])
    expect(posts()[0].delivery).toMatchObject({ state: 'failed', detail: expect.stringContaining('Check your account') })
  })

  it('are held for the user when the alarm rings more than an hour late', async () => {
    const { net, posts, app, approve } = await office(1)
    await approve()
    vi.setSystemTime(NOW + 2 * HOUR + MINUTE)
    await net.ring()
    await app().syncHeld()
    expect(net.posted).toEqual([])
    expect(posts()[0].delivery?.detail).toContain("couldn't go out within an hour")
  })

  it('get their sign-ins back after the sender was deleted and set up again', async () => {
    const { net, posts, app, approve } = await office(1)
    await approve()
    net.cloud.kept.clear()
    vi.setSystemTime(NOW + MINUTE)
    await app().syncHeld()
    expect(posts()[0].held).toBe('held')
    await net.until(NOW + HOUR)
    expect(net.posted).toEqual(['Post 1'])
  })

  it('come back to the computer when the sender is switched off', async () => {
    const { net, posts, app, approve } = await office(1)
    await approve()
    net.state.lose = (r) => (r === 'DELETE /everything' ? 'before' : null)
    await expect(app().stopSender(() => clearSender(false), false)).rejects.toThrow('still switched on here')
    expect(posts()[0].held).toBe('held')
    net.state.lose = null
    await app().stopSender(() => clearSender(false), false)
    expect(posts()[0].held).toBeUndefined()
    expect(app().snapshot().sender).toBeNull()
    expect(net.cloud.kept.size).toBe(0)
    expect(net.cloud.alarm()).toBeNull()
  })

  it('have to be checked by the user when a deleted sender may have sent them', async () => {
    const { posts, app, approve, net } = await office()
    await approve()
    net.state.lose = () => 'before'
    vi.setSystemTime(NOW + HOUR + MINUTE)
    await app().stopSender(() => clearSender(true), true)
    expect(posts()[0].delivery).toMatchObject({ state: 'failed', detail: expect.stringContaining('Check your account') })
    expect(posts()[1]).toMatchObject({ status: 'approved' })
    expect(posts()[1].delivery).toBeUndefined()
    expect(posts()[1].held).toBeUndefined()
  })

  it("don't go out through an account the user has disconnected", async () => {
    const { net, posts, app, approve } = await office(1)
    await approve()
    await disconnect('threads')
    await app().syncHeld()
    await net.until(NOW + HOUR)
    await app().syncHeld()
    expect(net.posted).toEqual([])
    expect(posts()[0].delivery?.detail).toContain('no longer connected')
  })
})

describe('the sender', () => {
  it('tells nothing to anyone without the key and keeps sign-ins encrypted', async () => {
    const { net, approve } = await office(1)
    await approve()
    for (const [method, path] of [['GET', '/status'], ['DELETE', '/everything'], ['GET', '/']]) {
      const res = await net.ask(method, path, undefined, 'wrong')
      expect([res.status, await res.text()]).toEqual([404, 'Not found'])
    }
    const stored = net.cloud.kept.get('sign-in:threads') as { data: Uint8Array }
    expect(new TextDecoder().decode(stored.data)).not.toContain('bakerco')
    expect(readFileSync(join(dir, 'connections.bin')).toString('latin1')).not.toContain(KEY)
  })

  it('drops what an earlier owner left when it gets a new key', async () => {
    const { net, approve } = await office(1)
    await approve()
    net.start('new-key')
    expect(await (await net.ask('GET', '/status', undefined, 'new-key')).json()).toEqual({ version: SENDER_VERSION, posts: [], signIns: [] })
  })

  it("leaves big files and blog posts it can't sign in for to the computer", () => {
    const status = { address: '', problem: '', old: false, needsWebsite: true }
    const file = (size: number) => ({ kind: 'video', name: 'a.mp4', mime: 'video/mp4', size }) as Approval['media']
    expect(staysHere({ channel: 'LinkedIn post', destination: 'LinkedIn', media: file(SENDER_MEDIA_MAX + 1) }, status)).toContain('video is too big')
    expect(staysHere({ channel: 'LinkedIn post', destination: 'LinkedIn', media: file(10) }, status)).toBe('')
    expect(staysHere({ channel: 'Blog post', destination: 'Website', media: undefined }, status)).toContain('own sign-in')
  })
})

describe('putting the sender in Cloudflare', () => {
  function cloudflare(opts: { there?: boolean; subdomain?: string; accounts?: number; status?: number } = {}) {
    const calls: { method: string; path: string; body: unknown }[] = []
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace('/client/v4', '')
      calls.push({ method: String(init?.method), path, body: init?.body })
      const result = path === '/accounts'
        ? Array.from({ length: opts.accounts ?? 1 }, (_, i) => ({ id: `acc${i}` }))
        : path.endsWith('/scripts')
          ? opts.there ? [{ id: SENDER_NAME }] : []
          : path.endsWith('/workers/subdomain') && init?.method === 'GET'
            ? { subdomain: opts.subdomain ?? 'bakerco' }
            : {}
      const status = opts.status ?? 200
      return new Response(JSON.stringify({ success: status === 200, result, errors: [] }), { status })
    }) as typeof fetch
    return { calls, fake }
  }
  const metadata = async (calls: { method: string; path: string; body: unknown }[]) => {
    const form = calls.find((c) => c.method === 'PUT' && c.path.endsWith(`/scripts/${SENDER_NAME}`))!.body as FormData
    return JSON.parse(await (form.get('metadata') as Blob).text()) as { migrations?: unknown; bindings: { type: string; text?: string }[] }
  }

  it('sets it up with a new key and its own storage', async () => {
    const { calls, fake } = cloudflare()
    const made = await installSender(' token ', 'code', { fetchImpl: fake })
    expect(made.url).toBe(URL_)
    expect(made.key).toHaveLength(43)
    const sent = await metadata(calls)
    expect(sent.migrations).toEqual({ new_tag: 'v1', new_sqlite_classes: ['Outbox'] })
    expect(sent.bindings.find((b) => b.type === 'secret_text')?.text).toBe(made.key)
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: `/accounts/acc0/workers/scripts/${SENDER_NAME}/subdomain` })
  })

  it('picks an address for an account without one, with nothing about the user in it', async () => {
    const { fake } = cloudflare({ subdomain: '' })
    expect((await installSender('token', 'code', { fetchImpl: fake })).url).toMatch(/^https:\/\/agent-office-sender\.office-[0-9a-f]{10}\.workers\.dev$/)
  })

  it('never replaces a sender it does not know without asking', async () => {
    const { calls, fake } = cloudflare({ there: true })
    await expect(installSender('token', 'code', { fetchImpl: fake })).rejects.toThrow(SenderTaken)
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
    await installSender('token', 'code', { fetchImpl: fake, replace: true })
  })

  it('keeps the key when it updates its own sender and only in the same account', async () => {
    const { calls, fake } = cloudflare({ there: true })
    expect(await installSender('token', 'code', { fetchImpl: fake, saved: { url: URL_, key: KEY } })).toEqual({ url: URL_, key: KEY })
    expect((await metadata(calls)).migrations).toBeUndefined()
    const other = cloudflare({ subdomain: 'other' })
    await expect(installSender('token', 'code', { fetchImpl: other.fake, saved: { url: URL_, key: KEY } })).rejects.toThrow('different Cloudflare account')
    expect(other.calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('says what is wrong with a token', async () => {
    await expect(installSender('token', 'code', { fetchImpl: cloudflare({ status: 403 }).fake })).rejects.toThrow("didn't accept that token")
    await expect(installSender('token', 'code', { fetchImpl: cloudflare({ accounts: 2 }).fake })).rejects.toThrow('more than one')
    expect(senderAccount()).toBeNull()
  })
})
