import { POST_LIMITS } from '@shared/batches'
import type { AuthRequest } from './oauth'
import {
  checkKeys,
  checkPastedToken,
  graphGet,
  graphPost,
  graphUpload,
  longLivedToken,
  META_BUSINESS_SCOPE,
  NothingSharedError,
  signInToMeta,
  type Fetch,
  type MetaKeys
} from './meta'

/** List the user's Pages and publish posts to them. Nothing about their personal profile or messages. */
export const FACEBOOK_SCOPES = ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement']

/** Facebook's own limit on the length of a post. */
export const FACEBOOK_POST_LIMIT = POST_LIMITS.facebook

export interface FacebookPage {
  id: string
  name: string
  /** Lets the app post as this Page only. It doesn't run out, though Facebook cancels it if the user changes their password. */
  accessToken: string
}

/** What's kept (encrypted) for connected Facebook Pages. */
export interface FacebookAccount extends MetaKeys {
  pages: FacebookPage[]
  /** The Page that approved posts go to. */
  pageId: string
}

/** Turns a sign-in into Page sign-ins that last, and lists the Pages the user can post to. */
async function pagesFor(keys: MetaKeys, userToken: string, fetchImpl: Fetch): Promise<FacebookAccount> {
  const longToken = await longLivedToken(keys, userToken, fetchImpl)
  const listed = await graphGet(fetchImpl, '/me/accounts', { fields: 'id,name,access_token,tasks', limit: '100', access_token: longToken })
  const rows = Array.isArray(listed.data) ? (listed.data as Record<string, unknown>[]) : []
  const pages: FacebookPage[] = rows
    .filter((p) => !Array.isArray(p.tasks) || p.tasks.includes('CREATE_CONTENT'))
    .filter((p) => typeof p.id === 'string' && typeof p.access_token === 'string' && p.access_token)
    .map((p) => ({ id: p.id as string, name: typeof p.name === 'string' && p.name ? p.name : 'your Page', accessToken: p.access_token as string }))
  if (pages.length === 0) {
    throw new NothingSharedError(
      rows.length > 0
        ? "You can't create posts on the Page Facebook shared. Ask the Page's owner to give you access to create content."
        : "Facebook didn't share any Pages with Agent Office.",
      rows.length === 0
    )
  }
  return { ...keys, pages, pageId: pages[0].id }
}

/** Signs in with the user's own Meta app keys and returns the Pages they chose to share. */
export async function connectFacebook(
  keys: MetaKeys,
  open: AuthRequest['open'],
  opts: { fetchImpl?: Fetch; timeoutMs?: number; withBusiness?: boolean } = {}
): Promise<FacebookAccount> {
  const checked = checkKeys(keys)
  const fetchImpl = opts.fetchImpl ?? fetch
  const scopes = opts.withBusiness ? [...FACEBOOK_SCOPES, META_BUSINESS_SCOPE] : FACEBOOK_SCOPES
  return pagesFor(checked, await signInToMeta(checked, scopes, open, fetchImpl, opts.timeoutMs), fetchImpl)
}

/**
 * The other way in, for when Facebook won't send the browser back to this computer: the user makes
 * an access token in Meta's own Graph API Explorer and pastes it.
 */
export async function connectFacebookWithToken(keys: MetaKeys, userToken: string, fetchImpl: Fetch = fetch): Promise<FacebookAccount> {
  const checked = checkKeys(keys)
  return pagesFor(checked, checkPastedToken(userToken), fetchImpl)
}

export function selectedPage(account: FacebookAccount): FacebookPage | undefined {
  return account.pages.find((p) => p.id === account.pageId)
}

/** A picture to post, with its contents. */
export interface FacebookPicture {
  name: string
  mime: string
  data: Uint8Array
}

/**
 * Publishes a post on the chosen Page, as the Page, with a picture if one is given.
 * Resolves with a link to it.
 */
export async function postToFacebookPage(
  account: FacebookAccount,
  text: string,
  fetchImpl: Fetch = fetch,
  picture?: FacebookPicture
): Promise<string> {
  const post = text.trim()
  if (!post) throw new Error("There's nothing to post.")
  if (post.length > FACEBOOK_POST_LIMIT) {
    throw new Error(`This post is ${post.length} characters. Facebook allows ${FACEBOOK_POST_LIMIT}. Ask for a shorter one.`)
  }
  const page = selectedPage(account)
  if (!page) throw new Error('The Page this would go to is no longer connected. Connect Facebook again in Settings.')
  if (picture) {
    // A photo post: the picture goes up as a form upload and the words become its caption.
    const form = new FormData()
    form.append('caption', post)
    form.append('access_token', page.accessToken)
    form.append('source', new Blob([picture.data as BlobPart], { type: picture.mime }), picture.name)
    const body = await graphUpload(fetchImpl, `/${encodeURIComponent(page.id)}/photos`, form)
    const id = typeof body.post_id === 'string' ? body.post_id : typeof body.id === 'string' ? body.id : ''
    return /^[\w-]+$/.test(id) ? `https://www.facebook.com/${id}` : ''
  }
  const body = await graphPost(fetchImpl, `/${encodeURIComponent(page.id)}/feed`, { message: post, access_token: page.accessToken })
  const id = typeof body.id === 'string' ? body.id : ''
  return /^[\w-]+$/.test(id) ? `https://www.facebook.com/${id}` : ''
}
