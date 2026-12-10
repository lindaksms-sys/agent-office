import { describe, expect, it } from 'vitest'
import {
  connectFacebook,
  connectFacebookWithToken,
  FACEBOOK_POST_LIMIT,
  postToFacebookPage,
  type FacebookAccount
} from '../src/main/connections/facebook'
import { META_SIGNED_OUT, NothingSharedError } from '../src/main/connections/meta'
import { approveLabel, deliveryRoute, deliveryTarget } from '../src/shared/delivery'
import type { ConnectionStatus } from '../src/shared/types'

const KEYS = { clientId: '1234567890123456', clientSecret: 'shh' }
const GRAPH = 'https://graph.facebook.com/v27.0'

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

const BAKERY = { id: '111', name: 'Baker Co', access_token: 'page-token-111', tasks: ['ANALYZE', 'CREATE_CONTENT', 'MODERATE'] }
const CAFE = { id: '222', name: 'Corner Café', access_token: 'page-token-222', tasks: ['CREATE_CONTENT'] }
const READ_ONLY = { id: '333', name: 'Someone else', access_token: 'page-token-333', tasks: ['ANALYZE'] }

/** Plays the part of Facebook's servers. */
function facebook(opts: { pages?: unknown[]; error?: { at: 'code' | 'long' | 'pages' | 'post'; code?: number; message?: string } } = {}) {
  const calls: { url: URL; method: string; body: URLSearchParams }[] = []
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push({ url, method: init?.method ?? 'GET', body: new URLSearchParams(String(init?.body ?? '')) })
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
    const fail = (at: string) =>
      opts.error?.at === at ? json(400, { error: { message: opts.error.message ?? 'Nope', type: 'OAuthException', code: opts.error.code ?? 1 } }) : null
    if (url.pathname.endsWith('/oauth/access_token')) {
      const long = url.searchParams.get('grant_type') === 'fb_exchange_token'
      return fail(long ? 'long' : 'code') ?? json(200, long ? { access_token: 'long-user-token', expires_in: 5_184_000 } : { access_token: 'short-user-token' })
    }
    if (url.pathname.endsWith('/me/accounts')) return fail('pages') ?? json(200, { data: opts.pages ?? [BAKERY] })
    if (url.pathname.endsWith('/feed')) return fail('post') ?? json(200, { id: '111_987654' })
    return json(404, {})
  }) as typeof fetch
  return { fake, calls }
}

