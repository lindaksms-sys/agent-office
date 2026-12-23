import { describe, expect, it } from 'vitest'
import { answerTool, systemFor, toolSpecs } from '../src/main/agent-tools'
import { connectThreads, postToThreads, renewThreads, THREADS_EXPIRED, type ThreadsAccount } from '../src/main/connections/threads'
import { Orchestrator, type OfficeState } from '../src/main/orchestrator'
import type { RunCallbacks } from '../src/main/runner'
import { AGENTS } from '../src/shared/agents'
import { deliveryTarget } from '../src/shared/delivery'
import { captionsBetween } from '../src/shared/recording'
import { cleanBatch, clockTime, LATE_MS, NothingSentError, readClockTime, type BatchPost, type BatchRequest } from '../src/shared/batches'
import { threadsLength } from '../src/shared/threads'
import type { Approval, ConnectionStatus } from '../src/shared/types'

const HOST = 'https://graph.threads.com'
const DAY = 24 * 60 * 60 * 1000
const NOW = new Date(2026, 11, 22, 8, 0).getTime()

type Step = 'me' | 'refresh' | 'create' | 'status' | 'publish' | 'permalink'

/** Plays the part of Threads' servers. */
function service(opts: { statuses?: string[]; error?: { at: Step; status?: number; code?: number; message?: string }; drop?: Step } = {}) {
  const calls: { step: Step; url: string; params: Record<string, string> }[] = []
  const statuses = [...(opts.statuses ?? ['FINISHED'])]
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const fields = url.searchParams.get('fields')
    const step: Step = url.pathname.endsWith('/refresh_access_token')
      ? 'refresh'
      : url.pathname.endsWith('/threads_publish')
        ? 'publish'
        : url.pathname.endsWith('/threads')
          ? 'create'
          : fields === 'status,error_message'
            ? 'status'
            : fields === 'permalink'
              ? 'permalink'
              : 'me'
    calls.push({ step, url: url.origin + url.pathname, params: Object.fromEntries(init?.body ? new URLSearchParams(String(init.body)) : url.searchParams) })
    if (opts.drop === step) throw new TypeError('fetch failed')
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
    if (opts.error?.at === step) return json(opts.error.status ?? 400, { error: { code: opts.error.code ?? 1, message: opts.error.message ?? 'Nope' } })
    if (step === 'me') return json(200, { id: '9007199254740993123', username: 'bakerco' })
    if (step === 'refresh') return json(200, { access_token: 'renewed', token_type: 'bearer', expires_in: 5_184_000 })
    if (step === 'create') return json(200, { id: 'container-1' })
    if (step === 'status') return json(200, { status: statuses.length > 1 ? statuses.shift() : statuses[0] })
    if (step === 'publish') return json(200, { id: 'media-9' })
    return json(200, { permalink: 'https://www.threads.com/@bakerco/post/abc' })
  }) as typeof fetch
  return { fake, calls }
}

const account: ThreadsAccount = { accessToken: 'tok', expiresAt: NOW + 60 * DAY, renewedAt: NOW, userId: '77', username: 'bakerco' }
const noWait = async () => {}

