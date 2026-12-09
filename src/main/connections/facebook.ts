import { requestAuthCode, type AuthRequest } from './oauth'

const VERSION = 'v27.0'
const AUTH_URL = `https://www.facebook.com/${VERSION}/dialog/oauth`
const GRAPH = `https://graph.facebook.com/${VERSION}`

/**
 * Facebook lets an app that's still in Development mode send people back to localhost without
 * registering the address. Once the app is Live it only accepts https addresses, which a desktop
 * app can't offer, so signing in has to happen while the user's app is in Development mode.
 */
export const FACEBOOK_REDIRECT = { host: 'localhost', port: 42814, path: '/facebook' } as const

/** List the user's Pages and publish posts to them. Nothing about their personal profile or messages. */
export const FACEBOOK_SCOPES = ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement']
/** Facebook keeps Pages that belong to a business portfolio behind this one. Only asked for when needed. */
export const FACEBOOK_BUSINESS_SCOPE = 'business_management'

/** Facebook's own limit on the length of a post. */
export const FACEBOOK_POST_LIMIT = 63206

export interface FacebookPage {
  id: string
  name: string
  /** Lets the app post as this Page only. It doesn't run out, though Facebook cancels it if the user changes their password. */
  accessToken: string
}

/** What's kept (encrypted) for connected Facebook Pages. */
export interface FacebookAccount {
  clientId: string
  clientSecret: string
  pages: FacebookPage[]
  /** The Page that approved posts go to. */
  pageId: string
}

type Fetch = typeof fetch

/** Thrown when sign-in worked but Facebook shared no Pages, so the caller can ask for more next time. */
export class NoPagesError extends Error {}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

export const FACEBOOK_SIGNED_OUT =
  'Facebook has signed Agent Office out of your Page. This happens if you change your Facebook password. Connect Facebook again in Settings, then try again.'

function facebookError(status: number, body: Record<string, unknown>): Error {
  const error = (body.error && typeof body.error === 'object' ? body.error : {}) as Record<string, unknown>
  const code = typeof error.code === 'number' ? error.code : 0
  const message = typeof error.message === 'string' ? error.message : ''
  if (code === 101 || /validating application|invalid client id|application id/i.test(message)) {
    return new Error("Facebook didn't recognise the App ID. Copy it again from App settings, Basic.")
  }
  if (/client secret/i.test(message)) return new Error("Facebook didn't recognise the App secret. Copy it again from App settings, Basic.")
  if (code === 191 || /redirect_uri/i.test(message)) {
    return new Error('Facebook only allows sign-in from this computer while your Meta app is in Development mode. Switch it to Development, sign in, then publish it again.')
  }
  if (code === 190) return new Error(FACEBOOK_SIGNED_OUT)
  if (code === 506) return new Error("Facebook won't post the same text twice in a row. Change the post a little and try again.")
  if (code === 368) return new Error('Facebook has paused posting from this app for now. Wait a while before trying again.')
  if ([4, 17, 32, 613, 80001].includes(code)) return new Error("You've reached Facebook's limit for posts from apps for now. Try again in an hour.")
  if (code === 10 || code === 200 || code === 283 || /permission/i.test(message)) {
    return new Error('Facebook says this app may not post to that Page. Check that pages_manage_posts and pages_read_engagement are added to the app\'s use case, then connect Facebook again and choose the Page.')
  }
  return new Error(`Facebook said no (${status})${message ? `: ${message}` : ''}`)
}

async function graphGet(fetchImpl: Fetch, path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetchImpl(`${GRAPH}${path}?${new URLSearchParams(params).toString()}`)
  const body = await readJson(res)
  if (!res.ok || body.error) throw facebookError(res.status, body)
  return body
}

function checkKeys(keys: { clientId: string; clientSecret: string }): { clientId: string; clientSecret: string } {
  const clientId = keys.clientId.trim()
  const clientSecret = keys.clientSecret.trim()
  if (!/^\d{6,}$/.test(clientId)) throw new Error('Paste the App ID from your Meta app. It\'s a long number.')
  if (!clientSecret) throw new Error('Paste the App secret too.')
  return { clientId, clientSecret }
}

