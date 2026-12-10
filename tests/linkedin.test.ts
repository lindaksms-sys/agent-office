import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  connectLinkedIn,
  LINKEDIN_EXPIRED,
  LINKEDIN_POST_LIMIT,
  LINKEDIN_REDIRECT,
  LINKEDIN_REDIRECT_URL,
  postToLinkedIn,
  type LinkedInAccount
} from '../src/main/connections/linkedin'
import { requestAuthCode } from '../src/main/connections/oauth'
import { approveLabel, deliveryRoute, deliveryTarget, lapsedRoute } from '../src/shared/delivery'
import type { ConnectionStatus } from '../src/shared/types'

const KEYS = { clientId: '86abc123def', clientSecret: 'shh' }
const NOW = 1_800_000_000_000
const DAY = 24 * 60 * 60 * 1000

/** Plays the part of the user's browser: follows the sign-in link and comes back with an answer. */
function browser(answer: (auth: URL) => Record<string, string>) {
  const seen: { auth?: URL } = {}
  const open = async (link: string) => {
    const auth = new URL(link)
    seen.auth = auth
    const back = new URL(auth.searchParams.get('redirect_uri')!)
    for (const [k, v] of Object.entries(answer(auth))) back.searchParams.set(k, v)
    void fetch(back).catch(() => undefined)
  }
  return { open, seen }
}

const approve = (auth: URL) => ({ code: 'one-time-code', state: auth.searchParams.get('state')! })

/** Plays the part of LinkedIn's servers. */
function linkedIn(opts: { tokenStatus?: number; tokenBody?: unknown; postStatus?: number; postBody?: unknown; noPostId?: boolean } = {}) {
  const calls: { url: string; body: string; headers: Record<string, string> }[] = []
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, body: String(init?.body ?? ''), headers: (init?.headers ?? {}) as Record<string, string> })
    const json = (status: number, body: unknown, headers?: Record<string, string>) =>
      new Response(JSON.stringify(body), { status, headers })
    if (url.endsWith('/oauth/v2/accessToken')) {
      if (opts.tokenStatus) return json(opts.tokenStatus, opts.tokenBody ?? {})
      return json(200, { access_token: 'access-1', expires_in: 5_184_000, scope: 'openid,profile,w_member_social' })
    }
    if (url.endsWith('/v2/userinfo')) return json(200, { sub: 'aBc123XyZ', name: 'Sam Baker', picture: 'https://media.example/p.jpg' })
    if (url.endsWith('/v2/ugcPosts')) {
      if (opts.postStatus) return json(opts.postStatus, opts.postBody ?? {})
      return json(201, { id: 'urn:li:share:7001' }, opts.noPostId ? undefined : { 'X-RestLi-Id': 'urn:li:share:7001' })
    }
    return json(404, {})
  }) as typeof fetch
  return { fake, calls }
}

describe('browser sign-in at a fixed return address', () => {
  it('comes back to the registered address and leaves PKCE out when asked', async () => {
    const { open, seen } = browser(approve)
    const result = await requestAuthCode({
      authUrl: 'https://signin.example/auth',
      clientId: 'abc',
      scopes: ['a'],
      open,
      redirect: LINKEDIN_REDIRECT,
      noPkce: true
    })
    expect(result.code).toBe('one-time-code')
    expect(result.redirectUri).toBe('http://localhost:42813/linkedin')
    expect(seen.auth!.searchParams.get('redirect_uri')).toBe(LINKEDIN_REDIRECT_URL)
    expect(seen.auth!.searchParams.has('code_challenge')).toBe(false)
    expect(seen.auth!.searchParams.get('state')).toMatch(/^[\w-]{32}$/)
  })

  it('only answers at the registered path', async () => {
    const statuses: number[] = []
    const open = async (link: string) => {
      const state = new URL(link).searchParams.get('state')!
      statuses.push((await fetch(`http://localhost:42813/elsewhere?code=x&state=${state}`)).status)
      void fetch(`http://localhost:42813/linkedin?code=right&state=${state}`).catch(() => undefined)
    }
    const result = await requestAuthCode({ authUrl: 'https://signin.example/auth', clientId: 'abc', scopes: [], open, redirect: LINKEDIN_REDIRECT })
    expect(statuses).toEqual([404])
    expect(result.code).toBe('right')
  })

  it('says so plainly when another program has the port', async () => {
    const squatter = createServer()
    await new Promise<void>((resolve) => squatter.listen(LINKEDIN_REDIRECT.port, '127.0.0.1', resolve))
    try {
      let opened = false
      await expect(
        requestAuthCode({
          authUrl: 'https://signin.example/auth',
          clientId: 'abc',
          scopes: [],
          open: () => void (opened = true),
          redirect: LINKEDIN_REDIRECT
        })
      ).rejects.toThrow('Another program is using port 42813 on this computer.')
      expect(opened).toBe(false)
    } finally {
      await new Promise((resolve) => squatter.close(resolve))
    }
  })
})

