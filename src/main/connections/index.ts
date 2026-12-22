import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { accountName, NothingSentError } from '@shared/batches'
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
import { host } from '../host'
import type { MediaFile } from '../media'
import { connectN8n, listWorkflows, workflowRuns, type N8nAccount } from './n8n'
import { workflowsList, workflowText, type N8nWorkflow } from '@shared/n8n'
import { connectGithub, listFiles, listRepos, readFile, readReadme, recentCommits, type GithubAccount } from './github'
import { fileText, findRepo, reposList, repoText, type GithubRepo } from '@shared/github'
import { connectThreads, postToThreads, renewThreads, THREADS_EXPIRED, type ThreadsAccount } from './threads'
import { connectWebsite, needsRenewal, publishBlogPost, renewWebsite, signOutWebsite, type WebsiteAccount } from './website'

/** Everything secret about connected accounts. Only ever on disk encrypted, and never sent to the window. */
interface Secrets {
  gmail?: GmailAccount
  linkedin?: LinkedInAccount
  facebook?: FacebookAccount
  instagram?: InstagramAccount
  threads?: ThreadsAccount
  website?: WebsiteAccount
  n8n?: N8nAccount
  github?: GithubAccount
}

const file = () => join(host().dataDir(), 'connections.bin')

let secrets: Secrets = {}

/** Reads saved connections into memory. Call once, after the app is ready. */
export async function initConnections(): Promise<void> {
  secrets = {}
  try {
    if (!existsSync(file())) return
    const { text } = await host().decrypt(readFileSync(file()))
    secrets = JSON.parse(text) as Secrets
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
  if (!(await host().canEncrypt())) {
    throw new Error("This computer can't encrypt saved sign-ins, so the connection wasn't saved.")
  }
  const tmp = file() + '.tmp'
  writeFileSync(tmp, await host().encrypt(JSON.stringify(secrets)))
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
    {
      id: 'threads',
      connected: !!secrets.threads,
      account: secrets.threads?.username ?? '',
      ...(secrets.threads ? { expiresAt: secrets.threads.expiresAt } : {})
    },
    { id: 'website', connected: !!secrets.website, account: secrets.website ? new URL(secrets.website.siteUrl).host : '' },
    { id: 'n8n', connected: !!secrets.n8n, account: secrets.n8n ? new URL(secrets.n8n.baseUrl).host : '' },
    { id: 'github', connected: !!secrets.github, account: secrets.github?.login ?? '' }
  ]
}

