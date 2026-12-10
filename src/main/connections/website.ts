import type { BlogDraft } from '@shared/blog'
import type { WebsiteDetails } from '@shared/types'
import { readJson, type Fetch } from './meta'

/**
 * Publishing blog posts to the user's own website, for sites whose blog lives in a Supabase database
 * (which is what a site built on Lovable with Lovable Cloud has). Agent Office signs in as the site's
 * own admin, exactly as the site's admin page does, so it can only do what that admin is allowed to do.
 *
 * What the site needs is written up in docs/connect-website.md: a `blog_posts` table and, to publish
 * rather than only save drafts, a `blog-publish-draft` function that runs the site's own checks.
 */

const TABLE = 'blog_posts'
const PUBLISH_FUNCTION = 'blog-publish-draft'
/** Renew the sign-in this long before it runs out, so it can't lapse halfway through publishing. */
const RENEW_EARLY_MS = 60_000

export interface WebsiteAccount {
  /** Where people read the site, e.g. https://www.example.com */
  siteUrl: string
  /** The site's Supabase address, e.g. https://abcd.supabase.co */
  backendUrl: string
  /** The key the site's own pages use. It isn't secret: it's in the site's public code. */
  publishableKey: string
  email: string
  accessToken: string
  refreshToken: string
  expiresAt: number
}

export const WEBSITE_SIGNED_OUT =
  'Your website sign-in has ended. This happens if you change your password or sign out everywhere. Disconnect the website in Settings, connect it again, then try again.'
const NOT_ADMIN = "This sign-in isn't an admin on your site, so it can't add blog posts. Sign in with the account you use for your site's admin page."
const NO_BLOG = "Your site's backend has no blog_posts table, so there's nowhere to put a post. The guide lists what the site needs."

/** A plain https address with nothing after the host. */
function origin(value: string, what: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error(`The ${what} needs to be a full web address starting with https://`)
  }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error(`The ${what} needs to be a web address starting with https://`)
  return url.origin
}

const hostOf = (url: string) => new URL(url).host

