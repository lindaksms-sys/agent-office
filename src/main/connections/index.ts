import { app, safeStorage, shell } from 'electron'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deliveryRoute, deliveryTarget, readyToDeliver } from '@shared/delivery'
import { parseBlogDraft } from '@shared/blog'
import { parseEmailDraft } from '@shared/email'
import { mediaProblem } from '@shared/media'
import type { Approval, ConnectionId, ConnectionStatus, WebsiteDetails } from '@shared/types'
import { connectFacebook, connectFacebookWithToken, postToFacebookPage, selectedPage, type FacebookAccount } from './facebook'
import { NothingSharedError } from './meta'
import { connectGmail, revokeGmail, sendGmail, type GmailAccount } from './gmail'
import { connectInstagram, connectInstagramWithToken, postToInstagram, selectedProfile, type InstagramAccount } from './instagram'
import { connectLinkedIn, LINKEDIN_EXPIRED, postToLinkedIn, type LinkedInAccount } from './linkedin'
import type { MediaFile } from '../media'
import { connectWebsite, needsRenewal, publishBlogPost, renewWebsite, signOutWebsite, type WebsiteAccount } from './website'

/** Everything secret about connected accounts. Only ever on disk encrypted, and never sent to the window. */
interface Secrets {
  gmail?: GmailAccount
  linkedin?: LinkedInAccount
  facebook?: FacebookAccount
  instagram?: InstagramAccount
  website?: WebsiteAccount
}

const file = () => join(app.getPath('userData'), 'connections.bin')

let secrets: Secrets = {}

/** Reads saved connections into memory. Call once, after the app is ready. */
export async function initConnections(): Promise<void> {
  secrets = {}
  try {
    if (!existsSync(file())) return
    const { result } = await safeStorage.decryptStringAsync(readFileSync(file()))
    secrets = JSON.parse(result) as Secrets
  } catch {
    // Unreadable (for example the file was copied from another computer). Start with nothing connected.
    secrets = {}
  }
}

async function save(): Promise<void> {
  if (Object.keys(secrets).length === 0) {
    rmSync(file(), { force: true })
    return
  }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error("This computer can't encrypt saved sign-ins, so the connection wasn't saved.")
  }
  const tmp = file() + '.tmp'
  writeFileSync(tmp, await safeStorage.encryptStringAsync(JSON.stringify(secrets)))
  renameSync(tmp, file())
}

export function connectionStatuses(): ConnectionStatus[] {
  return [
    { id: 'gmail', connected: !!secrets.gmail, account: secrets.gmail?.email ?? '' },
    {
      id: 'linkedin',
      connected: !!secrets.linkedin,
      account: secrets.linkedin?.name ?? '',
      ...(secrets.linkedin ? { expiresAt: secrets.linkedin.expiresAt } : {})
    },
    {
      id: 'facebook',
      connected: !!secrets.facebook,
      account: (secrets.facebook && selectedPage(secrets.facebook)?.name) ?? '',
      ...(secrets.facebook
        ? { choices: secrets.facebook.pages.map((p) => ({ id: p.id, name: p.name })), choice: secrets.facebook.pageId }
        : {})
    },
    {
      id: 'instagram',
      connected: !!secrets.instagram,
      account: (secrets.instagram && selectedProfile(secrets.instagram)?.username) ?? '',
      ...(secrets.instagram
        ? {
            choices: secrets.instagram.profiles.map((p) => ({ id: p.id, name: `@${p.username}` })),
            choice: secrets.instagram.profileId
          }
        : {})
    },
    { id: 'website', connected: !!secrets.website, account: secrets.website ? new URL(secrets.website.siteUrl).host : '' }
  ]
}

const openInBrowser = (url: string) => shell.openExternal(url)

/** Set when a Meta sign-in came back with no Pages, so the next try for that account also asks for the business portfolio. */
const needsBusiness = new Set<ConnectionId>()