describe('Threads connection', () => {
  it('connects with a pasted token and keeps the id as text', async () => {
    const { fake, calls } = service()
    const got = await connectThreads('  tok ', fake, () => NOW)
    expect(got).toEqual({ accessToken: 'renewed', expiresAt: NOW + 60 * DAY, renewedAt: NOW, userId: '9007199254740993123', username: 'bakerco' })
    expect(calls.map((c) => c.url)).toEqual([`${HOST}/v1.0/me`, `${HOST}/refresh_access_token`])
  })

  it('takes a brand new token that Threads will not renew yet, and refuses a bad one', async () => {
    expect(await connectThreads('tok', service({ error: { at: 'refresh' } }).fake, () => NOW)).toMatchObject({ accessToken: 'tok', expiresAt: NOW + 60 * DAY })
    await expect(connectThreads('tok', service({ error: { at: 'me', code: 190 } }).fake)).rejects.toThrow(/didn't accept that access token/)
    await expect(connectThreads('two words', service().fake)).rejects.toThrow(/no spaces/)
  })

  it('renews the sign-in once a week, and carries on with the old one if that fails', async () => {
    expect(await renewThreads(account, service().fake, NOW + 6 * DAY)).toBeNull()
    expect(await renewThreads(account, service().fake, NOW + 8 * DAY)).toMatchObject({ accessToken: 'renewed', expiresAt: NOW + 68 * DAY, username: 'bakerco' })
    expect(await renewThreads(account, service({ drop: 'refresh' }).fake, NOW + 8 * DAY)).toBeNull()
  })

  it('hands over the words, topic and poll, then publishes', async () => {
    const { fake, calls } = service({ statuses: ['IN_PROGRESS', 'FINISHED'] })
    const link = await postToThreads(account, { text: ' Tea or coffee? ', topicTag: 'Baking', poll: ['Tea', 'Coffee', 'Neither'] }, fake, noWait)
    expect(link).toBe('https://www.threads.com/@bakerco/post/abc')
    expect(calls.map((c) => c.step)).toEqual(['create', 'status', 'status', 'publish', 'permalink'])
    expect(calls[0].url).toBe(`${HOST}/v1.0/77/threads`)
    expect(calls[0].params).toEqual({
      media_type: 'TEXT',
      text: 'Tea or coffee?',
      topic_tag: 'Baking',
      poll_attachment: '{"option_a":"Tea","option_b":"Coffee","option_c":"Neither"}',
      access_token: 'tok'
    })
    expect(calls[3].params.creation_id).toBe('container-1')
  })

  it('posts a picture by its link', async () => {
    const { fake, calls } = service()
    await postToThreads(account, { text: 'Look', imageUrl: 'https://x.example/a.png' }, fake, noWait)
    expect(calls[0].params).toMatchObject({ media_type: 'IMAGE', image_url: 'https://x.example/a.png' })
    await expect(postToThreads(account, { text: 'Look', imageUrl: 'https://x.example/a.png' }, service({ statuses: ['ERROR'] }).fake, noWait)).rejects.toThrow(/couldn't use the picture/)
  })

  it('tells apart nothing sent, refused and maybe sent', async () => {
    const tryIt = (opts: Parameters<typeof service>[0]) => postToThreads(account, { text: 'Hi' }, service(opts).fake, noWait).catch((e: Error) => e) as Promise<Error>
    expect(await tryIt({ drop: 'create' })).toBeInstanceOf(NothingSentError)
    expect(await tryIt({ drop: 'status' })).toBeInstanceOf(NothingSentError)
    expect(await tryIt({ error: { at: 'create', status: 503 } })).toBeInstanceOf(NothingSentError)
    expect(await tryIt({ statuses: ['IN_PROGRESS'] })).toBeInstanceOf(NothingSentError)
    for (const maybe of [await tryIt({ drop: 'publish' }), await tryIt({ error: { at: 'publish', status: 500 } })]) {
      expect(maybe).not.toBeInstanceOf(NothingSentError)
      expect(maybe.message).toMatch(/Check your profile before you try again/)
    }
    expect((await tryIt({ error: { at: 'create', code: 190 } })).message).toBe(THREADS_EXPIRED)
    // It's posted, so a missing link isn't a failure.
    expect(await tryIt({ drop: 'permalink' })).toBe('')
  })

  it('only takes posts, never replies or messages', () => {
    expect(deliveryTarget({ channel: 'Threads post', destination: 'My Threads profile' })).toBe('threads')
    expect(deliveryTarget({ channel: 'Threads reply', destination: '@someone' })).toBeNull()
    expect(deliveryTarget({ channel: 'Reply to a Threads post', destination: '@someone' })).toBeNull()
  })
})

const THREADS = { channel: 'Threads post', destination: 'My Threads profile' }
const post = (over: Record<string, unknown> = {}) => ({ platform: 'threads', time: '2026-12-23 09:00', text: 'Hello', topic_tag: '', poll_options: [], image_url: '', ...over })
const batchOf = (...posts: unknown[]) => cleanBatch({ name: 'January', reason: 'Why', posts }, NOW)

describe('checking a batch', () => {
  it('puts the posts in time order and keeps their parts', () => {
    const batch = batchOf(post({ time: '2026-12-24 09:00', topic_tag: '#Baking', poll_options: ['Yes', 'No'] }), post({ image_url: 'https://x.example/a.jpg' })) as BatchRequest
    expect(batch.posts).toEqual([
      { ...THREADS, content: 'Hello', sendAt: new Date(2026, 11, 23, 9).getTime(), imageUrl: 'https://x.example/a.jpg' },
      { ...THREADS, content: 'Hello', sendAt: new Date(2026, 11, 24, 9).getTime(), threads: { topicTag: 'Baking', poll: ['Yes', 'No'] } }
    ])
  })

  it('turns the whole batch away and names every post with a problem', () => {
    const wrong = batchOf(
      post(),
      post({ time: '2026-12-21 09:00' }),
      post({ time: '2026-02-31 09:00' }),
      post({ text: 'a'.repeat(501) }),
      post({ poll_options: ['Only one'] }),
      post({ poll_options: ['Yes', 'No'], image_url: 'https://x.example/a.jpg' }),
      post({ image_url: 'C:\\pictures\\a.jpg' }),
      post({ topic_tag: 'a.b' })
    ) as string
    expect(wrong.split('\n').map((l) => l.slice(0, 7))).toEqual(['Post 2:', 'Post 3:', 'Post 4:', 'Post 5:', 'Post 6:', 'Post 7:', 'Post 8:'])
    expect(wrong).toContain('has already passed')
    expect(batchOf()).toMatch(/no posts/)
  })

  it('counts an emoji as its size in bytes', () => {
    expect(threadsLength('café')).toBe(4)
    expect(threadsLength('hi 🎉')).toBe(7)
  })

  it('reads and writes clock times', () => {
    expect(clockTime(readClockTime('2026-12-23 09:05')!)).toBe('2026-12-23 09:05')
    expect(readClockTime('23/12/2026 09:05')).toBeNull()
    expect(readClockTime('2026-12-23 25:00')).toBeNull()
  })
})

const AT = (day: number, hour = 9) => new Date(2026, 11, day, hour).getTime()

/** An office where Sol has put up a batch of three posts, with the clock in the test's hands. */
async function office(opts: { connected?: Partial<ConnectionStatus> | null; state?: Partial<OfficeState>; batch?: BatchPost[] } = {}) {
  let now = NOW
  const sent: string[] = []
  const dropped: string[] = []
  let fail: (() => Error | null) | null = null
  let connection: ConnectionStatus[] = opts.connected === null ? [] : [{ id: 'threads', connected: true, account: 'bakerco', ...opts.connected }]
  let saved: OfficeState | null = null
  const make = (state: Partial<OfficeState>) =>
    new Orchestrator({
      agents: AGENTS,
      load: () => ({
        tasks: [],
        approvals: [],
        settings: { model: 'm', effort: 'medium', autopilot: false, searchLimit: 20, blogRules: '' },
        ...state
      }),
      save: (s) => void (saved = JSON.parse(JSON.stringify(s)) as OfficeState),
      getApiKey: () => 'key',
      run: async (_k, _a, _t, _s, cb: RunCallbacks) => {
        cb.onBatchRequest!({ name: 'January', reason: 'Why', posts: opts.batch ?? [23, 24, 25].map((d) => ({ ...THREADS, content: `Post ${d}`, sendAt: AT(d) })) })
        return { output: 'Done', approvalsRequested: 1 }
      },
      onChange: () => {},
      now: () => now,
      connections: () => connection,
      canDeliver: () => true,
      dropMedia: (id) => void dropped.push(id),
      deliver: async (a) => {
        const err = fail?.()
        if (err) throw err
        sent.push(a.content)
        return { detail: 'Posted' }
      }
    })
  const o = make(opts.state ?? {})
  if (!opts.state) o.createTask({ title: 'Schedule these', brief: '', assignee: 'social', tags: [] })
  await new Promise((r) => setTimeout(r, 0))
  const posts = () => o.snapshot().approvals as Approval[]
  return {
    o,
    sent,
    dropped,
    posts,
    batchId: posts()[0]?.batch?.id ?? '',
    at: (t: number) => void (now = t),
    failWith: (f: typeof fail) => void (fail = f),
    connect: (c: ConnectionStatus[]) => void (connection = c),
    saved: () => saved!
  }
}

describe('approving a batch', () => {
  it('sends nothing until it is approved, then each post once at its own time', async () => {
    const { o, sent, posts, batchId, at } = await office()
    expect(posts().map((p) => p.status)).toEqual(['pending', 'pending', 'pending'])
    at(AT(23) + 1000)
    await o.sendDue()
    expect(sent).toEqual([])

    at(NOW)
    expect(o.decideBatch(batchId, true)).toEqual({ ok: true })
    expect(o.snapshot().tasks[0].status).toBe('done')
    await o.sendDue()
    expect(sent).toEqual([])

    at(AT(23) + 30_000)
    await Promise.all([o.sendDue(), o.sendDue()])
    await o.sendDue()
    expect(sent).toEqual(['Post 23'])
    at(AT(24))
    await o.sendDue()
    expect(sent).toEqual(['Post 23', 'Post 24'])
  })

  it('never sends a timed post straight off, whichever way it is approved', async () => {
    const { o, sent, posts } = await office()
    o.decideApproval(posts()[0].id, true)
    expect(posts()[0].status).toBe('pending')
    expect(sent).toEqual([])
  })

  it('leaves out posts the user took out, before and after approving', async () => {
    const { o, sent, posts, batchId, at } = await office()
    o.decideApproval(posts()[0].id, false)
    o.decideBatch(batchId, true)
    o.cancelScheduled(posts()[1].id)
    expect(posts().map((p) => p.status)).toEqual(['rejected', 'rejected', 'approved'])
    for (const d of [23, 24, 25]) {
      at(AT(d))
      await o.sendDue()
    }
    expect(sent).toEqual(['Post 25'])
  })

  it('needs Threads connected, and a post whose time has gone by is left out', async () => {
    const none = await office({ connected: null })
    expect(none.o.decideBatch(none.batchId, true)).toMatchObject({ problem: expect.stringContaining('Connect Threads') })
    const lapsed = await office({ connected: { expiresAt: NOW - 1 } })
    expect(lapsed.o.decideBatch(lapsed.batchId, true)).toMatchObject({ problem: expect.stringContaining('run out') })
    expect(lapsed.posts()[0].status).toBe('pending')

    const late = await office()
    late.at(AT(23) + 1000)
    late.o.decideBatch(late.batchId, true)
    await late.o.sendDue()
    expect(late.sent).toEqual([])
    expect(late.posts()[0].delivery).toMatchObject({ state: 'failed', detail: expect.stringContaining('had passed') })
    expect(late.posts()[1].sendAs).toBe('bakerco')
  })

  it('holds a post that is more than an hour late, after a restart too, and lets the user post it', async () => {
    const first = await office()
    first.o.decideBatch(first.batchId, true)
    const next = await office({ state: first.saved() })
    next.at(AT(24) + 60_000)
    await next.o.sendDue()
    expect(next.sent).toEqual(['Post 24'])
    const missed = next.posts()[0]
    expect(missed.delivery).toMatchObject({ state: 'failed', detail: expect.stringContaining('23 Dec') })
    next.o.retryDelivery(missed.id)
    await new Promise((r) => setTimeout(r, 0))
    expect(next.sent).toEqual(['Post 24', 'Post 23'])
  })

  it('tries again when nothing went out, but never when the post may have', async () => {
    const { o, sent, posts, batchId, at, failWith } = await office()
    o.decideBatch(batchId, true)
    at(AT(23))
    failWith(() => new NothingSentError('No internet'))
    await o.sendDue()
    expect(posts()[0].delivery).toBeUndefined()
    failWith(null)
    at(AT(23) + 60_000)
    await o.sendDue()
    expect(sent).toEqual(['Post 23'])

    at(AT(24))
    failWith(() => new Error('Lost contact'))
    await o.sendDue()
    failWith(null)
    at(AT(24) + 60_000)
    await o.sendDue()
    expect(sent).toEqual(['Post 23'])
    expect(posts()[1].delivery?.state).toBe('failed')

    failWith(() => new NothingSentError('No internet'))
    at(AT(25) + LATE_MS + 1)
    await o.sendDue()
    expect(posts()[2].delivery?.state).toBe('failed')
  })

  it('lets the user change the words until a post goes out, within what Threads takes', async () => {
    const { o, sent, posts, batchId, at } = await office()
    o.decideBatch(batchId, true)
    const id = posts()[0].id
    expect(o.editApproval(id, 'a'.repeat(501))).toMatchObject({ problem: expect.stringContaining('501') })
    expect(o.editApproval(id, 'Better words')).toEqual({ ok: true })
    at(AT(23))
    await o.sendDue()
    expect(sent).toEqual(['Better words'])
  })

  it('labels a batch once in a recording', async () => {
    const { o, batchId } = await office()
    const waiting = o.snapshot()
    const before = { ...waiting, approvals: [] }
    expect(captionsBetween(before, waiting, AGENTS, 1).map((c) => c.text)).toEqual(['Sol has 3 Threads posts ready for your OK'])
    o.decideBatch(batchId, true)
    expect(captionsBetween(waiting, o.snapshot(), AGENTS, 1).map((c) => c.text)).toEqual(['Approved: 3 Threads posts by Sol'])
  })
})

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1200"><rect width="1200" height="1200" fill="#123"/></svg>'
const PNG = { kind: 'image' as const, mime: 'image/png', name: 'a.png', size: 10, designed: true }

describe('a batch for several platforms', () => {
  const mixed = (over: Record<string, Record<string, unknown>> = {}) =>
    cleanBatch(
      {
        name: 'Launch',
        reason: 'Why',
        posts: [
          post({ platform: 'linkedin', time: '2026-12-23 09:00', text: 'On LinkedIn', picture: SVG, ...over.linkedin }),
          post({ platform: 'facebook', time: '2026-12-23 10:00', text: 'On Facebook', ...over.facebook }),
          post({ platform: 'instagram', time: '2026-12-23 11:00', text: 'On Instagram', ...over.instagram }),
          post({ platform: 'blog', time: '2026-12-23 12:00', text: '# Bread\nDescription: How we bake.\n\nWe bake it.', ...over.blog })
        ]
      },
      NOW,
      true
    )
  const all: ConnectionStatus[] = (['linkedin', 'facebook', 'instagram', 'website'] as const).map((id) => ({ id, connected: true, account: `${id} account` }))
  const mixedOffice = async () => {
    const it = await office({ batch: (mixed() as BatchRequest).posts })
    it.connect(all)
    return it
  }

  it('gives every post the right place to go', () => {
    const { posts } = mixed() as BatchRequest
    expect(posts.map((p) => deliveryTarget(p))).toEqual(['linkedin', 'facebook', 'instagram', 'website'])
    expect(posts[0].design).toContain('<svg')
  })

  it("holds each post to its own platform's rules", () => {
    const wrong = mixed({
      linkedin: { text: 'a'.repeat(3001) },
      facebook: { topic_tag: 'Baking' },
      instagram: { text: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') },
      blog: { text: 'No title here' }
    }) as string
    expect(wrong).toMatch(/Post 1: .*LinkedIn allows 3000/)
    expect(wrong).toMatch(/Post 2: Only Threads posts/)
    expect(wrong).toMatch(/Post 3: .*31 hashtags/)
    expect(wrong).toMatch(/Post 4: .*title on the first line/)
    expect(mixed({ facebook: { image_url: 'https://x.example/a.png' } })).toMatch(/only works on Instagram and Threads/)
    expect(mixed({ blog: { picture: SVG } })).toMatch(/can't go on a Website blog post/)
    expect(mixed({ linkedin: { platform: 'tiktok' } })).toMatch(/"tiktok" isn't a platform/)
    expect(mixed({ linkedin: { picture: '<svg><script/></svg>' } })).toMatch(/picture can't be used/)
  })

  it('goes out from one approval, each through its own account, once everything is ready', async () => {
    const { o, sent, posts, batchId, at, connect } = await mixedOffice()
    connect(all.filter((c) => c.id !== 'facebook'))
    expect(o.decideBatch(batchId, true)).toMatchObject({ problem: expect.stringContaining('Connect Facebook') })
    connect(all)
    expect(o.decideBatch(batchId, true)).toMatchObject({ problem: expect.stringContaining('Instagram post still needs') })
    expect(o.setPictureLink(posts()[2].id, 'not a link')).toMatchObject({ problem: expect.stringContaining('https://') })
    expect(o.setPictureLink(posts()[2].id, ' https://x.example/a.jpg ')).toEqual({ ok: true })
    expect(o.decideBatch(batchId, true)).toMatchObject({ problem: expect.stringContaining("isn't ready yet") })
    expect(posts().every((p) => p.status === 'pending')).toBe(true)
    o.setApprovalMedia(posts()[0].id, PNG)

    expect(o.decideBatch(batchId, true)).toEqual({ ok: true })
    expect(posts().map((p) => p.sendAs)).toEqual(['linkedin account', 'facebook account', 'instagram account', 'website account'])
    expect(posts()[0]).toMatchObject({ media: { name: 'a.png' } })
    expect(posts()[0].design).toBeUndefined()
    expect(posts()[2].imageUrl).toBe('https://x.example/a.jpg')
    expect(o.setPictureLink(posts()[2].id, '')).toMatchObject({ problem: expect.stringContaining('needs a picture') })
    for (const hour of [9, 10, 11, 12]) {
      at(AT(23, hour))
      await o.sendDue()
      expect(sent).toHaveLength(hour - 8)
    }
  })

  it('leaves no pictures behind for posts that are turned down or taken off', async () => {
    const down = await mixedOffice()
    down.o.setApprovalMedia(down.posts()[0].id, PNG)
    down.o.decideBatch(down.batchId, false)
    expect(down.dropped).toEqual([down.posts()[0].id])
    expect(down.posts()[0].design).toBeUndefined()

    const off = await mixedOffice()
    off.o.setApprovalMedia(off.posts()[0].id, PNG)
    off.o.decideApproval(off.posts()[2].id, false)
    off.o.decideBatch(off.batchId, true)
    off.o.cancelScheduled(off.posts()[0].id)
    expect(off.dropped).toEqual([off.posts()[0].id])
    expect(off.posts()[0].media).toBeUndefined()
  })

  it('is just called posts in a recording', async () => {
    const waiting = (await mixedOffice()).o.snapshot()
    expect(captionsBetween({ ...waiting, approvals: [] }, waiting, AGENTS, 1).map((c) => c.text)).toEqual(['Sol has 4 posts ready for your OK'])
  })
})

describe('the batch tool', () => {
  const social = AGENTS.find((a) => a.id === 'social')!
  const marketing = AGENTS.find((a) => a.id === 'marketing')!
  const research = AGENTS.find((a) => a.id === 'research')!

  it('is for the agents that write posts', () => {
    expect(toolSpecs(social, false).map((t) => t.name)).toContain('request_batch')
    expect(toolSpecs(marketing, false).map((t) => t.name)).toContain('request_batch')
    expect(toolSpecs(research, false).map((t) => t.name)).not.toContain('request_batch')
    // Only an agent that draws is offered a picture.
    const fields = (agent: typeof social) => JSON.stringify(toolSpecs(agent, false).find((t) => t.name === 'request_batch'))
    expect(fields(social)).toContain('"picture"')
    expect(fields(marketing)).not.toContain('"picture"')
    expect(systemFor(social, { searchLimit: 20 }, false)).toContain('word for word')
  })

  it('queues a good batch and sends a bad one back with the time', async () => {
    const got: BatchRequest[] = []
    const cb = { onBatchRequest: (b: BatchRequest) => void got.push(b) } as unknown as RunCallbacks
    const ask = (agent: typeof social, time: string) => answerTool(agent, 'request_batch', { name: 'x', reason: 'y', posts: [post({ time })] }, cb)
    expect(await ask(social, '2020-01-01 09:00')).toMatchObject({ isError: true, content: expect.stringContaining("on the user's clock") })
    expect(await ask(research, '2099-01-01 09:00')).toMatchObject({ isError: true })
    expect(got).toEqual([])
    expect(await ask(social, '2099-01-01 09:00')).toMatchObject({ queued: true })
    expect(got).toHaveLength(1)
  })
})
