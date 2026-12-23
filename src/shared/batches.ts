import { parseBlogDraft } from './blog'
import { cleanDesign } from './design'
import { deliveryTarget, isPictureLink } from './delivery'
import { THREADS_LIMITS, threadsLength, threadsTextProblem } from './threads'
import type { Approval, ConnectionId, ThreadsExtras } from './types'

/**
 * Batches: several posts with set times, for one platform or a mix. An agent puts a whole batch up for
 * approval in one go, the user approves it once and each post then goes out by itself at its time.
 */

/** The most posts one batch may hold. */
export const BATCH_MAX = 100

/** The platforms a batch can post to, and what a post for each is called in Approvals. */
export const PLATFORMS = {
  linkedin: { name: 'LinkedIn', channel: 'LinkedIn post', destination: 'My LinkedIn profile' },
  facebook: { name: 'Facebook', channel: 'Facebook post', destination: 'My Facebook Page' },
  instagram: { name: 'Instagram', channel: 'Instagram post', destination: 'My Instagram account' },
  threads: { name: 'Threads', channel: 'Threads post', destination: 'My Threads profile' },
  website: { name: 'Website blog', channel: 'Blog post', destination: 'My website' }
} as const

export type Platform = keyof typeof PLATFORMS

export const platformOf = (a: Pick<Approval, 'channel' | 'destination'>): Platform | null => {
  const target = deliveryTarget(a)
  return target && target in PLATFORMS ? (target as Platform) : null
}

/** The connected account as a person would write it: "@name" where the platform does. */
export const accountName = (id: ConnectionId | null, account: string): string =>
  id === 'threads' || id === 'instagram' ? `@${account}` : account

/** The platforms' own limits on the words of a post. */
export const POST_LIMITS = { linkedin: 3000, facebook: 63206, instagram: 2200, hashtags: 30 }

/** Why this platform wouldn't take these words, for the user to read, or null when it would. */
export function postTextProblem(platform: Platform, raw: string): string | null {
  if (platform === 'threads') return threadsTextProblem(raw)
  const text = raw.trim()
  if (!text) return 'The post is empty.'
  if (platform === 'website') {
    return parseBlogDraft(text, '').body.trim() && /^#\s+\S/.test(text) ? null : 'A blog post needs its title on the first line, starting with "# ", then the post.'
  }
  const { name } = PLATFORMS[platform]
  if (text.length > POST_LIMITS[platform]) return `The post is ${text.length} characters. ${name} allows ${POST_LIMITS[platform]}.`
  const hashtags = platform === 'instagram' ? (text.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0) : 0
  if (hashtags > POST_LIMITS.hashtags) return `The post has ${hashtags} hashtags. Instagram allows ${POST_LIMITS.hashtags}.`
  return null
}

/** True for a post that can't go out until the user has given the link to its picture. */
export const lacksPicture = (a: Pick<Approval, 'channel' | 'destination' | 'imageUrl'>): boolean =>
  platformOf(a) === 'instagram' && !isPictureLink(a.imageUrl)

/**
 * How late a post may still go out by itself. A computer that was asleep for a few minutes shouldn't lose
 * a post, but one written for the morning shouldn't turn up at midnight or the next day.
 */
export const LATE_MS = 60 * 60_000
export const isLate = (sendAt: number, now: number): boolean => now - sendAt > LATE_MS

/**
 * Thrown when a post couldn't be sent but it's certain that nothing went out, for example because there was
 * no internet connection. A post with a set time is then tried again while it isn't too late.
 */
export class NothingSentError extends Error {}

const two = (n: number) => String(n).padStart(2, '0')

/** A moment as "2026-12-23 09:00" on this computer's clock, which is also how agents write one. */
export function clockTime(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

/** Reads "2026-12-23 09:00" as a time on this computer's clock. Null when it isn't a real date and time. */
export function readClockTime(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(text.trim())
  if (!m) return null
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime()
  // 31 February, 25:00 and the hour that's skipped when the clocks go forward all come back as something else.
  return clockTime(at) === `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` ? at : null
}

/** "Wed 23 Dec, 09:00", with the year when it isn't this one. */
export function describeTime(at: number, now = Date.now()): string {
  const d = new Date(at)
  const year = d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' as const }
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...year })
  return `${day}, ${two(d.getHours())}:${two(d.getMinutes())}`
}

/** One post of a batch, checked and ready to put up for approval. */
export interface BatchPost {
  channel: string
  destination: string
  content: string
  sendAt: number
  imageUrl?: string
  design?: string
  threads?: ThreadsExtras
}

/** A batch as an agent hands it over. */
export interface BatchRequest {
  name: string
  reason: string
  posts: BatchPost[]
}