describe('LinkedIn', () => {
  it("connects with the user's own keys and asks only to post and to know who they are", async () => {
    const { open, seen } = browser(approve)
    const { fake, calls } = linkedIn()
    const account = await connectLinkedIn(KEYS, open, fake, () => NOW)
    expect(account).toEqual({ ...KEYS, accessToken: 'access-1', expiresAt: NOW + 60 * DAY, personId: 'aBc123XyZ', name: 'Sam Baker' })
    expect(seen.auth!.origin + seen.auth!.pathname).toBe('https://www.linkedin.com/oauth/v2/authorization')
    expect(seen.auth!.searchParams.get('scope')).toBe('openid profile w_member_social')
    expect(seen.auth!.searchParams.get('redirect_uri')).toBe('http://localhost:42813/linkedin')
    expect(calls[0].url).toBe('https://www.linkedin.com/oauth/v2/accessToken')
    const exchange = new URLSearchParams(calls[0].body)
    expect(Object.fromEntries(exchange)).toEqual({
      grant_type: 'authorization_code',
      code: 'one-time-code',
      client_id: KEYS.clientId,
      client_secret: KEYS.clientSecret,
      redirect_uri: 'http://localhost:42813/linkedin'
    })
    expect(calls[1].headers.Authorization).toBe('Bearer access-1')
  })

  it('turns down missing keys before opening the browser', async () => {
    let opened = false
    const open = () => void (opened = true)
    await expect(connectLinkedIn({ clientId: ' ', clientSecret: 'x' }, open, linkedIn().fake)).rejects.toThrow(/Client ID/)
    await expect(connectLinkedIn({ ...KEYS, clientSecret: ' ' }, open, linkedIn().fake)).rejects.toThrow(/secret/)
    expect(opened).toBe(false)
  })

  it('explains the setup mistakes people make', async () => {
    const wrongSecret = linkedIn({ tokenStatus: 401, tokenBody: { error: 'invalid_client', error_description: 'Client authentication failed' } })
    await expect(connectLinkedIn(KEYS, browser(approve).open, wrongSecret.fake)).rejects.toThrow(/didn't recognise the client ID or secret/)

    const noProducts = browser((auth) => ({ error: 'unauthorized_scope_error', state: auth.searchParams.get('state')! }))
    await expect(connectLinkedIn(KEYS, noProducts.open, linkedIn().fake)).rejects.toThrow(/"Share on LinkedIn"/)

    const badAddress = linkedIn({ tokenStatus: 400, tokenBody: { error: 'invalid_redirect_uri', error_description: 'Unable to retrieve access token' } })
    await expect(connectLinkedIn(KEYS, browser(approve).open, badAddress.fake)).rejects.toThrow(/Add http:\/\/localhost:42813\/linkedin under/)

    const cancelled = browser((auth) => ({ error: 'user_cancelled_authorize', state: auth.searchParams.get('state')! }))
    await expect(connectLinkedIn(KEYS, cancelled.open, linkedIn().fake)).rejects.toThrow('You cancelled the sign-in.')
  })

  const account: LinkedInAccount = { ...KEYS, accessToken: 'access-1', expiresAt: NOW + DAY, personId: 'aBc123XyZ', name: 'Sam Baker' }

  it('publishes the exact text on the member\'s own profile and returns a link to it', async () => {
    const { fake, calls } = linkedIn()
    const text = 'Three things I learnt this week.\n\n1. Ask first.\n\n#bakery (really)'
    const link = await postToLinkedIn(account, `  ${text}\n`, fake, () => NOW)
    expect(link).toBe('https://www.linkedin.com/feed/update/urn%3Ali%3Ashare%3A7001/')
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.linkedin.com/v2/ugcPosts')
    expect(calls[0].headers).toMatchObject({ Authorization: 'Bearer access-1', 'X-Restli-Protocol-Version': '2.0.0' })
    expect(JSON.parse(calls[0].body)).toEqual({
      author: 'urn:li:person:aBc123XyZ',
      lifecycleState: 'PUBLISHED',
      specificContent: { 'com.linkedin.ugc.ShareContent': { shareCommentary: { text }, shareMediaCategory: 'NONE' } },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' }
    })
    expect(await postToLinkedIn(account, text, linkedIn({ noPostId: true }).fake, () => NOW)).toBe('')
  })

  it('never calls LinkedIn with an empty or overlong post, or once the sign-in has run out', async () => {
    const { fake, calls } = linkedIn()
    await expect(postToLinkedIn(account, '  \n ', fake, () => NOW)).rejects.toThrow("There's nothing to post.")
    await expect(postToLinkedIn(account, 'x'.repeat(LINKEDIN_POST_LIMIT + 1), fake, () => NOW)).rejects.toThrow(/3001 characters. LinkedIn allows 3000/)
    await expect(postToLinkedIn(account, 'Hello', fake, () => NOW + 2 * DAY)).rejects.toThrow(LINKEDIN_EXPIRED)
    expect(calls).toHaveLength(0)
  })

  it('explains what LinkedIn turned down', async () => {
    const post = (status: number, body: unknown = {}) =>
      postToLinkedIn(account, 'Hello', linkedIn({ postStatus: status, postBody: body }).fake, () => NOW)
    await expect(post(401, { message: 'Invalid access token' })).rejects.toThrow(LINKEDIN_EXPIRED)
    await expect(post(403, { message: 'Not enough permissions' })).rejects.toThrow(/"Share on LinkedIn"/)
    await expect(post(422, { message: 'Content is a duplicate of urn:li:share:1' })).rejects.toThrow(/same text twice/)
    await expect(post(429)).rejects.toThrow(/daily limit/)
    await expect(post(500, { message: 'Internal error' })).rejects.toThrow('LinkedIn said no (500): Internal error')
  })
})

describe('where an approved LinkedIn item goes', () => {
  const linkedin: ConnectionStatus = { id: 'linkedin', connected: true, account: 'Sam Baker', expiresAt: NOW + DAY }
  const gmail: ConnectionStatus = { id: 'gmail', connected: true, account: 'me@example.com' }
  const post = { channel: 'LinkedIn post', destination: 'My LinkedIn profile' }

  it('posts a LinkedIn post through the connected profile', () => {
    expect(deliveryRoute(post, [gmail, linkedin], NOW)).toBe(linkedin)
    expect(deliveryRoute({ ...post, channel: 'Post on LinkedIn' }, [gmail, linkedin], NOW)).toBe(linkedin)
    expect(approveLabel(linkedin).label).toBe('Approve and post to LinkedIn as Sam Baker')
    expect(approveLabel(gmail).label).toBe('Approve and send from me@example.com')
  })

  it('only copies anything that is not plainly a post on the user\'s own profile', () => {
    for (const channel of ['LinkedIn message', 'LinkedIn DM', 'LinkedIn comment', 'Reply to a LinkedIn post', 'LinkedIn Page post', 'LinkedIn article', 'LinkedIn', 'Facebook post', 'Blog post']) {
      expect(deliveryTarget({ channel, destination: 'My LinkedIn profile' }), channel).toBeNull()
    }
    expect(deliveryTarget({ channel: 'LinkedIn post', destination: 'Baker Co company page' })).toBeNull()
    expect(deliveryRoute(post, [gmail], NOW)).toBeNull()
    expect(deliveryRoute(post, [{ ...linkedin, connected: false }], NOW)).toBeNull()
  })

  it('stops routing once the sign-in has run out, and says which account lapsed', () => {
    expect(deliveryRoute(post, [linkedin], NOW + 2 * DAY)).toBeNull()
    expect(lapsedRoute(post, [linkedin], NOW + 2 * DAY)).toBe(linkedin)
    expect(lapsedRoute(post, [linkedin], NOW)).toBeNull()
    expect(lapsedRoute({ channel: 'Email', destination: 'sam@bakerco.example' }, [gmail], NOW + 400 * DAY)).toBeNull()
  })
})
