import { describe, expect, it } from 'vitest'
import {
  connectWebsite,
  needsRenewal,
  publishBlogPost,
  renewWebsite,
  signOutWebsite,
  WEBSITE_SIGNED_OUT,
  type WebsiteAccount
} from '../src/main/connections/website'
import { parseBlogDraft } from '../src/shared/blog'
import { approveLabel, deliveryRoute, deliveryTarget, readyToDeliver } from '../src/shared/delivery'
import type { ConnectionStatus } from '../src/shared/types'

const BACKEND = 'https://abcd.supabase.co'
const DETAILS = { siteUrl: 'https://www.bakerco.example/', backendUrl: `${BACKEND}/rest/v1`, publishableKey: 'public-key', email: 'owner@bakerco.example', password: 'hunter2!' }
const ACCOUNT: WebsiteAccount = {
  siteUrl: 'https://www.bakerco.example',
  backendUrl: BACKEND,
  publishableKey: 'public-key',
  email: 'owner@bakerco.example',
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: 10_000_000
}
const DRAFT = parseBlogDraft('# Fresh loaves at eight\nDescription: Why we moved the first bake.\n\nWe moved the first bake.\n\n## Why\n\nQueues.', '')

type Row = { id: string; slug: string; status: string; body_md: string }
type Answer = { status: number; body?: unknown }

/** Plays the part of the site's backend. */
function backend(
  opts: {
    signIn?: Answer
    renew?: Answer
    table?: Answer
    insert?: Answer
    rows?: Row[]
    publish?: Answer
    drop?: 'publish'
  } = {}
) {
  const calls: { path: string; method: string; headers: Record<string, string>; body: Record<string, unknown> }[] = []
  const json = (a: Answer) => new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status })
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = url.pathname + url.search
    const method = init?.method ?? 'GET'
    calls.push({ path, method, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : {} })
    const session = (n: number) => ({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600, user: { email: 'owner@bakerco.example' } })
    if (path === '/auth/v1/token?grant_type=password') return json(opts.signIn ?? { status: 200, body: session(1) })
    if (path === '/auth/v1/token?grant_type=refresh_token') return json(opts.renew ?? { status: 200, body: session(2) })
    if (path === '/auth/v1/logout?scope=local') return new Response(null, { status: 204 })
    if (path.startsWith('/rest/v1/blog_posts') && method === 'GET') {
      if (url.searchParams.has('slug')) return json({ status: 200, body: opts.rows ?? [] })
      return json(opts.table ?? { status: 200, body: [] })
    }
    if (path === '/rest/v1/blog_posts' && method === 'POST') return json(opts.insert ?? { status: 201, body: [{ id: 'row-1' }] })
    if (path === '/functions/v1/blog-publish-draft') {
      if (opts.drop === 'publish') throw new TypeError('fetch failed')
      return json(opts.publish ?? { status: 200, body: { ok: true } })
    }
    return json({ status: 404, body: { message: 'not found' } })
  }) as typeof fetch
  return { fake, calls }
}

