import { describe, expect, it } from 'vitest'
import { connectGmail, sendGmail, type GmailAccount } from '../src/main/connections/gmail'
import { requestAuthCode } from '../src/main/connections/oauth'

const KEYS = { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'shh' }

/** Plays the part of the user's browser: follows the sign-in link and comes back with a code. */
function browser(answer: (auth: URL) => Record<string, string>) {
  const seen: { auth?: URL; status?: number } = {}
  const open = async (link: string) => {
    const auth = new URL(link)
    seen.auth = auth
    const back = new URL(auth.searchParams.get('redirect_uri')!)
    for (const [k, v] of Object.entries(answer(auth))) back.searchParams.set(k, v)
    // Not awaited: the real browser comes back some time after the app has started waiting.
    void fetch(back).then((res) => (seen.status = res.status))
  }
  return { open, seen }
}

const approve = (auth: URL) => ({ code: 'one-time-code', state: auth.searchParams.get('state')! })

/** Plays the part of Google's servers. */
function google(opts: { email?: string; tokenError?: string; sendStatus?: number; scope?: string } = {}) {
  const calls: { url: string; body: string; auth: string }[] = []
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const headers = (init?.headers ?? {}) as Record<string, string>
    calls.push({ url, body: String(init?.body ?? ''), auth: headers.Authorization ?? '' })
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
    if (url.endsWith('/token')) {
      if (opts.tokenError) return json(400, { error: opts.tokenError })
      return json(200, {
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        scope: opts.scope ?? 'https://www.googleapis.com/auth/gmail.send openid https://www.googleapis.com/auth/userinfo.email'
      })
    }
    if (url.includes('userinfo')) return json(200, { email: opts.email ?? 'me@example.com' })
    if (url.includes('/messages/send')) {
      return opts.sendStatus ? json(opts.sendStatus, { error: { message: 'Daily limit reached' } }) : json(200, { id: 'msg-1' })
    }
    return json(404, {})
  }) as typeof fetch
  return { fake, calls }
}

describe('browser sign-in', () => {
  it('sends the user to the sign-in page and returns the code that comes back', async () => {
    const { open, seen } = browser(approve)
    const result = await requestAuthCode({ authUrl: 'https://signin.example/auth', clientId: 'abc', scopes: ['a', 'b'], open })
    expect(result.code).toBe('one-time-code')
    expect(result.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    const q = seen.auth!.searchParams
    expect(q.get('client_id')).toBe('abc')
    expect(q.get('scope')).toBe('a b')
    expect(q.get('response_type')).toBe('code')
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('code_challenge')).toMatch(/^[\w-]{43}$/)
    expect(result.verifier.length).toBeGreaterThanOrEqual(43)
  })

  it('ignores an answer that did not come from the sign-in it started', async () => {
    const { open, seen } = browser(() => ({ code: 'stolen', state: 'made-up' }))
    await expect(
      requestAuthCode({ authUrl: 'https://signin.example/auth', clientId: 'abc', scopes: [], open, timeoutMs: 300 })
    ).rejects.toThrow(/took too long/)
    expect(seen.status).toBe(400)
  })

  it('says so when the user cancels', async () => {
    const { open } = browser((auth) => ({ error: 'access_denied', state: auth.searchParams.get('state')! }))
    await expect(
      requestAuthCode({ authUrl: 'https://signin.example/auth', clientId: 'abc', scopes: [], open })
    ).rejects.toThrow('You cancelled the sign-in.')
  })
})

describe('Gmail', () => {
  it('connects with the user\'s own keys and asks only to send mail and see the address', async () => {
    const { open, seen } = browser(approve)
    const { fake, calls } = google()
    const account = await connectGmail(KEYS, open, fake)
    expect(account).toEqual({ ...KEYS, refreshToken: 'refresh-1', email: 'me@example.com' })
    expect(seen.auth!.origin + seen.auth!.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(seen.auth!.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/gmail.send openid email')
    const exchange = new URLSearchParams(calls[0].body)
    expect(calls[0].url).toBe('https://oauth2.googleapis.com/token')
    expect(exchange.get('grant_type')).toBe('authorization_code')
    expect(exchange.get('code')).toBe('one-time-code')
    expect(exchange.get('redirect_uri')).toBe(seen.auth!.searchParams.get('redirect_uri'))
    expect(exchange.get('code_verifier')).toBeTruthy()
  })

  it('turns down keys that are not Google keys before opening the browser', async () => {
    let opened = false
    const open = () => void (opened = true)
    await expect(connectGmail({ clientId: 'nope', clientSecret: 'x' }, open, google().fake)).rejects.toThrow(/client ID/)
    await expect(connectGmail({ ...KEYS, clientSecret: ' ' }, open, google().fake)).rejects.toThrow(/secret/)
    expect(opened).toBe(false)
  })

  it('explains a wrong secret and a missing send permission', async () => {
    await expect(connectGmail(KEYS, browser(approve).open, google({ tokenError: 'invalid_client' }).fake)).rejects.toThrow(
      /didn't recognise the client ID or secret/
    )
    await expect(connectGmail(KEYS, browser(approve).open, google({ scope: 'openid email' }).fake)).rejects.toThrow(
      /Permission to send email/
    )
  })

  const account: GmailAccount = { ...KEYS, refreshToken: 'refresh-1', email: 'me@example.com' }

  it('sends an email as a base64url message with a fresh access token', async () => {
    const { fake, calls } = google()
    const id = await sendGmail(account, 'sam@bakerco.example', { subject: 'Hello', body: 'Hi Sam' }, fake)
    expect(id).toBe('msg-1')
    expect(new URLSearchParams(calls[0].body).get('grant_type')).toBe('refresh_token')
    expect(calls[1].url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
    expect(calls[1].auth).toBe('Bearer access-1')
    const mime = Buffer.from(JSON.parse(calls[1].body).raw, 'base64url').toString('utf8')
    expect(mime).toContain('To: sam@bakerco.example')
    expect(mime).toContain('Subject: Hello')
  })

  it('never calls Google when the address is not a single email address', async () => {
    const { fake, calls } = google()
    await expect(sendGmail(account, 'a@b.example, c@d.example', { subject: 'Hi', body: 'Hi' }, fake)).rejects.toThrow()
    expect(calls).toHaveLength(0)
  })

  it('explains an expired sign-in and passes on other errors', async () => {
    await expect(
      sendGmail(account, 'sam@bakerco.example', { subject: 'Hi', body: 'Hi' }, google({ tokenError: 'invalid_grant' }).fake)
    ).rejects.toThrow('Google has signed this app out. Connect Gmail again in Settings.')
    await expect(
      sendGmail(account, 'sam@bakerco.example', { subject: 'Hi', body: 'Hi' }, google({ sendStatus: 429 }).fake)
    ).rejects.toThrow('Google said no (429): Daily limit reached')
  })
})
