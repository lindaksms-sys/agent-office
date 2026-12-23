import { accountName, NothingSentError } from '@shared/batches'
import { parseBlogDraft } from '@shared/blog'
import { deliveryTarget } from '@shared/delivery'
import { mediaProblem } from '@shared/media'
import type { Approval, ApprovalMedia } from '@shared/types'
import { postToFacebookPage, selectedPage, type FacebookAccount } from './facebook'
import { postToInstagram, selectedProfile, type InstagramAccount } from './instagram'
import { LINKEDIN_EXPIRED, postToLinkedIn, type LinkedInAccount } from './linkedin'
import { postToThreads, THREADS_EXPIRED, type ThreadsAccount } from './threads'
import { publishBlogPost, type WebsiteAccount } from './website'

/**
 * Posting an approved item on the platform it's for. The app uses this on the user's computer and the sender
 * uses it in the user's Cloudflare account, so nothing here may need Node or Electron.
 */

/** The sign-ins a post can go out through. */
export interface PostingAccounts {
  linkedin?: LinkedInAccount
  facebook?: FacebookAccount
  instagram?: InstagramAccount
  threads?: ThreadsAccount
  website?: WebsiteAccount
}

export type PostingId = keyof PostingAccounts
export const POSTING_IDS: PostingId[] = ['linkedin', 'facebook', 'instagram', 'threads', 'website']
export const isPostingId = (id: unknown): id is PostingId => POSTING_IDS.includes(id as PostingId)

/** Whose account this is, or an empty string when it isn't connected. */
export function accountOf(accounts: PostingAccounts, id: PostingId): string {
  if (id === 'linkedin') return accounts.linkedin?.name ?? ''
  if (id === 'facebook') return (accounts.facebook && selectedPage(accounts.facebook)?.name) ?? ''
  if (id === 'instagram') return (accounts.instagram && selectedProfile(accounts.instagram)?.username) ?? ''
  if (id === 'threads') return accounts.threads?.username ?? ''
  return accounts.website ? new URL(accounts.website.siteUrl).host : ''
}

/** Where each platform's posts are handed over. Threads checks for itself that it can be reached. */
const POSTING_TO: Partial<Record<PostingId, string>> = {
  linkedin: 'https://api.linkedin.com',
  facebook: 'https://graph.facebook.com',
  instagram: 'https://graph.facebook.com'
}

/**
 * Makes sure the platform can be reached before a timed post is handed over. A computer that has just woken
 * up often has no connection yet. This way it's certain that nothing went out and it's safe to try again.
 */
async function checkOnline(id: PostingId, accounts: PostingAccounts): Promise<void> {
  const address = id === 'website' ? accounts.website?.backendUrl : POSTING_TO[id]
  if (!address) return
  try {
    // Any answer will do, even a refusal.
    await fetch(address, { method: 'HEAD' })
  } catch {
    throw new NothingSentError(`Couldn't reach ${new URL(address).host}, so nothing was sent. Check your internet connection.`)
  }
}

export interface Sent {
  /** A line saying where it went from. */
  detail: string
  link?: string
  /** Something the user still has to do. */
  note?: string
}

export interface SendOptions {
  /** The task's title, for a blog post without one of its own. */
  title: string
  notes?: string
  media?: ApprovalMedia & { data: Uint8Array }
  /** Gives back the website sign-in, renewed and saved first if it was about to run out. */
  freshWebsite(): Promise<WebsiteAccount>
}

/** Posts one approved item. Resolves with where it went, or throws with why it didn't. */
export async function sendPost(
  approval: Pick<Approval, 'channel' | 'destination' | 'content' | 'imageUrl' | 'threads' | 'sendAs' | 'sendAt' | 'draftOnly'>,
  accounts: PostingAccounts,
  { title, notes = '', media, freshWebsite }: SendOptions
): Promise<Sent> {
  const target = deliveryTarget(approval)
  if (!isPostingId(target) || !accounts[target]) throw new Error('The account this would go out through is no longer connected.')
  const account = accountOf(accounts, target)
  // The user approved a timed post for one account. If another has been connected since, it isn't theirs to post to.
  if (approval.sendAs && account !== approval.sendAs) {
    throw new Error(
      `You approved this for ${accountName(target, approval.sendAs)}, but ${accountName(target, account)} is connected now, so it wasn't posted.`
    )
  }
  if (accounts.linkedin && target === 'linkedin' && accounts.linkedin.expiresAt <= Date.now()) throw new Error(LINKEDIN_EXPIRED)
  if (accounts.threads && target === 'threads' && accounts.threads.expiresAt <= Date.now()) throw new Error(THREADS_EXPIRED)
  if (approval.sendAt !== undefined) await checkOnline(target, accounts)
  // A file the user attached must go out with the post or not at all: never post the words without it.
  if (media) {
    const problem = mediaProblem(target, media)
    if (problem) throw new Error(problem)
  }
  const withIt = media ? ` with your ${media.kind === 'video' ? 'video' : 'picture'}` : ''
  const posted = (detail: string, link: string): Sent => ({ detail, ...(link ? { link } : {}) })

  if (target === 'linkedin') {
    return posted(`Posted on LinkedIn as ${account}${withIt}`, await postToLinkedIn(accounts.linkedin!, approval.content, fetch, Date.now, media))
  }
  if (target === 'facebook') {
    return posted(`Posted on Facebook as ${account}${withIt}`, await postToFacebookPage(accounts.facebook!, approval.content, fetch, media))
  }
  if (target === 'instagram') {
    return posted(`Posted on Instagram as @${account}`, await postToInstagram(accounts.instagram!, approval.content, approval.imageUrl ?? ''))
  }
  if (target === 'threads') {
    const link = await postToThreads(accounts.threads!, { text: approval.content, imageUrl: approval.imageUrl, ...approval.threads })
    return posted(`Posted on Threads as @${account}`, link)
  }
  const result = await publishBlogPost(await freshWebsite(), parseBlogDraft(approval.content, title), notes, { draftOnly: approval.draftOnly })
  if (result.state === 'published') return posted(`Published on ${account}`, result.link ?? '')
  const why = result.issues?.length ? `Your site wouldn't publish it yet: ${result.issues.join('; ')}. ` : ''
  return { detail: `Saved as a draft on ${account}`, note: `${why}Open your site's admin to check it and publish it.` }
}