async function call(fetchImpl: Fetch, backendUrl: string, path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(`${backendUrl}${path}`, init)
  } catch {
    throw new Error(`Couldn't reach ${hostOf(backendUrl)}. Check your internet connection and the backend address.`)
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

/** What the backend said went wrong, in its own words. Never includes a sign-in. */
function said(body: Record<string, unknown>): string {
  return text(body.msg) || text(body.message) || text(body.error_description) || text(body.error) || ''
}

interface Session {
  accessToken: string
  refreshToken: string
  expiresAt: number
  email: string
}

function readSession(body: Record<string, unknown>, now: number): Session | null {
  const accessToken = text(body.access_token)
  const refreshToken = text(body.refresh_token)
  if (!accessToken || !refreshToken) return null
  const seconds = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600
  const user = (body.user && typeof body.user === 'object' ? body.user : {}) as Record<string, unknown>
  return { accessToken, refreshToken, expiresAt: now + seconds * 1000, email: text(user.email) }
}

function headers(account: Pick<WebsiteAccount, 'publishableKey'>, bearer: string): Record<string, string> {
  return { apikey: account.publishableKey, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }
}

/**
 * Signs in to the site's backend as its admin. The password is used for this one request and is
 * never kept: what's saved is the sign-in the backend hands back.
 */
export async function connectWebsite(details: WebsiteDetails, fetchImpl: Fetch = fetch, now: () => number = Date.now): Promise<WebsiteAccount> {
  const siteUrl = origin(String(details.siteUrl ?? ''), 'website address')
  const backendUrl = origin(String(details.backendUrl ?? ''), 'backend address')
  const publishableKey = String(details.publishableKey ?? '').trim()
  const email = String(details.email ?? '').trim()
  const password = String(details.password ?? '')
  if (!publishableKey || /\s/.test(publishableKey) || publishableKey.length > 2000) {
    throw new Error("That doesn't look like a publishable key. Copy the whole value, without the quote marks.")
  }
  if (!email || !password) throw new Error("Enter the email and password you use for your site's admin page.")

  const res = await call(fetchImpl, backendUrl, '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  })
  const body = await readJson(res)
  if (!res.ok) {
    const code = text(body.error_code)
    const message = said(body)
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
      throw new Error("Your site didn't accept that email and password. Use the ones for your site's admin page.")
    }
    if (code === 'email_not_confirmed') throw new Error('That account still needs its email address confirmed. Open the confirmation email from your site first.')
    if (res.status === 429) throw new Error('Too many sign-in tries. Wait a few minutes and try again.')
    if (res.status === 401 || /api key/i.test(message)) {
      throw new Error("The backend didn't accept that publishable key. Copy it again from your site's settings.")
    }
    if (res.status === 404) throw new Error("That backend address doesn't have a sign-in service. Check it against the guide.")
    throw new Error(`Your site's backend wouldn't sign you in${message ? `: ${message}` : ` (error ${res.status})`}`)
  }
  const session = readSession(body, now())
  if (!session) throw new Error("Your site's backend answered, but without a sign-in. If the account uses two-step sign-in, that isn't supported yet.")
  const account: WebsiteAccount = { siteUrl, backendUrl, publishableKey, ...session, email: session.email || email }

  // Make sure there's a blog to write to before saying it's connected.
  const check = await call(fetchImpl, backendUrl, `/rest/v1/${TABLE}?select=id&limit=1`, { headers: headers(account, account.accessToken) })
  if (!check.ok) {
    const problem = await readJson(check)
    if (check.status === 404 || /PGRST205|42P01/.test(text(problem.code))) throw new Error(NO_BLOG)
    throw new Error(`Signed in, but couldn't read your site's blog${said(problem) ? `: ${said(problem)}` : ` (error ${check.status})`}`)
  }
  return account
}

/** True when the saved sign-in is about to run out and should be renewed before it's used. */
export function needsRenewal(account: WebsiteAccount, now: number): boolean {
  return account.expiresAt - RENEW_EARLY_MS <= now
}

/**
 * Swaps the saved sign-in for a fresh one. The backend only accepts each saved sign-in once,
 * so the caller must save what this returns before using it.
 */
export async function renewWebsite(account: WebsiteAccount, fetchImpl: Fetch = fetch, now: () => number = Date.now): Promise<WebsiteAccount> {
  const res = await call(fetchImpl, account.backendUrl, '/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    headers: { apikey: account.publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: account.refreshToken })
  })
  const body = await readJson(res)
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error(WEBSITE_SIGNED_OUT)
  const session = res.ok ? readSession(body, now()) : null
  if (!session) throw new Error(`Your site's backend couldn't renew the sign-in (error ${res.status}). Try again in a minute.`)
  return { ...account, ...session, email: session.email || account.email }
}

/** Ends this app's sign-in on the site. Other places the user is signed in, like their browser, are left alone. */
export async function signOutWebsite(account: WebsiteAccount, fetchImpl: Fetch = fetch): Promise<void> {
  try {
    await fetchImpl(`${account.backendUrl}/auth/v1/logout?scope=local`, { method: 'POST', headers: headers(account, account.accessToken) })
  } catch {
    // Best effort: the saved sign-in is forgotten either way.
  }
}

export interface BlogResult {
  /** `published` means it's live. `draft` means it's waiting in the site's admin. */
  state: 'published' | 'draft'
  /** Where to read it, once it's live. */
  link?: string
  /** Why the site wouldn't publish it, in the site's own words. */
  issues?: string[]
}

function fields(draft: BlogDraft) {
  return { title: draft.title, seo_title: draft.seoTitle, description: draft.description, slug: draft.slug, body_md: draft.body }
}

function refusal(status: number, body: Record<string, unknown>): Error {
  const code = text(body.code)
  if (status === 401 && /jwt|token/i.test(said(body))) return new Error(WEBSITE_SIGNED_OUT)
  if (status === 401 || status === 403 || code === '42501') return new Error(NOT_ADMIN)
  if (status === 404 || code === 'PGRST205' || code === '42P01') return new Error(NO_BLOG)
  if (code === 'PGRST204') return new Error(`Your site's blog is set up differently from what Agent Office expects: ${said(body)}. The guide lists what the site needs.`)
  return new Error(`Your site wouldn't take the post${said(body) ? `: ${said(body)}` : ` (error ${status})`}`)
}

