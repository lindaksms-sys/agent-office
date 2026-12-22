/** What Threads takes, and how it counts. */

export const THREADS_LIMITS = {
  text: 500,
  links: 5,
  tag: 50,
  pollOptions: 4,
  pollOption: 25
}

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
