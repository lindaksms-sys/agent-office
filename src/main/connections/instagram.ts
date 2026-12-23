import { POST_LIMITS } from '@shared/batches'
import type { AuthRequest } from './oauth'
import {
  checkKeys,
  checkPastedToken,
  graphGet,
  graphPost,
  longLivedToken,
  META_BUSINESS_SCOPE,
  MetaRefusal,
  NothingSharedError,
  signInToMeta,
  type Fetch,
  type MetaKeys
} from './meta'

/**
 * Find the Instagram account linked to the user's Facebook Page and publish to it. Instagram is
 * reached through the Page, which is why the Page permissions are here too.
 */
export const INSTAGRAM_SCOPES = ['pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish']

/** Instagram's own limits on a caption. */
export const INSTAGRAM_CAPTION_LIMIT = POST_LIMITS.instagram
export const INSTAGRAM_HASHTAG_LIMIT = POST_LIMITS.hashtags

export interface InstagramProfile {
  /** The Instagram account's ID, not its @name. */
  id: string
  username: string
  /** The sign-in of the Facebook Page the account is linked to. Instagram posting goes through it. */
  accessToken: string
}

/** What's kept (encrypted) for connected Instagram accounts. */
export interface InstagramAccount extends MetaKeys {
  profiles: InstagramProfile[]
  /** The account that approved posts go to. */
  profileId: string
}

const WHAT = 'Instagram'

async function profilesFor(keys: MetaKeys, userToken: string, fetchImpl: Fetch): Promise<InstagramAccount> {
  const longToken = await longLivedToken(keys, userToken, fetchImpl)
  const listed = await graphGet(fetchImpl, '/me/accounts', {
    fields: 'id,name,access_token,instagram_business_account{id,username}',
    limit: '100',
    access_token: longToken
  })
  const rows = Array.isArray(listed.data) ? (listed.data as Record<string, unknown>[]) : []
  const profiles: InstagramProfile[] = []
  for (const page of rows) {
    const linked = page.instagram_business_account as Record<string, unknown> | undefined
    if (!linked || typeof linked.id !== 'string' || typeof page.access_token !== 'string' || !page.access_token) continue
    profiles.push({
      id: linked.id,
      username: typeof linked.username === 'string' && linked.username ? linked.username : 'your account',
      accessToken: page.access_token
    })
  }
  if (profiles.length === 0) {
    throw new NothingSharedError(
      rows.length > 0
        ? "None of the Pages Facebook shared has an Instagram account linked to it. Instagram only lets apps post to a business or creator account that's linked to a Facebook Page. Link yours in the Page's settings, under Linked accounts, then connect again."
        : "Facebook didn't share any Pages with Agent Office, and Instagram is reached through your Page.",
      rows.length === 0
    )
  }
  return { ...keys, profiles, profileId: profiles[0].id }
}

/** Signs in with the user's own Meta app keys and returns the Instagram accounts linked to the Pages they shared. */
export async function connectInstagram(
  keys: MetaKeys,
  open: AuthRequest['open'],
  opts: { fetchImpl?: Fetch; timeoutMs?: number; withBusiness?: boolean } = {}
): Promise<InstagramAccount> {
  const checked = checkKeys(keys)
  const fetchImpl = opts.fetchImpl ?? fetch
  const scopes = opts.withBusiness ? [...INSTAGRAM_SCOPES, META_BUSINESS_SCOPE] : INSTAGRAM_SCOPES
  return profilesFor(checked, await signInToMeta(checked, scopes, open, fetchImpl, opts.timeoutMs), fetchImpl)
}

/** The other way in: an access token the user made in Meta's own Graph API Explorer. */
export async function connectInstagramWithToken(keys: MetaKeys, userToken: string, fetchImpl: Fetch = fetch): Promise<InstagramAccount> {
  const checked = checkKeys(keys)
  return profilesFor(checked, checkPastedToken(userToken), fetchImpl)
}

export function selectedProfile(account: InstagramAccount): InstagramProfile | undefined {
  return account.profiles.find((p) => p.id === account.profileId)
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Publishes one picture with a caption on the chosen Instagram account. Resolves with a link to it.
 *
 * Instagram fetches the picture itself, so it has to be online at a public address already. Posting
 * takes two calls: hand over the picture and caption, then publish what Instagram made of them.
 */
export async function postToInstagram(
  account: InstagramAccount,
  caption: string,
  imageUrl: string,
  fetchImpl: Fetch = fetch,
  wait: (ms: number) => Promise<void> = sleep
): Promise<string> {
  const text = caption.trim()
  if (text.length > INSTAGRAM_CAPTION_LIMIT) {
    throw new Error(`This caption is ${text.length} characters. Instagram allows ${INSTAGRAM_CAPTION_LIMIT}. Ask for a shorter one.`)
  }
  const hashtags = text.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0
  if (hashtags > INSTAGRAM_HASHTAG_LIMIT) {
    throw new Error(`This caption has ${hashtags} hashtags. Instagram allows ${INSTAGRAM_HASHTAG_LIMIT}. Ask for fewer.`)
  }
  let picture: URL
  try {
    picture = new URL(imageUrl.trim())
  } catch {
    throw new Error('Instagram needs a picture. Paste the web address of one that\'s already online.')
  }
  if (picture.protocol !== 'https:') throw new Error('The picture\'s web address has to start with https://.')
  const profile = selectedProfile(account)
  if (!profile) throw new Error('The Instagram account this would go to is no longer connected. Connect Instagram again in Settings.')
  const ig = encodeURIComponent(profile.id)

  const container = await graphPost(fetchImpl, `/${ig}/media`, { image_url: picture.toString(), caption: text, access_token: profile.accessToken }, WHAT)
  const containerId = typeof container.id === 'string' ? container.id : ''
  if (!containerId) throw new Error("Instagram didn't accept the picture. Check the link opens the picture itself, and that it's a JPEG.")

  // Instagram usually has a picture ready at once. If not, give it a little while before publishing.
  for (let tries = 0; tries < 10; tries++) {
    const state = await graphGet(fetchImpl, `/${encodeURIComponent(containerId)}`, { fields: 'status_code', access_token: profile.accessToken }, WHAT)
    if (state.status_code === 'FINISHED' || state.status_code === 'PUBLISHED') break
    if (state.status_code === 'ERROR' || state.status_code === 'EXPIRED') {
      throw new Error("Instagram couldn't use that picture. It has to be a JPEG, between 4:5 and 1.91:1 in shape, at an address anyone can open.")
    }
    if (tries === 9) throw new Error('Instagram is taking too long to fetch the picture. Try again in a minute.')
    await wait(3000)
  }

  let published: Record<string, unknown>
  try {
    published = await graphPost(fetchImpl, `/${ig}/media_publish`, { creation_id: containerId, access_token: profile.accessToken }, WHAT)
  } catch (err) {
    // An answer from Instagram means it didn't post. No answer at all means it may have.
    if (err instanceof MetaRefusal) throw err
    throw new Error("Lost contact with Instagram while posting. Check your Instagram before you try again, in case it did go out.")
  }
  const mediaId = typeof published.id === 'string' ? published.id : ''
  if (!mediaId) return ''
  try {
    const media = await graphGet(fetchImpl, `/${encodeURIComponent(mediaId)}`, { fields: 'permalink', access_token: profile.accessToken }, WHAT)
    return typeof media.permalink === 'string' && /^https:\/\/www\.instagram\.com\//.test(media.permalink) ? media.permalink : ''
  } catch {
    // It's posted. Not being able to fetch the link to it isn't a failure.
    return ''
  }
}
