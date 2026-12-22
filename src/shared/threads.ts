import type { Approval, ThreadsExtras } from './types'

/**
 * What Threads takes, and how a batch of posts with set times is checked. An agent puts a whole batch up
 * for approval in one go, the user approves it once and each post then goes out by itself at its time.
 */

/** Threads' own limits, plus the most posts one batch may hold. */
export const THREADS_LIMITS = {
  text: 500,
  links: 5,
  tag: 50,
  pollOptions: 4,
  pollOption: 25,
  batch: 100
}

/**
 * How late a post may still go out by itself. A computer that was asleep for a few minutes shouldn't lose
 * a post, but one written for the morning shouldn't turn up at midnight or the next day.
 */
export const LATE_MS = 60 * 60_000

/**
 * Thrown when a post couldn't be sent but it's certain that nothing went out, for example because there was
 * no internet connection. A post with a set time is then tried again while it isn't too late.
 */
export class NothingSentError extends Error {}

const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u200d\ufe0f]/u

/** The length of a post the way Threads counts it: an emoji counts as its size in bytes, anything else as one. */
export function threadsLength(text: string): number {
  let length = 0
  for (const char of text) length += EMOJI.test(char) ? new TextEncoder().encode(char).length : 1
  return length
}

/** Why Threads wouldn't take this text, in words for the user, or null when it would. */
export function threadsTextProblem(raw: string): string | null {
  const text = raw.trim()
  if (!text) return 'The post is empty.'
  const length = threadsLength(text)
  if (length > THREADS_LIMITS.text) return `The post is ${length} characters. Threads allows ${THREADS_LIMITS.text}, and an emoji counts as several.`
  const links = new Set(text.match(/https?:\/\/[^\s<>"]+/gi) ?? [])
  if (links.size > THREADS_LIMITS.links) return `The post has ${links.size} links. Threads allows ${THREADS_LIMITS.links}.`
  return null
}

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
  content: string
  sendAt: number
  imageUrl?: string
  threads?: ThreadsExtras
}

/** A batch as an agent hands it over. */
export interface BatchRequest {
  name: string
  reason: string
  posts: BatchPost[]
}

const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function cleanPost(raw: Record<string, unknown>, now: number): BatchPost | string {
  const content = words(raw.text)
  const wrong = threadsTextProblem(content)
  if (wrong) return wrong

  const sendAt = readClockTime(words(raw.time))
  if (sendAt === null) return `"${words(raw.time)}" isn't a date and time. Write it as YYYY-MM-DD HH:MM.`
  if (sendAt <= now) return `Its time, ${clockTime(sendAt)}, has already passed.`

  const tag = words(raw.topic_tag).replace(/^#/, '').trim()
  if (tag && ([...tag].length > THREADS_LIMITS.tag || /[.&\n]/.test(tag))) {
    return `The topic tag "${tag}" won't work. It can be up to ${THREADS_LIMITS.tag} characters, with no full stops or ampersands.`
  }

  const poll = (Array.isArray(raw.poll_options) ? raw.poll_options : []).map(words).filter(Boolean)
  if (poll.length === 1 || poll.length > THREADS_LIMITS.pollOptions) return `A poll needs 2 to ${THREADS_LIMITS.pollOptions} options.`
  const long = poll.find((option) => threadsLength(option) > THREADS_LIMITS.pollOption)
  if (long) return `The poll option "${long}" is too long. Threads allows ${THREADS_LIMITS.pollOption} characters.`

  const imageUrl = words(raw.image_url)
  if (imageUrl) {
    if (poll.length > 0) return "Threads can't put a picture and a poll on the same post."
    if (!/^https:\/\/[^\s]+$/i.test(imageUrl) || !URL.canParse(imageUrl) || imageUrl.length > 2000) {
      return "The picture has to be a web address starting with https:// that anyone can open. A file on the user's computer can't be used."
    }
  }

  const threads: ThreadsExtras = { ...(tag ? { topicTag: tag } : {}), ...(poll.length > 0 ? { poll } : {}) }
  return {
    content,
    sendAt,
    ...(imageUrl ? { imageUrl } : {}),
    ...(tag || poll.length > 0 ? { threads } : {})
  }
}

/**
 * Checks a whole batch. Gives back the tidy version with the posts in time order, or what's wrong with it.
 * It's all or nothing, so the user never approves a batch with posts quietly missing.
 */
export function cleanBatch(input: Record<string, unknown>, now: number): BatchRequest | string {
  const raw = Array.isArray(input.posts) ? input.posts : []
  if (raw.length === 0) return 'The batch has no posts in it.'
  if (raw.length > THREADS_LIMITS.batch) return `That's ${raw.length} posts. A batch can hold up to ${THREADS_LIMITS.batch}, so split it.`
  const posts: BatchPost[] = []
  const problems: string[] = []
  raw.forEach((one, i) => {
    const post = cleanPost(one && typeof one === 'object' ? (one as Record<string, unknown>) : {}, now)
    if (typeof post === 'string') problems.push(`Post ${i + 1}: ${post}`)
    else posts.push(post)
  })
  if (problems.length > 0) return problems.join('\n')
  return {
    name: words(input.name).replace(/\s+/g, ' ').slice(0, 80) || 'Threads posts',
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
export const BATCH_BRIEF = `The user can have a whole run of Threads posts approved at once, each with its own date and time. When they give you a
list or a schedule of Threads posts, or ask for several to go out at set times, call request_threads_batch once with all
of them. Don't use request_approval for those. When the posts are already written, for example in a spreadsheet they
shared, copy every one word for word, with its own date, time, topic tag, poll and picture link. Don't reword, fix, merge or
skip any. If you couldn't read the whole list, or something you need is missing (such as the times), ask instead of guessing.`