/** Runs a Facebook or Instagram sign-in, widening what's asked for once if Facebook shared no Pages at all. */
async function signInToMeta<T>(id: ConnectionId, signIn: (withBusiness: boolean) => Promise<T>): Promise<T> {
  const withBusiness = needsBusiness.has(id)
  try {
    const account = await signIn(withBusiness)
    needsBusiness.delete(id)
    return account
  } catch (err) {
    if (!(err instanceof NothingSharedError) || !err.noPages) throw err
    if (withBusiness) {
      throw new Error(`${err.message} Check that you're an admin of the Page and that you ticked it when Facebook asked which Pages to share.`)
    }
    needsBusiness.add(id)
    throw new Error(
      `${err.message} Press the sign-in button again. This time Facebook will also ask about your business portfolio, which is where it keeps some Pages. When it asks which Pages to share, tick yours.`
    )
  }
}

/**
 * Signs in to one service with the user's own keys for it, and keeps the result (encrypted).
 * `token` is only for services where the user can make a sign-in on the service's own site instead.
 */
export async function connectAccount(id: ConnectionId, clientId: string, clientSecret: string, token?: string): Promise<void> {
  let keys = { clientId, clientSecret }
  // Instagram goes through the same Meta app as the Facebook Page, so its keys can be reused.
  if (id === 'instagram' && !clientId.trim() && !clientSecret.trim() && secrets.facebook) {
    keys = { clientId: secrets.facebook.clientId, clientSecret: secrets.facebook.clientSecret }
  }
  if (id === 'gmail') secrets = { ...secrets, gmail: await connectGmail(keys, openInBrowser) }
  else if (id === 'linkedin') secrets = { ...secrets, linkedin: await connectLinkedIn(keys, openInBrowser) }
  else if (id === 'facebook') {
    const facebook = token
      ? await connectFacebookWithToken(keys, token)
      : await signInToMeta(id, (withBusiness) => connectFacebook(keys, openInBrowser, { withBusiness }))
    secrets = { ...secrets, facebook }
  } else if (id === 'instagram') {
    const instagram = token
      ? await connectInstagramWithToken(keys, token)
      : await signInToMeta(id, (withBusiness) => connectInstagram(keys, openInBrowser, { withBusiness }))
    secrets = { ...secrets, instagram }
  } else {
    throw new Error("Agent Office doesn't know how to connect that yet.")
  }
  await save()
}

/**
 * Signs in to the user's website as its admin and keeps the sign-in (encrypted). The password is passed
 * straight to the site's own backend and isn't kept anywhere.
 */
export async function connectWebsiteAccount(details: WebsiteDetails): Promise<void> {
  secrets = { ...secrets, website: await connectWebsite(details) }
  await save()
}

let renewing: Promise<WebsiteAccount> | null = null

/**
 * The website sign-in, renewed if it's about to run out. A renewed sign-in replaces the old one for good,
 * so it's saved before anything uses it, and two things publishing at once share one renewal.
 */
async function freshWebsite(): Promise<WebsiteAccount> {
  const saved = secrets.website
  if (!saved) throw new Error('The account this would go out through is no longer connected.')
  if (!needsRenewal(saved, Date.now())) return saved
  renewing ??= (async () => {
    try {
      const renewed = await renewWebsite(saved)
      // Only keep it if the same site is still connected: the user may have disconnected meanwhile.
      if (secrets.website?.refreshToken === saved.refreshToken) {
        secrets = { ...secrets, website: renewed }
        await save()
      }
      return renewed
    } finally {
      renewing = null
    }
  })()
  return renewing
}

/** Picks which Page (or similar) a connection posts to, from the ones the sign-in covers. */
export async function chooseAccount(id: ConnectionId, choice: string): Promise<void> {
  if (id === 'facebook' && secrets.facebook?.pages.some((p) => p.id === choice)) {
    secrets = { ...secrets, facebook: { ...secrets.facebook, pageId: choice } }
  } else if (id === 'instagram' && secrets.instagram?.profiles.some((p) => p.id === choice)) {
    secrets = { ...secrets, instagram: { ...secrets.instagram, profileId: choice } }
  } else {
    return
  }
  await save()
}