describe('Facebook Pages', () => {
  it("connects with the user's own keys and asks only to list Pages and post to them", async () => {
    const { open, seen } = browser(approve)
    const { fake, calls } = facebook({ pages: [BAKERY, CAFE, READ_ONLY] })
    const account = await connectFacebook(KEYS, open, { fetchImpl: fake })
    expect(account).toEqual({
      ...KEYS,
      pages: [
        { id: '111', name: 'Baker Co', accessToken: 'page-token-111' },
        { id: '222', name: 'Corner Café', accessToken: 'page-token-222' }
      ],
      pageId: '111'
    })
    expect(seen.auth!.origin + seen.auth!.pathname).toBe('https://www.facebook.com/v27.0/dialog/oauth')
    expect(seen.auth!.searchParams.get('scope')).toBe('pages_show_list pages_manage_posts pages_read_engagement')
    expect(seen.auth!.searchParams.get('redirect_uri')).toBe('http://localhost:42814/facebook')
    expect(seen.auth!.searchParams.get('state')).toBeTruthy()

    // The one-time code, then a sign-in that lasts, then the Pages.
    expect(calls.map((c) => c.url.origin + c.url.pathname)).toEqual([
      `${GRAPH}/oauth/access_token`,
      `${GRAPH}/oauth/access_token`,
      `${GRAPH}/me/accounts`
    ])
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({
      client_id: KEYS.clientId,
      client_secret: KEYS.clientSecret,
      redirect_uri: 'http://localhost:42814/facebook',
      code: 'one-time-code'
    })
    expect(calls[1].url.searchParams.get('fb_exchange_token')).toBe('short-user-token')
    expect(calls[2].url.searchParams.get('access_token')).toBe('long-user-token')
  })

  it('asks about the business portfolio only when told to', async () => {
    const { open, seen } = browser(approve)
    await connectFacebook(KEYS, open, { fetchImpl: facebook().fake, withBusiness: true })
    expect(seen.auth!.searchParams.get('scope')).toBe('pages_show_list pages_manage_posts pages_read_engagement business_management')
  })

  it('turns down keys that are not Meta app keys before opening the browser', async () => {
    let opened = false
    const open = () => void (opened = true)
    await expect(connectFacebook({ clientId: 'my-app', clientSecret: 'x' }, open, { fetchImpl: facebook().fake })).rejects.toThrow(/App ID/)
    await expect(connectFacebook({ ...KEYS, clientSecret: ' ' }, open, { fetchImpl: facebook().fake })).rejects.toThrow(/App secret/)
    expect(opened).toBe(false)
  })

  it('says so when Facebook shares no Pages, or none the user can post to', async () => {
    const none = connectFacebook(KEYS, browser(approve).open, { fetchImpl: facebook({ pages: [] }).fake })
    await expect(none).rejects.toBeInstanceOf(NothingSharedError)
    await expect(none).rejects.toThrow("Facebook didn't share any Pages with Agent Office.")
    await expect(connectFacebook(KEYS, browser(approve).open, { fetchImpl: facebook({ pages: [READ_ONLY] }).fake })).rejects.toThrow(
      /can't create posts on the Page/
    )
  })

  it('explains a cancelled sign-in, wrong keys and a published app', async () => {
    const cancelled = browser((auth) => ({ error: 'access_denied', error_reason: 'user_denied', state: auth.searchParams.get('state')! }))
    await expect(connectFacebook(KEYS, cancelled.open, { fetchImpl: facebook().fake })).rejects.toThrow('You cancelled the sign-in.')
    const wrongSecret = facebook({ error: { at: 'code', code: 1, message: 'Error validating client secret.' } })
    await expect(connectFacebook(KEYS, browser(approve).open, { fetchImpl: wrongSecret.fake })).rejects.toThrow(/didn't recognise the App secret/)
    const wrongId = facebook({ error: { at: 'code', code: 101, message: 'Error validating application. Invalid application ID.' } })
    await expect(connectFacebook(KEYS, browser(approve).open, { fetchImpl: wrongId.fake })).rejects.toThrow(/didn't recognise the App ID/)
    const live = facebook({ error: { at: 'code', code: 191, message: "Can't load URL: The domain of this URL isn't included in the app's domains." } })
    await expect(connectFacebook(KEYS, browser(approve).open, { fetchImpl: live.fake })).rejects.toThrow(/Development mode/)
  })

  it('connects with a pasted access token without opening the browser', async () => {
    const { fake, calls } = facebook({ pages: [CAFE] })
    const account = await connectFacebookWithToken(KEYS, '  pasted-user-token\n', fake)
    expect(account.pages).toEqual([{ id: '222', name: 'Corner Café', accessToken: 'page-token-222' }])
    expect(calls).toHaveLength(2)
    expect(calls[0].url.searchParams.get('fb_exchange_token')).toBe('pasted-user-token')
    await expect(connectFacebookWithToken(KEYS, 'two words', fake)).rejects.toThrow(/whole access token/)
    await expect(connectFacebookWithToken(KEYS, 'expired', facebook({ error: { at: 'long', code: 190, message: 'Session has expired' } }).fake)).rejects.toThrow(
      META_SIGNED_OUT
    )
  })

  const account: FacebookAccount = {
    ...KEYS,
    pages: [
      { id: '111', name: 'Baker Co', accessToken: 'page-token-111' },
      { id: '222', name: 'Corner Café', accessToken: 'page-token-222' }
    ],
    pageId: '222'
  }

  it('publishes the exact text on the chosen Page with that Page\'s own sign-in', async () => {
    const { fake, calls } = facebook()
    const text = 'Fresh loaves at 8.\n\nWhat should we bake next? #bakery & more'
    const link = await postToFacebookPage(account, `  ${text}\n`, fake)
    expect(link).toBe('https://www.facebook.com/111_987654')
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('POST')
    expect(calls[0].url.href).toBe(`${GRAPH}/222/feed`)
    expect(Object.fromEntries(calls[0].body)).toEqual({ message: text, access_token: 'page-token-222' })
  })

  it('never calls Facebook with an empty or overlong post, or for a Page that has gone', async () => {
    const { fake, calls } = facebook()
    await expect(postToFacebookPage(account, ' \n', fake)).rejects.toThrow("There's nothing to post.")
    await expect(postToFacebookPage(account, 'x'.repeat(FACEBOOK_POST_LIMIT + 1), fake)).rejects.toThrow(/Facebook allows 63206/)
    await expect(postToFacebookPage({ ...account, pageId: '999' }, 'Hello', fake)).rejects.toThrow(/no longer connected/)
    expect(calls).toHaveLength(0)
  })

  it('explains what Facebook turned down, without repeating any sign-in details', async () => {
    const post = (code: number, message = 'Nope') => postToFacebookPage(account, 'Hello', facebook({ error: { at: 'post', code, message } }).fake)
    await expect(post(190, 'Error validating access token: The session has been invalidated')).rejects.toThrow(META_SIGNED_OUT)
    await expect(post(200, '(#200) Requires pages_manage_posts permission')).rejects.toThrow(/isn't allowed to do that/)
    await expect(post(506, 'Duplicate status message')).rejects.toThrow(/same text twice/)
    await expect(post(368)).rejects.toThrow(/paused posting/)
    await expect(post(32)).rejects.toThrow(/limit/)
    const other = await post(2, 'Service temporarily unavailable').catch((e: Error) => e.message)
    expect(other).toBe('Facebook said no (400): Service temporarily unavailable')
    expect(other).not.toContain('page-token')
  })
})

describe('where an approved Facebook item goes', () => {
  const page: ConnectionStatus = { id: 'facebook', connected: true, account: 'Baker Co', choices: [{ id: '111', name: 'Baker Co' }], choice: '111' }
  const linkedin: ConnectionStatus = { id: 'linkedin', connected: true, account: 'Sam Baker' }
  const post = { channel: 'Facebook post', destination: 'My Facebook Page' }

  it('posts a Facebook post through the connected Page', () => {
    expect(deliveryRoute(post, [linkedin, page])).toBe(page)
    expect(deliveryRoute({ ...post, channel: 'Facebook Page post' }, [linkedin, page])).toBe(page)
    expect(approveLabel(page).label).toBe('Approve and post to Baker Co on Facebook')
    expect(deliveryRoute({ channel: 'LinkedIn post', destination: 'My LinkedIn profile' }, [linkedin, page])).toBe(linkedin)
  })

  it('only copies anything that is not plainly a post for a Page', () => {
    for (const channel of ['Facebook message', 'Messenger', 'Facebook comment', 'Reply to a Facebook post', 'Facebook group post', 'Facebook story', 'Facebook ad', 'Facebook', 'Instagram post']) {
      expect(deliveryTarget({ channel, destination: 'My Facebook Page' }) === 'facebook', channel).toBe(false)
    }
    expect(deliveryTarget({ channel: 'Facebook post', destination: 'My personal Facebook profile' })).toBeNull()
    expect(deliveryTarget({ channel: 'Facebook post', destination: 'Local bakers group' })).toBeNull()
    expect(deliveryRoute(post, [linkedin])).toBeNull()
    expect(deliveryRoute(post, [{ ...page, connected: false }])).toBeNull()
  })
})