const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function cleanPost(raw: Record<string, unknown>, now: number, designs: boolean): BatchPost | string {
  const asked = words(raw.platform).toLowerCase()
  const platform = (asked === 'blog' ? 'website' : asked) as Platform
  if (!Object.hasOwn(PLATFORMS, platform)) return `"${words(raw.platform)}" isn't a platform a batch can post to.`
  const { name, channel, destination } = PLATFORMS[platform]

  const content = words(raw.text)
  const wrong = postTextProblem(platform, content)
  if (wrong) return wrong

  const sendAt = readClockTime(words(raw.time))
  if (sendAt === null) return `"${words(raw.time)}" isn't a date and time. Write it as YYYY-MM-DD HH:MM.`
  if (sendAt <= now) return `Its time, ${clockTime(sendAt)}, has already passed.`

  const tag = words(raw.topic_tag).replace(/^#/, '').trim()
  const poll = (Array.isArray(raw.poll_options) ? raw.poll_options : []).map(words).filter(Boolean)
  if (platform !== 'threads' && (tag || poll.length > 0)) return `Only Threads posts can have a topic tag or a poll, and this one is for ${name}.`
  if (tag && ([...tag].length > THREADS_LIMITS.tag || /[.&\n]/.test(tag))) {
    return `The topic tag "${tag}" won't work. It can be up to ${THREADS_LIMITS.tag} characters, with no full stops or ampersands.`
  }
  if (poll.length === 1 || poll.length > THREADS_LIMITS.pollOptions) return `A poll needs 2 to ${THREADS_LIMITS.pollOptions} options.`
  const long = poll.find((option) => threadsLength(option) > THREADS_LIMITS.pollOption)
  if (long) return `The poll option "${long}" is too long. Threads allows ${THREADS_LIMITS.pollOption} characters.`

  const imageUrl = words(raw.image_url)
  if (imageUrl) {
    if (platform !== 'threads' && platform !== 'instagram') {
      return `A picture link only works on Instagram and Threads. For ${name}, leave it empty and tell the user which picture to attach in Approvals.`
    }
    if (poll.length > 0) return "Threads can't put a picture and a poll on the same post."
    if (!isPictureLink(imageUrl) || /\s/.test(imageUrl)) {
      return "The picture has to be a web address starting with https:// that anyone can open. A file on the user's computer can't be used."
    }
  }

  let design = ''
  const picture = designs ? words(raw.picture) : ''
  if (picture) {
    if (platform === 'threads' || platform === 'website') return `A picture you design can't go on a ${name} post. Pass an empty picture.`
    const checked = cleanDesign(picture)
    if (typeof checked === 'string') return `The picture can't be used: ${checked}`
    design = checked.svg
  }

  const threads: ThreadsExtras = { ...(tag ? { topicTag: tag } : {}), ...(poll.length > 0 ? { poll } : {}) }
  return {
    channel,
    destination,
    content,
    sendAt,
    ...(imageUrl ? { imageUrl } : {}),
    ...(design ? { design } : {}),
    ...(tag || poll.length > 0 ? { threads } : {})
  }
}

/**
 * Checks a whole batch. Gives back the tidy version with the posts in time order, or what's wrong with it.
 * It's all or nothing, so the user never approves a batch with posts quietly missing. `designs` is for
 * agents that draw pictures.
 */
export function cleanBatch(input: Record<string, unknown>, now: number, designs = false): BatchRequest | string {
  const raw = Array.isArray(input.posts) ? input.posts : []
  if (raw.length === 0) return 'The batch has no posts in it.'
  if (raw.length > BATCH_MAX) return `That's ${raw.length} posts. A batch can hold up to ${BATCH_MAX}, so split it.`
  const posts: BatchPost[] = []
  const problems: string[] = []
  raw.forEach((one, i) => {
    const post = cleanPost(one && typeof one === 'object' ? (one as Record<string, unknown>) : {}, now, designs)
    if (typeof post === 'string') problems.push(`Post ${i + 1}: ${post}`)
    else posts.push(post)
  })
  if (problems.length > 0) return problems.join('\n')
  return {
    name: words(input.name).replace(/\s+/g, ' ').slice(0, 80) || 'Posts',
    reason: words(input.reason),
    posts: posts.sort((a, b) => a.sendAt - b.sendAt)
  }
}

/** True for a post the user has approved that's waiting for its time to come round. */
export function isScheduled(a: Pick<Approval, 'status' | 'sendAt' | 'delivery'>): boolean {
  return a.status === 'approved' && a.sendAt !== undefined && !a.delivery
}

/** How an agent that can put up a batch is told the time, so that "tomorrow at nine" means the right day. */
export function clockNote(now: number): string {
  const day = new Date(now).toLocaleDateString('en-GB', { weekday: 'long' })
  return `On the user's clock it's ${day} ${clockTime(now)} as you start.`
}

/** How an agent is told about batches. */
export const BATCH_BRIEF = `The user can have a whole run of posts approved at once, each with its own date and time, for one platform or a mix of
LinkedIn, Facebook, Instagram, Threads and their website's blog. When they give you a list or a schedule of posts, or ask for
several to go out at set times, call request_batch once with all of them. Don't use request_approval for those. When the
posts are already written, for example in a spreadsheet they shared, copy every one word for word, with its own platform, date,
time, topic tag, poll and picture link. Don't reword, fix, merge or skip any. If you couldn't read the whole list, or
something you need is missing (such as the times), ask instead of guessing. A blog post's text is Markdown with the title on
the first line as a # heading, then a line starting "Description:" with one sentence for search results, then the post.`
