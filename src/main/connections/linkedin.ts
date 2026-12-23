import { POST_LIMITS } from '@shared/batches'
import { requestAuthCode, type AuthRequest } from './oauth'

const AUTH_URL = 'https://www.linkedin.com/oauth/v2/authorization'
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken'
const USERINFO_URL = 'https://api.linkedin.com/v2/userinfo'
const POSTS_URL = 'https://api.linkedin.com/v2/ugcPosts'
const ASSETS_URL = 'https://api.linkedin.com/v2/assets'
const REGISTER_URL = `${ASSETS_URL}?action=registerUpload`

/**
 * LinkedIn only sends people back to an address registered on the app in advance, so this one
 * is fixed. The setup guide tells the user to add exactly this.
 */
export const LINKEDIN_REDIRECT = { host: 'localhost', port: 42813, path: '/linkedin' } as const
export const LINKEDIN_REDIRECT_URL = `http://${LINKEDIN_REDIRECT.host}:${LINKEDIN_REDIRECT.port}${LINKEDIN_REDIRECT.path}`

/** Post as the member, and know who they are. Nothing about their network or messages. */
export const LINKEDIN_SCOPES = ['openid', 'profile', 'w_member_social']

/** LinkedIn's own limit on the length of a post. */
export const LINKEDIN_POST_LIMIT = POST_LIMITS.linkedin

/** What's kept (encrypted) for a connected LinkedIn profile. */
export interface LinkedInAccount {
  clientId: string
  clientSecret: string
  accessToken: string
  /** LinkedIn sign-ins last about 60 days and can't be renewed without the user. */
  expiresAt: number
  personId: string
  name: string
}

type Fetch = typeof fetch

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

export const LINKEDIN_EXPIRED = 'Your LinkedIn sign-in has run out. It lasts about 60 days. Sign in again in Settings, then try again.'

function linkedInError(status: number, body: Record<string, unknown>): Error {
  const code = typeof body.error === 'string' ? body.error : ''
  const description =
    typeof body.error_description === 'string' ? body.error_description : typeof body.message === 'string' ? body.message : ''
  if (code === 'invalid_client') return new Error("LinkedIn didn't recognise the client ID or secret. Check you copied both in full.")
  if (code === 'invalid_redirect_uri' || /redirect/i.test(description)) {
    return new Error(`LinkedIn doesn't have this app's return address. Add ${LINKEDIN_REDIRECT_URL} under "Authorized redirect URLs" on your LinkedIn app's Auth tab.`)
  }
  if (status === 401) return new Error(LINKEDIN_EXPIRED)
  if (status === 403) {
    return new Error('LinkedIn refused. Check that your LinkedIn app has both "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect" added under Products.')
  }
  if (status === 422 && /duplicate/i.test(description)) return new Error("LinkedIn won't post the same text twice in a row. Change the post a little and try again.")
  if (status === 429) return new Error("You've reached LinkedIn's daily limit for posts from apps. Try again tomorrow.")
  return new Error(`LinkedIn said no (${status})${description ? `: ${description}` : code ? `: ${code}` : ''}`)
}

