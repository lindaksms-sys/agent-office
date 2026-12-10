import { requestAuthCode, type AuthRequest } from './oauth'

/** What Facebook Pages and Instagram share: both are reached through the user's own Meta app. */

const VERSION = 'v27.0'
const AUTH_URL = `https://www.facebook.com/${VERSION}/dialog/oauth`
export const GRAPH = `https://graph.facebook.com/${VERSION}`

/**
 * Facebook lets an app that's still in Development mode send people back to localhost without
 * registering the address. Once the app is Live it only accepts https addresses, which a desktop
 * app can't offer, so signing in has to happen while the user's app is in Development mode.
 */
export const META_REDIRECT = { host: 'localhost', port: 42814, path: '/facebook' } as const

/** Facebook keeps Pages that belong to a business portfolio behind this one. Only asked for when needed. */
export const META_BUSINESS_SCOPE = 'business_management'

export type Fetch = typeof fetch
export interface MetaKeys {
  clientId: string
  clientSecret: string
}

/** Thrown when sign-in worked but Facebook shared nothing to post to, so the caller can ask for more next time. */
export class NothingSharedError extends Error {
  /** True when Facebook shared no Pages at all, which asking for the business portfolio can fix. */
  constructor(message: string, readonly noPages = true) {
    super(message)
  }
}

/** An answer from Meta saying no. Anything else that goes wrong (the network, say) isn't one of these. */
export class MetaRefusal extends Error {}

export async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

export const META_SIGNED_OUT =
  'Facebook has signed Agent Office out. This happens if you change your Facebook password. Connect again in Settings, then try again.'

/** Turns one of Meta's error answers into something a person can act on. Never includes a sign-in. */
export function metaError(status: number, body: Record<string, unknown>, what = 'Facebook'): Error {
  const error = (body.error && typeof body.error === 'object' ? body.error : {}) as Record<string, unknown>
  const code = typeof error.code === 'number' ? error.code : 0
  const message = typeof error.message === 'string' ? error.message : ''
  // Meta sometimes adds a sentence written for the person using the app. When it does, that's the clearest.
  const forUser = typeof error.error_user_msg === 'string' ? error.error_user_msg : ''
  if (code === 101 || /validating application|invalid client id|application id/i.test(message)) {
    return new MetaRefusal("Facebook didn't recognise the App ID. Copy it again from App settings, Basic.")
  }
  if (/client secret/i.test(message)) return new MetaRefusal("Facebook didn't recognise the App secret. Copy it again from App settings, Basic.")
  if (code === 191 || /redirect_uri/i.test(message)) {
    return new MetaRefusal('Facebook only allows sign-in from this computer while your Meta app is in Development mode. Switch it to Development, sign in, then publish it again.')
  }
  if (code === 190) return new MetaRefusal(META_SIGNED_OUT)
  if (code === 324) return new MetaRefusal(`${what} couldn't read that picture. Try a JPEG or PNG under 10 MB.`)
  if (code === 506) return new MetaRefusal(`${what} won't post the same text twice in a row. Change the post a little and try again.`)
  if (code === 368) return new MetaRefusal(`${what} has paused posting from this app for now. Wait a while before trying again.`)
  if ([4, 17, 32, 613, 80001, 80002].includes(code)) return new MetaRefusal(`You've reached ${what}'s limit for posts from apps for now. Try again in an hour.`)
  if (forUser) return new MetaRefusal(`${what} said no: ${forUser}`)
  if (code === 10 || code === 200 || code === 283 || /permission/i.test(message)) {
    return new MetaRefusal(`${what} says this app isn't allowed to do that. Check the permissions in step 2 of the guide are added to your Meta app, then connect again.`)
  }
  return new MetaRefusal(`${what} said no (${status})${message ? `: ${message}` : ''}`)
}

export async function graphGet(fetchImpl: Fetch, path: string, params: Record<string, string>, what?: string): Promise<Record<string, unknown>> {
  const res = await fetchImpl(`${GRAPH}${path}?${new URLSearchParams(params).toString()}`)
  const body = await readJson(res)
  if (!res.ok || body.error) throw metaError(res.status, body, what)
  return body
}

export async function graphPost(fetchImpl: Fetch, path: string, params: Record<string, string>, what?: string): Promise<Record<string, unknown>> {
  const res = await fetchImpl(`${GRAPH}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString()
  })
  const body = await readJson(res)
  if (!res.ok || body.error) throw metaError(res.status, body, what)
  return body
}

/** Like graphPost, for a form that carries a file. */
export async function graphUpload(fetchImpl: Fetch, path: string, form: FormData, what?: string): Promise<Record<string, unknown>> {
  // No Content-Type header: fetch writes it, with the boundary between the form's parts.
  const res = await fetchImpl(`${GRAPH}${path}`, { method: 'POST', body: form })
  const body = await readJson(res)
  if (!res.ok || body.error) throw metaError(res.status, body, what)
  return body
}

export function checkKeys(keys: MetaKeys): MetaKeys {
  const clientId = keys.clientId.trim()
  const clientSecret = keys.clientSecret.trim()
  if (!/^\d{6,}$/.test(clientId)) throw new Error("Paste the App ID from your Meta app. It's a long number.")
  if (!clientSecret) throw new Error('Paste the App secret too.')
  return { clientId, clientSecret }
}

export function checkPastedToken(userToken: string): string {
  const token = userToken.trim()
  if (!token || /\s/.test(token)) throw new Error('Paste the whole access token from Graph API Explorer, with no spaces.')
  return token
}

/**
 * Swaps a sign-in for one that lasts. Page sign-ins made from a long-lived user sign-in don't run
 * out. Ones made from a short one last an hour.
 */
export async function longLivedToken(keys: MetaKeys, userToken: string, fetchImpl: Fetch): Promise<string> {
  const long = await graphGet(fetchImpl, '/oauth/access_token', {
    grant_type: 'fb_exchange_token',
    client_id: keys.clientId,
    client_secret: keys.clientSecret,
    fb_exchange_token: userToken
  })
  const token = typeof long.access_token === 'string' ? long.access_token : ''
  if (!token) throw new Error("Facebook didn't return a sign-in. Try connecting again.")
  return token
}

/** Signs in through the browser with the user's own Meta app keys and returns a short-lived sign-in. */
export async function signInToMeta(
  keys: MetaKeys,
  scopes: string[],
  open: AuthRequest['open'],
  fetchImpl: Fetch,
  timeoutMs?: number
): Promise<string> {
  const auth = await requestAuthCode({ authUrl: AUTH_URL, clientId: keys.clientId, scopes, open, redirect: META_REDIRECT, noPkce: true, timeoutMs })
  const short = await graphGet(fetchImpl, '/oauth/access_token', {
    client_id: keys.clientId,
    client_secret: keys.clientSecret,
    redirect_uri: auth.redirectUri,
    code: auth.code
  })
  const token = typeof short.access_token === 'string' ? short.access_token : ''
  if (!token) throw new Error("Facebook didn't return a sign-in. Try connecting again.")
  return token
}
