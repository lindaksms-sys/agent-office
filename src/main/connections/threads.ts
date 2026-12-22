import { NothingSentError } from '@shared/batches'
import { threadsTextProblem } from '@shared/threads'
import type { ThreadsExtras } from '@shared/types'
import { readJson, type Fetch } from './meta'

/** Threads is Meta's too, but it has its own address, its own sign-ins and its own kind of answers. */
const HOST = 'https://graph.threads.com'
const API = `${HOST}/v1.0`

const DAY = 24 * 60 * 60 * 1000
/** How long a Threads sign-in lasts from the last time it was renewed. */
const LASTS_MS = 60 * DAY
/** Renewed this often, so that it never gets near running out while the app is in use. */
const RENEW_AFTER_MS = 7 * DAY

/** What's kept (encrypted) for a connected Threads profile. */
export interface ThreadsAccount {
  accessToken: string
  /** When the sign-in runs out unless it's renewed first. */
  expiresAt: number
  /** When it was last renewed, or connected. */
  renewedAt: number
  userId: string
  username: string
}

export const THREADS_EXPIRED =
  'Your Threads sign-in has run out or been cancelled. Make a new access token and connect Threads again in Settings, then try again.'

/** An answer from Threads saying no. Anything else that goes wrong (the network, say) isn't one of these. */
class ThreadsRefusal extends Error {}

/** Threads itself was in trouble. It may or may not have done what was asked. */
class ThreadsDown extends Error {}

/** Turns one of Threads' error answers into something a person can act on. Never includes a sign-in. */
function threadsError(status: number, body: Record<string, unknown>): Error {
  const error = (body.error && typeof body.error === 'object' ? body.error : {}) as Record<string, unknown>
  const code = typeof error.code === 'number' ? error.code : 0
  const message = typeof error.message === 'string' ? error.message : ''
  const forUser = typeof error.error_user_msg === 'string' ? error.error_user_msg : ''
  if (status >= 500) return new ThreadsDown(`Threads is having trouble (${status}).`)
  if (code === 190 || status === 401) return new ThreadsRefusal(THREADS_EXPIRED)
  if ([4, 17, 32, 613].includes(code) || status === 429) return new ThreadsRefusal("You've reached Threads' limit for posts from apps for now. Try again in an hour.")
  if (forUser) return new ThreadsRefusal(`Threads said no: ${forUser}`)
  if (code === 10 || code === 200 || /permission/i.test(message)) {
    return new ThreadsRefusal("Threads says this app isn't allowed to do that. Check your Meta app has threads_basic and threads_content_publish, then make a new access token and connect again.")
  }
  return new ThreadsRefusal(`Threads said no (${status})${message ? `: ${message}` : ''}`)
}

async function get(fetchImpl: Fetch, address: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetchImpl(`${address}?${new URLSearchParams(params).toString()}`)
  const body = await readJson(res)
  if (!res.ok || body.error) throw threadsError(res.status, body)
  return body
}

async function post(fetchImpl: Fetch, address: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetchImpl(address, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString()
  })
  const body = await readJson(res)
  if (!res.ok || body.error) throw threadsError(res.status, body)
  return body
}

/** Swaps the sign-in for a fresh one that lasts another 60 days. Threads refuses in a token's first 24 hours. */
async function renew(token: string, fetchImpl: Fetch, now: number): Promise<Pick<ThreadsAccount, 'accessToken' | 'expiresAt' | 'renewedAt'>> {
  const body = await get(fetchImpl, `${HOST}/refresh_access_token`, { grant_type: 'th_refresh_token', access_token: token })
  const accessToken = typeof body.access_token === 'string' ? body.access_token : ''
  if (!accessToken) throw new Error("Threads didn't return a sign-in.")
  const lasts = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in * 1000 : LASTS_MS
  return { accessToken, expiresAt: now + lasts, renewedAt: now }
}

/**
 * Connects with an access token the user made on their own Meta app's page. Threads only sends browser
 * sign-ins back to a registered address on the web, which a desktop app doesn't have, so this is the way in.
 */
export async function connectThreads(pasted: string, fetchImpl: Fetch = fetch, now: () => number = Date.now): Promise<ThreadsAccount> {
  const token = pasted.trim()
  if (!token || /\s/.test(token)) throw new Error('Paste the whole access token from your Meta app, with no spaces.')
  let who: Record<string, unknown>
  try {
    who = await get(fetchImpl, `${API}/me`, { fields: 'id,username', access_token: token })
  } catch (err) {
    if (err instanceof ThreadsRefusal && err.message === THREADS_EXPIRED) {
      throw new Error("Threads didn't accept that access token. Make a new one with the User Token Generator and paste all of it.")
    }
    throw err
  }
  const userId = typeof who.id === 'string' ? who.id : ''
  if (!userId) throw new Error("Threads didn't say whose access token that is. Make a new one and try again.")
  const username = typeof who.username === 'string' && who.username ? who.username : 'your profile'
  // A token made a while ago has less than 60 days left. Renewing says exactly how long there is, and a
  // brand new one can't be renewed yet but has all of its 60 days.
  const fresh = await renew(token, fetchImpl, now()).catch(() => ({ accessToken: token, expiresAt: now() + LASTS_MS, renewedAt: now() }))
  return { ...fresh, userId, username }
}

