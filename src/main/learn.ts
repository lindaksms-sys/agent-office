import Anthropic from '@anthropic-ai/sdk'
import { LEARN_PROMPT, learnMessage, parseLesson, type EditLesson } from '@shared/edits'

/** A small, quick model is plenty for comparing two drafts. */
export const LEARN_MODEL = 'claude-haiku-5-5'

/** The part of the Anthropic client this needs, so tests can stand in for it. */
export interface LearnClient {
  messages: {
    create(body: {
      model: string
      max_tokens: number
      system: string
      messages: { role: 'user'; content: string }[]
    }): Promise<{ content: { type: string; text?: string }[] }>
  }
}

/**
 * Asks Claude whether the user's changes to an agent's draft show a preference worth remembering.
 * Any failure means nothing is learnt: this is never worth an error in front of the user.
 */
export async function learnFromEdit(
  apiKey: string,
  channel: string,
  original: string,
  edited: string,
  makeClient: (apiKey: string) => LearnClient = (key) => new Anthropic({ apiKey: key }) as unknown as LearnClient
): Promise<EditLesson | null> {
  try {
    const reply = await makeClient(apiKey).messages.create({
      model: LEARN_MODEL,
      max_tokens: 200,
      system: LEARN_PROMPT,
      messages: [{ role: 'user', content: learnMessage(channel, original, edited) }]
    })
    const text = reply.content.map((block) => (block.type === 'text' ? (block.text ?? '') : '')).join('')
    return parseLesson(text)
  } catch {
    return null
  }
}

/** Demo mode never calls Claude, so it shows what a suggestion looks like. */
export async function demoLearnFromEdit(): Promise<EditLesson | null> {
  return { note: 'This is a demo note: keep drafts short and in a warm, plain voice.', about: 'everyone' }
}