/** Turns a sign-in into Page sign-ins that last, and lists the Pages the user can post to. */
async function pagesFor(
  keys: { clientId: string; clientSecret: string },
  userToken: string,
  fetchImpl: Fetch
): Promise<FacebookAccount> {
  // A Page sign-in made from a long-lived user sign-in doesn't run out. One made from a short one lasts an hour.
  const long = await graphGet(fetchImpl, '/oauth/access_token', {
    grant_type: 'fb_exchange_token',
    client_id: keys.clientId,
    client_secret: keys.clientSecret,
    fb_exchange_token: userToken
  })
  const longToken = typeof long.access_token === 'string' ? long.access_token : ''
  if (!longToken) throw new Error("Facebook didn't return a sign-in. Try connecting again.")

  const listed = await graphGet(fetchImpl, '/me/accounts', { fields: 'id,name,access_token,tasks', limit: '100', access_token: longToken })
  const rows = Array.isArray(listed.data) ? (listed.data as Record<string, unknown>[]) : []
  const pages: FacebookPage[] = rows
    .filter((p) => !Array.isArray(p.tasks) || p.tasks.includes('CREATE_CONTENT'))
    .filter((p) => typeof p.id === 'string' && typeof p.access_token === 'string' && p.access_token)
    .map((p) => ({ id: p.id as string, name: typeof p.name === 'string' && p.name ? p.name : 'your Page', accessToken: p.access_token as string }))
  if (pages.length === 0) {
    throw new NoPagesError(
      rows.length > 0
        ? "You can't create posts on the Page Facebook shared. Ask the Page's owner to give you access to create content."
        : "Facebook didn't share any Pages with Agent Office."
    )
  }
  return { ...keys, pages, pageId: pages[0].id }
}

/** Signs in with the user's own Meta app keys and returns the Pages they chose to share. */
export async function connectFacebook(
  keys: { clientId: string; clientSecret: string },
  open: AuthRequest['open'],
  opts: { fetchImpl?: Fetch; timeoutMs?: number; withBusiness?: boolean } = {}
): Promise<FacebookAccount> {
  const checked = checkKeys(keys)
  const fetchImpl = opts.fetchImpl ?? fetch
  const auth = await requestAuthCode({
    authUrl: AUTH_URL,
    clientId: checked.clientId,
    scopes: opts.withBusiness ? [...FACEBOOK_SCOPES, FACEBOOK_BUSINESS_SCOPE] : FACEBOOK_SCOPES,
    open,
    redirect: FACEBOOK_REDIRECT,
    noPkce: true,
    timeoutMs: opts.timeoutMs
  })
  const short = await graphGet(fetchImpl, '/oauth/access_token', {
    client_id: checked.clientId,
    client_secret: checked.clientSecret,
    redirect_uri: auth.redirectUri,
    code: auth.code
  })
  const token = typeof short.access_token === 'string' ? short.access_token : ''
  if (!token) throw new Error("Facebook didn't return a sign-in. Try connecting again.")
  return pagesFor(checked, token, fetchImpl)
}

/**
 * The other way in, for when Facebook won't send the browser back to this computer: the user makes
 * an access token in Meta's own Graph API Explorer and pastes it.
 */
export async function connectFacebookWithToken(
  keys: { clientId: string; clientSecret: string },
  userToken: string,
  fetchImpl: Fetch = fetch
): Promise<FacebookAccount> {
  const checked = checkKeys(keys)
  const token = userToken.trim()
  if (!token || /\s/.test(token)) throw new Error('Paste the whole access token from Graph API Explorer, with no spaces.')
  return pagesFor(checked, token, fetchImpl)
}

export function selectedPage(account: FacebookAccount): FacebookPage | undefined {
  return account.pages.find((p) => p.id === account.pageId)
}

/** Publishes a text post on the chosen Page, as the Page. Resolves with a link to it. */
export async function postToFacebookPage(account: FacebookAccount, text: string, fetchImpl: Fetch = fetch): Promise<string> {
  const post = text.trim()
  if (!post) throw new Error("There's nothing to post.")
  if (post.length > FACEBOOK_POST_LIMIT) {
    throw new Error(`This post is ${post.length} characters. Facebook allows ${FACEBOOK_POST_LIMIT}. Ask for a shorter one.`)
  }
  const page = selectedPage(account)
  if (!page) throw new Error('The Page this would go to is no longer connected. Connect Facebook again in Settings.')
  const res = await fetchImpl(`${GRAPH}/${encodeURIComponent(page.id)}/feed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ message: post, access_token: page.accessToken }).toString()
  })
  const body = await readJson(res)
  if (!res.ok || body.error) throw facebookError(res.status, body)
  const id = typeof body.id === 'string' ? body.id : ''
  return /^[\w-]+$/.test(id) ? `https://www.facebook.com/${id}` : ''
}