/** The account with its sign-in renewed if that's due, or null when it isn't due or couldn't be done this time. */
export async function renewThreads(account: ThreadsAccount, fetchImpl: Fetch = fetch, now: number = Date.now()): Promise<ThreadsAccount | null> {
  if (now - account.renewedAt < RENEW_AFTER_MS || account.expiresAt <= now) return null
  try {
    return { ...account, ...(await renew(account.accessToken, fetchImpl, now)) }
  } catch {
    // The sign-in still works until it runs out, and there will be another go before then.
    return null
  }
}

export interface ThreadsPost extends ThreadsExtras {
  text: string
  imageUrl?: string
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The waits between looks at whether a post is ready. Words are ready at once, a picture can take a minute. */
const WAITS = [2000, 3000, 5000, 10_000, 20_000, 30_000, 60_000, 60_000]

/** True for an address on Threads itself, the only kind of link shown to the user as "the post". */
const isThreadsLink = (link: unknown): link is string => typeof link === 'string' && /^https:\/\/(www\.)?threads\.(com|net)\//.test(link)

/**
 * Publishes one post on the connected profile. Resolves with a link to it.
 *
 * Posting takes two calls: hand over the post, then publish what Threads made of it. Until the second one
 * nothing can have gone out, so trouble reaching Threads before then is a NothingSentError.
 */
export async function postToThreads(
  account: ThreadsAccount,
  item: ThreadsPost,
  fetchImpl: Fetch = fetch,
  wait: (ms: number) => Promise<void> = sleep
): Promise<string> {
  const text = item.text.trim()
  const problem = threadsTextProblem(text)
  if (problem) throw new Error(problem)
  const signedIn = { access_token: account.accessToken }
  const me = `${API}/${encodeURIComponent(account.userId)}`

  let containerId = ''
  try {
    const container = await post(fetchImpl, `${me}/threads`, {
      media_type: item.imageUrl ? 'IMAGE' : 'TEXT',
      text,
      ...(item.imageUrl ? { image_url: item.imageUrl } : {}),
      ...(item.topicTag ? { topic_tag: item.topicTag } : {}),
      ...(item.poll?.length
        ? { poll_attachment: JSON.stringify(Object.fromEntries(item.poll.map((option, i) => [`option_${'abcd'[i]}`, option]))) }
        : {}),
      ...signedIn
    })
    containerId = typeof container.id === 'string' ? container.id : ''
    if (!containerId) throw new ThreadsRefusal("Threads didn't accept the post. Try again in a minute.")

    for (let tries = 0; ; tries++) {
      const state = await get(fetchImpl, `${API}/${encodeURIComponent(containerId)}`, { fields: 'status,error_message', ...signedIn })
      if (state.status === 'FINISHED') break
      if (state.status === 'ERROR' || state.status === 'EXPIRED') {
        throw new ThreadsRefusal(
          item.imageUrl
            ? "Threads couldn't use the picture. It has to be a JPEG or PNG under 8 MB, at an address anyone can open."
            : "Threads couldn't prepare the post. Try again in a minute."
        )
      }
      if (tries === WAITS.length) throw new NothingSentError('Threads is taking too long to prepare the post. Nothing was posted.')
      await wait(WAITS[tries])
    }
  } catch (err) {
    if (err instanceof ThreadsRefusal || err instanceof NothingSentError) throw err
    throw new NothingSentError("Couldn't reach Threads, so nothing was posted. Check your internet connection.")
  }

  let published: Record<string, unknown>
  try {
    published = await post(fetchImpl, `${me}/threads_publish`, { creation_id: containerId, ...signedIn })
  } catch (err) {
    // An answer from Threads means it didn't post. No answer at all means it may have.
    if (err instanceof ThreadsRefusal) throw err
    throw new Error('Lost contact with Threads while posting. Check your profile before you try again, in case it did go out.')
  }
  const mediaId = typeof published.id === 'string' ? published.id : ''
  if (!mediaId) return ''
  try {
    const media = await get(fetchImpl, `${API}/${encodeURIComponent(mediaId)}`, { fields: 'permalink', ...signedIn })
    return isThreadsLink(media.permalink) ? media.permalink : ''
  } catch {
    // It's posted. Not being able to fetch the link to it isn't a failure.
    return ''
  }
}