/** Signs in again with the keys saved the first time, for sign-ins that run out. */
export async function reconnectAccount(id: ConnectionId): Promise<void> {
  // The website has no saved keys to sign in with again: its password is never kept.
  if (id === 'website') throw new Error('Sign in to your website again from its card.')
  const saved = secrets[id]
  if (!saved) throw new Error('Connect this account first.')
  await connectAccount(id, saved.clientId, saved.clientSecret)
}

export async function disconnect(id: ConnectionId): Promise<void> {
  const gmail = id === 'gmail' ? secrets.gmail : undefined
  const website = id === 'website' ? secrets.website : undefined
  if (!secrets[id]) return
  const { [id]: _gone, ...rest } = secrets
  secrets = rest
  await save()
  // LinkedIn has no way for an app like this to cancel a sign-in, and Facebook's needs a sign-in that isn't
  // kept, so for those forgetting it is all there is to do.
  if (gmail) await revokeGmail(gmail)
  if (website) await signOutWebsite(website)
}

/** True when an approved item can go straight out through a connected account. */
export function canDeliver(approval: Approval): boolean {
  return readyToDeliver(approval, deliveryRoute(approval, connectionStatuses()))
}

/**
 * Sends an item the user has approved. Only the orchestrator calls this, and only from the
 * user's own click on Approve. Resolves with a line saying where it went from.
 */
export async function deliver(
  approval: Approval,
  taskTitle: string,
  notes = '',
  media?: MediaFile
): Promise<{ detail: string; link?: string; note?: string }> {
  const route = deliveryRoute(approval, connectionStatuses())
  // A file the user attached must go out with the post or not at all: never post the words without it.
  if (media && route) {
    const problem = mediaProblem(route.id, media)
    if (problem) throw new Error(problem)
  }
  const withIt = media ? ` with your ${media.kind === 'video' ? 'video' : 'picture'}` : ''
  if (route?.id === 'gmail' && secrets.gmail) {
    await sendGmail(secrets.gmail, approval.destination, parseEmailDraft(approval.content, taskTitle))
    return { detail: `Sent from ${secrets.gmail.email}` }
  }
  if (route?.id === 'linkedin' && secrets.linkedin) {
    const link = await postToLinkedIn(secrets.linkedin, approval.content, fetch, Date.now, media)
    return { detail: `Posted on LinkedIn as ${secrets.linkedin.name}${withIt}`, ...(link ? { link } : {}) }
  }
  if (route?.id === 'facebook' && secrets.facebook) {
    const link = await postToFacebookPage(secrets.facebook, approval.content, fetch, media)
    return { detail: `Posted on Facebook as ${route.account}${withIt}`, ...(link ? { link } : {}) }
  }
  if (route?.id === 'instagram' && secrets.instagram) {
    const link = await postToInstagram(secrets.instagram, approval.content, approval.imageUrl ?? '')
    return { detail: `Posted on Instagram as @${route.account}`, ...(link ? { link } : {}) }
  }
  if (route?.id === 'website' && secrets.website) {
    const account = await freshWebsite()
    const result = await publishBlogPost(account, parseBlogDraft(approval.content, taskTitle), notes, { draftOnly: approval.draftOnly })
    if (result.state === 'published') return { detail: `Published on ${route.account}`, ...(result.link ? { link: result.link } : {}) }
    const why = result.issues?.length ? `Your site wouldn't publish it yet: ${result.issues.join('; ')}. ` : ''
    return { detail: `Saved as a draft on ${route.account}`, note: `${why}Open your site's admin to check it and publish it.` }
  }
  if (secrets.linkedin && deliveryTarget(approval) === 'linkedin') throw new Error(LINKEDIN_EXPIRED)
  throw new Error('The account this would go out through is no longer connected.')
}