/** Signs in with the user's own LinkedIn app keys and returns what's needed to post later. */
export async function connectLinkedIn(
  keys: { clientId: string; clientSecret: string },
  open: AuthRequest['open'],
  fetchImpl: Fetch = fetch,
  now: () => number = Date.now,
  timeoutMs?: number
): Promise<LinkedInAccount> {
  const clientId = keys.clientId.trim()
  const clientSecret = keys.clientSecret.trim()
  if (!clientId || /\s/.test(clientId)) throw new Error('Paste the Client ID from your LinkedIn app\'s Auth tab.')
  if (!clientSecret) throw new Error('Paste the client secret too.')

  let auth
  try {
    auth = await requestAuthCode({
      authUrl: AUTH_URL,
      clientId,
      scopes: LINKEDIN_SCOPES,
      open,
      redirect: LINKEDIN_REDIRECT,
      noPkce: true,
      timeoutMs
    })
  } catch (err) {
    // LinkedIn reports setup problems by sending the user back with an error name.
    const message = err instanceof Error ? err.message : String(err)
    if (/unauthorized_scope_error/.test(message)) throw linkedInError(403, {})
    if (/user_cancelled/.test(message)) throw new Error('You cancelled the sign-in.')
    throw err
  }
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: auth.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: auth.redirectUri
    }).toString()
  })
  const tokens = await readJson(res)
  if (!res.ok) throw linkedInError(res.status, tokens)
  const accessToken = typeof tokens.access_token === 'string' ? tokens.access_token : ''
  if (!accessToken) throw new Error("LinkedIn didn't return a sign-in. Try connecting again.")
  const seconds = typeof tokens.expires_in === 'number' ? tokens.expires_in : 60 * 24 * 60 * 60

  const who = await fetchImpl(USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` } })
  const info = await readJson(who)
  if (!who.ok) throw linkedInError(who.status, info)
  const personId = typeof info.sub === 'string' ? info.sub : ''
  if (!personId) throw new Error("LinkedIn didn't say which profile signed in. Try connecting again.")
  const name = typeof info.name === 'string' && info.name ? info.name : 'your profile'
  return { clientId, clientSecret, accessToken, expiresAt: now() + seconds * 1000, personId, name }
}

/** A picture or video to post, with its contents. */
export interface LinkedInMedia {
  kind: 'image' | 'video'
  mime: string
  data: Uint8Array
}

/** Pauses between checks on a video LinkedIn is still processing. Tests pass one that doesn't wait. */
type Wait = (ms: number) => Promise<void>
const pause: Wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function apiHeaders(account: LinkedInAccount): Record<string, string> {
  return {
    Authorization: `Bearer ${account.accessToken}`,
    'Content-Type': 'application/json',
    'X-Restli-Protocol-Version': '2.0.0'
  }
}

/**
 * Uploads a picture or video to LinkedIn for the member's next post and resolves with its id.
 * Three steps, as LinkedIn's "Share on LinkedIn" guide sets out: say a file is coming, send it to
 * the address LinkedIn gives back, then (for a video) give LinkedIn a moment to process it.
 */
async function uploadToLinkedIn(account: LinkedInAccount, media: LinkedInMedia, fetchImpl: Fetch, wait: Wait): Promise<string> {
  const what = media.kind === 'video' ? 'video' : 'picture'
  const registered = await fetchImpl(REGISTER_URL, {
    method: 'POST',
    headers: apiHeaders(account),
    body: JSON.stringify({
      registerUploadRequest: {
        recipes: [`urn:li:digitalmediaRecipe:feedshare-${media.kind}`],
        owner: `urn:li:person:${account.personId}`,
        serviceRelationships: [{ relationshipType: 'OWNER', identifier: 'urn:li:userGeneratedContent' }]
      }
    })
  })
  const body = await readJson(registered)
  if (!registered.ok) throw linkedInError(registered.status, body)
  const value = (body.value ?? {}) as Record<string, unknown>
  const mechanism = (value.uploadMechanism ?? {}) as Record<string, { uploadUrl?: unknown } | undefined>
  const uploadUrl = mechanism['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest']?.uploadUrl
  const asset = typeof value.asset === 'string' ? value.asset : ''
  // The sign-in goes along with the file, so only ever send it to LinkedIn itself.
  if (typeof uploadUrl !== 'string' || !isLinkedInAddress(uploadUrl) || !asset.startsWith('urn:li:digitalmediaAsset:')) {
    throw new Error(`LinkedIn didn't say where to send the ${what}. Try again in a minute.`)
  }
  const sent = await fetchImpl(uploadUrl, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${account.accessToken}`, 'Content-Type': 'application/octet-stream' },
    body: media.data as unknown as BodyInit
  })
  if (!sent.ok) {
    if (sent.status === 401) throw new Error(LINKEDIN_EXPIRED)
    throw new Error(`LinkedIn wouldn't take the ${what} (${sent.status}). Check it's a JPEG, PNG or GIF picture or an MP4 video and try again.`)
  }
  if (media.kind === 'video') await videoReady(account, asset, fetchImpl, wait)
  return asset
}

function isLinkedInAddress(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && (hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com'))
  } catch {
    return false
  }
}

/**
 * Waits for LinkedIn to finish processing a video, for up to about a minute. If LinkedIn won't
 * say how it's going, carry on and let the post itself report any problem.
 */
async function videoReady(account: LinkedInAccount, asset: string, fetchImpl: Fetch, wait: Wait): Promise<void> {
  const id = asset.slice('urn:li:digitalmediaAsset:'.length)
  for (let tries = 0; tries < 20; tries++) {
    const res = await fetchImpl(`${ASSETS_URL}/${encodeURIComponent(id)}`, { headers: apiHeaders(account) })
    if (!res.ok) return
    const body = await readJson(res)
    const recipes = Array.isArray(body.recipes) ? (body.recipes as { status?: unknown }[]) : []
    const status = String(recipes[0]?.status ?? '')
    if (status === 'AVAILABLE') return
    if (/FAIL|ABANDON/.test(status)) throw new Error("LinkedIn couldn't process that video. Try a shorter MP4.")
    if (!/PROCESSING|WAITING|NEW/.test(status)) return
    await wait(3000)
  }
}

/**
 * Publishes a post on the member's own profile, visible to everyone, with a picture or video if
 * one is given. Resolves with a link to it.
 */
export async function postToLinkedIn(
  account: LinkedInAccount,
  text: string,
  fetchImpl: Fetch = fetch,
  now: () => number = Date.now,
  media?: LinkedInMedia,
  wait: Wait = pause
): Promise<string> {
  const post = text.trim()
  if (!post) throw new Error("There's nothing to post.")
  if (post.length > LINKEDIN_POST_LIMIT) {
    throw new Error(`This post is ${post.length} characters. LinkedIn allows ${LINKEDIN_POST_LIMIT}. Ask for a shorter one.`)
  }
  if (now() >= account.expiresAt) throw new Error(LINKEDIN_EXPIRED)
  const asset = media ? await uploadToLinkedIn(account, media, fetchImpl, wait) : ''
  const share = media
    ? { shareMediaCategory: media.kind === 'video' ? 'VIDEO' : 'IMAGE', media: [{ status: 'READY', media: asset }] }
    : { shareMediaCategory: 'NONE' }
  const res = await fetchImpl(POSTS_URL, {
    method: 'POST',
    headers: apiHeaders(account),
    body: JSON.stringify({
      author: `urn:li:person:${account.personId}`,
      lifecycleState: 'PUBLISHED',
      specificContent: {
        'com.linkedin.ugc.ShareContent': { shareCommentary: { text: post }, ...share }
      },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' }
    })
  })
  if (!res.ok) throw linkedInError(res.status, await readJson(res))
  const id = res.headers.get('x-restli-id') ?? ''
  return id ? `https://www.linkedin.com/feed/update/${encodeURIComponent(id)}/` : ''
}