/** Every reason the site's publish step gave, whatever shape it used. */
function reasons(body: Record<string, unknown>): string[] {
  const issues = Array.isArray(body.issues) ? body.issues.filter((i): i is string => typeof i === 'string' && i.trim() !== '') : []
  if (issues.length > 0) return issues
  const error = text(body.error) || text(body.message)
  return error ? [error] : []
}

/**
 * Puts a post on the site. It always goes in as a draft first. Unless `draftOnly` is set, the site's own
 * publish step is then asked to make it live, and that step is free to say no: the post then stays a draft
 * in the site's admin and the reasons come back in `issues`. Nothing here skips the site's own checks.
 *
 * `account` must already be renewed. `notes` is what the user wrote about the work, for sites that check a
 * post against it.
 */
export async function publishBlogPost(
  account: WebsiteAccount,
  draft: BlogDraft,
  notes: string,
  opts: { draftOnly?: boolean } = {},
  fetchImpl: Fetch = fetch
): Promise<BlogResult> {
  if (!draft.body.trim()) throw new Error("There's no post to publish: it's only a title.")
  if (draft.body.length > 100_000) throw new Error('This post is too long for the site to take.')
  const auth = headers(account, account.accessToken)
  const link = `${account.siteUrl}/blog/${draft.slug}`

  let id = ''
  const added = await call(fetchImpl, account.backendUrl, `/rest/v1/${TABLE}`, {
    method: 'POST',
    headers: { ...auth, Prefer: 'return=representation' },
    body: JSON.stringify({ ...fields(draft), notes, status: 'draft' })
  })
  if (added.ok) {
    const rows = (await added.json().catch(() => [])) as unknown
    const row = (Array.isArray(rows) ? rows[0] : rows) as Record<string, unknown> | undefined
    id = text(row?.id)
    if (!id) throw new Error("Your site took the post but didn't say where it put it. Look for it in your site's admin.")
  } else {
    const problem = await readJson(added)
    if (added.status !== 409 && text(problem.code) !== '23505') throw refusal(added.status, problem)
    // That address is taken. If it's this same post from an earlier try, carry on from where that got to.
    const found = await call(fetchImpl, account.backendUrl, `/rest/v1/${TABLE}?slug=eq.${encodeURIComponent(draft.slug)}&select=id,status,body_md`, {
      headers: auth
    })
    const rows = found.ok ? ((await found.json().catch(() => [])) as Record<string, unknown>[]) : []
    const same = Array.isArray(rows) ? rows.find((r) => text(r.body_md).trim() === draft.body.trim()) : undefined
    if (same && same.status === 'published') return { state: 'published', link }
    if (!same || same.status !== 'draft' || !text(same.id)) {
      throw new Error(`Your site already has a post or draft at /blog/${draft.slug}. Ask the agent for a different title, or remove the old one in your site's admin.`)
    }
    id = text(same.id)
  }
  if (opts.draftOnly) return { state: 'draft' }

  const published = await call(fetchImpl, account.backendUrl, `/functions/v1/${PUBLISH_FUNCTION}`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ id, ...fields(draft) })
  })
  if (published.ok) return { state: 'published', link }
  const answer = await readJson(published)
  if (published.status === 422) return { state: 'draft', issues: reasons(answer) }
  if (published.status === 404) {
    return { state: 'draft', issues: ["This site has no publish step Agent Office can use, so press publish in your site's admin."] }
  }
  if (published.status === 401 || published.status === 403) throw new Error(`It's saved as a draft on your site, but publishing was refused. ${NOT_ADMIN}`)
  const why = reasons(answer).join('; ')
  throw new Error(`It's saved as a draft on your site, but publishing failed${why ? `: ${why}` : ` (error ${published.status})`}. Try again, or publish it from your site's admin.`)
}