describe('connecting a website', () => {
  it("signs in as the site's admin and keeps the sign-in, not the password", async () => {
    const { fake, calls } = backend()
    const account = await connectWebsite(DETAILS, fake, () => 1_000)
    expect(calls[0]).toMatchObject({ path: '/auth/v1/token?grant_type=password', method: 'POST', body: { email: DETAILS.email, password: DETAILS.password } })
    expect(calls[0].headers.apikey).toBe('public-key')
    expect(account).toEqual({ ...ACCOUNT, expiresAt: 1_000 + 3600_000 })
    expect(JSON.stringify(account)).not.toContain('hunter2')
    // It checks there's a blog to write to, as the signed-in admin.
    expect(calls[1].path).toBe('/rest/v1/blog_posts?select=id&limit=1')
    expect(calls[1].headers.Authorization).toBe('Bearer access-1')
  })

  it('turns down addresses that are not https before anything is sent', async () => {
    const { fake, calls } = backend()
    await expect(connectWebsite({ ...DETAILS, backendUrl: 'http://abcd.supabase.co' }, fake)).rejects.toThrow(/backend address.*https/)
    await expect(connectWebsite({ ...DETAILS, siteUrl: 'bakerco' }, fake)).rejects.toThrow(/website address/)
    await expect(connectWebsite({ ...DETAILS, publishableKey: ' ' }, fake)).rejects.toThrow(/publishable key/)
    await expect(connectWebsite({ ...DETAILS, password: '' }, fake)).rejects.toThrow(/email and password/)
    expect(calls).toEqual([])
  })

  it('explains the usual mistakes', async () => {
    const wrong = backend({ signIn: { status: 400, body: { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' } } })
    await expect(connectWebsite(DETAILS, wrong.fake)).rejects.toThrow(/didn't accept that email and password/)
    const key = backend({ signIn: { status: 401, body: { message: 'Invalid API key' } } })
    await expect(connectWebsite(DETAILS, key.fake)).rejects.toThrow(/publishable key/)
    const noBlog = backend({ table: { status: 404, body: { code: 'PGRST205', message: "Could not find the table 'public.blog_posts'" } } })
    await expect(connectWebsite(DETAILS, noBlog.fake)).rejects.toThrow(/no blog_posts table/)
    const offline = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    await expect(connectWebsite(DETAILS, offline)).rejects.toThrow(/Couldn't reach abcd.supabase.co/)
  })

  it('never repeats the password in an error', async () => {
    const odd = backend({ signIn: { status: 500, body: { msg: 'Database error' } } })
    const err = await connectWebsite(DETAILS, odd.fake).catch((e: Error) => e)
    expect((err as Error).message).toMatch(/Database error/)
    expect((err as Error).message).not.toContain('hunter2')
  })
})

describe('keeping the website sign-in fresh', () => {
  it('renews shortly before it runs out and keeps the new sign-in', async () => {
    expect(needsRenewal(ACCOUNT, ACCOUNT.expiresAt - 120_000)).toBe(false)
    expect(needsRenewal(ACCOUNT, ACCOUNT.expiresAt - 30_000)).toBe(true)
    const { fake, calls } = backend()
    const renewed = await renewWebsite(ACCOUNT, fake, () => 5_000)
    expect(calls[0].body).toEqual({ refresh_token: 'refresh-1' })
    expect(renewed).toMatchObject({ accessToken: 'access-2', refreshToken: 'refresh-2', expiresAt: 5_000 + 3600_000, siteUrl: ACCOUNT.siteUrl })
  })

  it('says to sign in again when the site has ended the sign-in', async () => {
    const { fake } = backend({ renew: { status: 400, body: { error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' } } })
    await expect(renewWebsite(ACCOUNT, fake)).rejects.toThrow(WEBSITE_SIGNED_OUT)
  })

  it('only signs this app out when disconnecting', async () => {
    const { fake, calls } = backend()
    await signOutWebsite(ACCOUNT, fake)
    expect(calls[0]).toMatchObject({ path: '/auth/v1/logout?scope=local', method: 'POST' })
  })
})

describe('publishing a blog post', () => {
  it("adds it as a draft, then asks the site's own publish step to make it live", async () => {
    const { fake, calls } = backend()
    const result = await publishBlogPost(ACCOUNT, DRAFT, 'Write about the early bake', {}, fake)
    expect(result).toEqual({ state: 'published', link: 'https://www.bakerco.example/blog/fresh-loaves-at-eight' })
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /rest/v1/blog_posts', 'POST /functions/v1/blog-publish-draft'])
    expect(calls[0].body).toEqual({
      title: 'Fresh loaves at eight',
      seo_title: 'Fresh loaves at eight',
      description: 'Why we moved the first bake.',
      slug: 'fresh-loaves-at-eight',
      body_md: 'We moved the first bake.\n\n## Why\n\nQueues.',
      notes: 'Write about the early bake',
      status: 'draft'
    })
    expect(calls[1].body).toMatchObject({ id: 'row-1', slug: 'fresh-loaves-at-eight' })
    expect(calls[1].body).not.toHaveProperty('status')
    for (const c of calls) expect(c.headers).toMatchObject({ apikey: 'public-key', Authorization: 'Bearer access-1' })
  })

  it('never writes a post as published itself', async () => {
    for (const opts of [{}, { draftOnly: true }]) {
      const { fake, calls } = backend()
      await publishBlogPost(ACCOUNT, DRAFT, '', opts, fake)
      const writes = calls.filter((c) => c.path.startsWith('/rest/v1/'))
      expect(writes.every((c) => c.body.status === 'draft')).toBe(true)
    }
  })

  it('stops at the draft when the user asked for a draft', async () => {
    const { fake, calls } = backend()
    expect(await publishBlogPost(ACCOUNT, DRAFT, '', { draftOnly: true }, fake)).toEqual({ state: 'draft' })
    expect(calls).toHaveLength(1)
  })

  it("leaves it as a draft and passes on the reasons when the site's checks say no", async () => {
    const { fake } = backend({ publish: { status: 422, body: { error: 'Draft needs review', issues: ['Build log must be 700-1300 words', 'Numbers absent from facts or notes: 40'] } } })
    expect(await publishBlogPost(ACCOUNT, DRAFT, '', {}, fake)).toEqual({
      state: 'draft',
      issues: ['Build log must be 700-1300 words', 'Numbers absent from facts or notes: 40']
    })
  })

  it('leaves it as a draft on a site with no publish step', async () => {
    const { fake } = backend({ publish: { status: 404, body: { message: 'Function not found' } } })
    const result = await publishBlogPost(ACCOUNT, DRAFT, '', {}, fake)
    expect(result.state).toBe('draft')
    expect(result.issues?.[0]).toMatch(/no publish step/)
  })

  it('carries on from an earlier try instead of adding the post twice', async () => {
    const taken = { status: 409, body: { code: '23505', message: 'duplicate key value violates unique constraint' } }
    const ours = backend({ insert: taken, rows: [{ id: 'row-9', slug: DRAFT.slug, status: 'draft', body_md: DRAFT.body }] })
    expect((await publishBlogPost(ACCOUNT, DRAFT, '', {}, ours.fake)).state).toBe('published')
    expect(ours.calls.at(-1)?.body).toMatchObject({ id: 'row-9' })

    const alreadyLive = backend({ insert: taken, rows: [{ id: 'row-9', slug: DRAFT.slug, status: 'published', body_md: DRAFT.body }] })
    expect((await publishBlogPost(ACCOUNT, DRAFT, '', {}, alreadyLive.fake)).state).toBe('published')
    expect(alreadyLive.calls.some((c) => c.path.startsWith('/functions/'))).toBe(false)
  })

  it("won't touch someone else's post that has the same address", async () => {
    const taken = { status: 409, body: { code: '23505', message: 'duplicate key' } }
    const other = backend({ insert: taken, rows: [{ id: 'row-3', slug: DRAFT.slug, status: 'draft', body_md: 'A different post' }] })
    await expect(publishBlogPost(ACCOUNT, DRAFT, '', {}, other.fake)).rejects.toThrow(/already has a post or draft at \/blog\/fresh-loaves-at-eight/)
    expect(other.calls.some((c) => c.path.startsWith('/functions/'))).toBe(false)
  })

  it('explains when the sign-in is not an admin, or the post is empty', async () => {
    const notAdmin = backend({ insert: { status: 403, body: { code: '42501', message: 'new row violates row-level security policy' } } })
    await expect(publishBlogPost(ACCOUNT, DRAFT, '', {}, notAdmin.fake)).rejects.toThrow(/isn't an admin/)
    const { fake, calls } = backend()
    await expect(publishBlogPost(ACCOUNT, parseBlogDraft('# Only a title', ''), '', {}, fake)).rejects.toThrow(/only a title/)
    expect(calls).toEqual([])
  })

  it('says the draft is safe when publishing fails halfway', async () => {
    const broken = backend({ publish: { status: 500, body: { error: 'Publication failed' } } })
    await expect(publishBlogPost(ACCOUNT, DRAFT, '', {}, broken.fake)).rejects.toThrow(/saved as a draft on your site, but publishing failed: Publication failed/)
    const dropped = backend({ drop: 'publish' })
    await expect(publishBlogPost(ACCOUNT, DRAFT, '', {}, dropped.fake)).rejects.toThrow(/Couldn't reach/)
  })
})

describe('which items go to the website', () => {
  const site: ConnectionStatus = { id: 'website', connected: true, account: 'www.bakerco.example' }
  const item = (channel: string, destination = 'My website') => ({ channel, destination })

  it('routes a finished blog post for the user\'s own site', () => {
    expect(deliveryTarget(item('Blog post'))).toBe('website')
    expect(deliveryTarget(item('Blog article', 'bakerco.example/blog'))).toBe('website')
    expect(deliveryRoute(item('Blog post'), [site])?.id).toBe('website')
    expect(readyToDeliver({}, site)).toBe(true)
  })

  it('copies everything that only sounds like one', () => {
    for (const channel of ['Blog comment', 'Blog post outline', 'Guest blog post', 'Blog post ideas', 'LinkedIn article', 'Blog', 'Newsletter']) {
      expect(deliveryTarget(item(channel))).not.toBe('website')
    }
    for (const destination of ['Medium', 'Our Substack newsletter', 'Guest post on another site', 'LinkedIn']) {
      expect(deliveryTarget(item('Blog post', destination))).toBeNull()
    }
    expect(deliveryRoute(item('Blog post'), [{ ...site, connected: false }])).toBeNull()
  })

  it('says where approving will publish it', () => {
    expect(approveLabel(site).label).toBe('Approve and publish on www.bakerco.example')
    expect(approveLabel(site).hint).toMatch(/own checks/)
  })
})