const openInBrowser = (url: string) => host().openInBrowser(url)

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
  } else if (id === 'threads') {
    secrets = { ...secrets, threads: await connectThreads(token ?? '') }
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

/** Checks the user's n8n address and API key work, and keeps them (encrypted). */
export async function connectN8nAccount(details: { url: string; apiKey: string }): Promise<void> {
  secrets = { ...secrets, n8n: await connectN8n(details) }
  await save()
}

/** A short while in which the list of workflows is reused, so one task asking twice doesn't ask n8n twice. */
const LIST_KEEP_MS = 60_000
let listed: { at: number; baseUrl: string; workflows: N8nWorkflow[] } | null = null

/** The user's n8n workflows, or null when n8n isn't connected. */
export async function n8nWorkflows(): Promise<N8nWorkflow[] | null> {
  const account = secrets.n8n
  if (!account) return null
  if (listed && listed.baseUrl === account.baseUrl && Date.now() - listed.at < LIST_KEEP_MS) return listed.workflows
  const workflows = await listWorkflows(account)
  listed = { at: Date.now(), baseUrl: account.baseUrl, workflows }
  return workflows
}

/**
 * What agents can ask of n8n, answered in words they read. Null when n8n isn't connected. Only ever reads:
 * the workflow list, and how many times one ran.
 */
export function n8nReader(): { list(): Promise<string>; read(ref: string): Promise<string> } | null {
  if (!secrets.n8n) return null
  return {
    list: async () => workflowsList((await n8nWorkflows()) ?? []),
    read: async (ref) => {
      const workflows = (await n8nWorkflows()) ?? []
      const want = ref.trim().toLowerCase()
      const found =
        workflows.find((w) => w.id === ref.trim()) ??
        workflows.find((w) => w.name.toLowerCase() === want) ??
        workflows.find((w) => w.name.toLowerCase().includes(want))
      if (!want || !found) throw new Error(`There's no n8n workflow called "${ref}". Call list_n8n_workflows to see them all.`)
      const account = secrets.n8n
      const runs = account ? await workflowRuns(account, found.id).catch(() => null) : null
      return workflowText(found, runs)
    }
  }
}

/** Checks the user's GitHub token works and is a fine-grained one, and keeps it (encrypted). */
export async function connectGithubAccount(token: string): Promise<void> {
  secrets = { ...secrets, github: await connectGithub(token) }
  repoList = null
  await save()
}

let repoList: { at: number; token: string; repos: GithubRepo[] } | null = null

/** The repos the user's GitHub token can see, or null when GitHub isn't connected. */
export async function githubRepos(): Promise<GithubRepo[] | null> {
  const account = secrets.github
  if (!account) return null
  if (repoList && repoList.token === account.token && Date.now() - repoList.at < LIST_KEEP_MS) return repoList.repos
  const repos = await listRepos(account)
  repoList = { at: Date.now(), token: account.token, repos }
  return repos
}

/** What agents can read from GitHub, answered in words they read. */
export interface GithubReader {
  list(): Promise<string>
  read(ref: string): Promise<string>
  file(ref: string, path: string): Promise<string>
}

/** What agents can ask of GitHub. Null when GitHub isn't connected. Only ever reads. */
export function githubReader(): GithubReader | null {
  if (!secrets.github) return null
  const repo = async (ref: string) => {
    const found = findRepo((await githubRepos()) ?? [], ref)
    if (!found) throw new Error(`There's no GitHub repo called "${ref}" that the user shared. Call list_github_repos to see them all.`)
    return found
  }
  const account = () => {
    if (!secrets.github) throw new Error("The user's GitHub isn't connected any more.")
    return secrets.github
  }
  return {
    list: async () => reposList((await githubRepos()) ?? []),
    read: async (ref) => {
      const found = await repo(ref)
      const [readme, files, commits] = await Promise.all([
        readReadme(account(), found).catch(() => null),
        listFiles(account(), found).catch(() => null),
        recentCommits(account(), found).catch(() => null)
      ])
      return repoText(found, readme, files, commits)
    },
    file: async (ref, path) => {
      const found = await repo(ref)
      return fileText(found, path.trim(), await readFile(account(), found, path))
    }
  }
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

/** Renews the Threads sign-in when that's due. Call it now and then, so it doesn't run out between posts. */
export async function keepThreadsSignedIn(): Promise<void> {
  const saved = secrets.threads
  const renewed = saved && (await renewThreads(saved))
  // Only keep it if the same sign-in is still there: the user may have disconnected meanwhile.
  if (!renewed || secrets.threads !== saved) return
  secrets = { ...secrets, threads: renewed }
  await save()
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
  if (id === 'threads') throw new Error('Connect Threads again from its card with a new access token.')
  if (id === 'n8n') throw new Error('Connect n8n again from its card with a new API key.')
  if (id === 'github') throw new Error('Connect GitHub again from its card with a new token.')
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

/** Where each platform's posts are handed over. */
const POSTING_TO: Partial<Record<ConnectionId, string>> = {
  linkedin: 'https://api.linkedin.com',
  facebook: 'https://graph.facebook.com',
  instagram: 'https://graph.facebook.com'
}

/**
 * Makes sure the platform can be reached before a timed post is handed over. A computer that has just woken
 * up often has no connection yet. This way it's certain that nothing went out and it's safe to try again.
 * Threads checks for itself.
 */
async function checkOnline(id: ConnectionId): Promise<void> {
  const address = id === 'website' ? secrets.website?.backendUrl : POSTING_TO[id]
  if (!address) return
  try {
    // Any answer will do, even a refusal.
    await fetch(address, { method: 'HEAD' })
  } catch {
    throw new NothingSentError(`Couldn't reach ${new URL(address).host}, so nothing was sent. Check your internet connection.`)
  }
}

/** True when an approved item can go straight out through a connected account. */
export function canDeliver(approval: Approval): boolean {
  return readyToDeliver(approval, deliveryRoute(approval, connectionStatuses()))
}

/**
 * Sends an item the user has approved. Only the orchestrator calls this: from the user's own click on
 * Approve, or at the time that was on a post when they approved it. Resolves with a line saying where it went from.
 */
export async function deliver(
  approval: Approval,
  taskTitle: string,
  notes = '',
  media?: MediaFile
): Promise<{ detail: string; link?: string; note?: string }> {
  const route = deliveryRoute(approval, connectionStatuses())
  // The user approved a timed post for one account. If another has been connected since, it isn't theirs to post to.
  if (approval.sendAs && route && route.account !== approval.sendAs) {
    throw new Error(
      `You approved this for ${accountName(route.id, approval.sendAs)}, but ${accountName(route.id, route.account)} is connected now, so it wasn't posted.`
    )
  }
  if (approval.sendAt !== undefined && route) await checkOnline(route.id)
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
  if (route?.id === 'threads' && secrets.threads) {
    const link = await postToThreads(secrets.threads, { text: approval.content, imageUrl: approval.imageUrl, ...approval.threads })
    return { detail: `Posted on Threads as @${route.account}`, ...(link ? { link } : {}) }
  }
  if (route?.id === 'website' && secrets.website) {
    const account = await freshWebsite()
    const result = await publishBlogPost(account, parseBlogDraft(approval.content, taskTitle), notes, { draftOnly: approval.draftOnly })
    if (result.state === 'published') return { detail: `Published on ${route.account}`, ...(result.link ? { link: result.link } : {}) }
    const why = result.issues?.length ? `Your site wouldn't publish it yet: ${result.issues.join('; ')}. ` : ''
    return { detail: `Saved as a draft on ${route.account}`, note: `${why}Open your site's admin to check it and publish it.` }
  }
  if (secrets.linkedin && deliveryTarget(approval) === 'linkedin') throw new Error(LINKEDIN_EXPIRED)
  if (secrets.threads && deliveryTarget(approval) === 'threads') throw new Error(THREADS_EXPIRED)
  throw new Error('The account this would go out through is no longer connected.')
}
