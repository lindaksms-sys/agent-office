import { describe, expect, it } from 'vitest'
import { cleanEdit, EDIT_LIMIT, editsNote, learnMessage, parseLesson } from '../src/shared/edits'
import { taskAsOneMessage, taskConversation } from '../src/shared/tasks'
import { learnFromEdit, type LearnClient } from '../src/main/learn'
import type { Task } from '../src/shared/types'

const piece = { channel: 'LinkedIn post', destination: 'My LinkedIn profile', original: 'Agent words #a #b', content: 'My words' }

describe('cleanEdit', () => {
  it('keeps the user\'s line breaks and trims only the ends', () => {
    expect(cleanEdit('\n\nSubject: Hi\r\n\r\nBody  \n\n')).toBe('Subject: Hi\n\nBody')
  })
  it('refuses empty, non-text and oversized edits', () => {
    expect(cleanEdit('  \n')).toHaveProperty('problem')
    expect(cleanEdit(undefined)).toHaveProperty('problem')
    expect(cleanEdit('x'.repeat(EDIT_LIMIT + 1))).toHaveProperty('problem')
  })
})

describe('what the agent is told', () => {
  const task: Task = {
    id: 't',
    title: 'Post',
    brief: 'Write a post',
    assignee: 'social',
    workedBy: 'social',
    tags: [],
    status: 'backlog',
    output: 'Here it is',
    followUps: [{ ask: 'Another one please', reply: '', askedAt: 1 }],
    createdAt: 0,
    updatedAt: 0
  }

  it('says nothing when nothing was changed', () => {
    expect(editsNote([])).toBe('')
    expect(taskConversation(task).at(-1)?.content).toBe('Follow-up from the user:\n\nAnother one please')
  })

  it('puts both versions in front of the follow-up being answered', () => {
    const last = taskConversation(task, [piece]).at(-1)?.content ?? ''
    expect(last).toContain('<your_version>\nAgent words #a #b\n</your_version>')
    expect(last).toContain('<user_version>\nMy words\n</user_version>')
    expect(last.endsWith('Follow-up from the user:\n\nAnother one please')).toBe(true)
    expect(taskAsOneMessage(task, [piece])).toContain('<user_version>\nMy words')
  })
})

describe('learning from edits', () => {
  it('reads the one-line answer', () => {
    expect(parseLesson('NONE')).toBeNull()
    expect(parseLesson('EVERYONE: Leave out hashtags.')).toEqual({ note: 'Leave out hashtags.', about: 'everyone' })
    expect(parseLesson('me: "Sign emails off with Linda."\nextra')).toEqual({ note: 'Sign emails off with Linda.', about: 'me' })
    expect(parseLesson('Sure! Here is a note')).toBeNull()
  })

  it('asks a small model with both drafts and gives up quietly on errors', async () => {
    const asked: unknown[] = []
    const client: LearnClient = {
      messages: {
        create: async (body) => {
          asked.push(body)
          return { content: [{ type: 'text', text: 'EVERYONE: Leave out hashtags.' }] }
        }
      }
    }
    const lesson = await learnFromEdit('key', 'LinkedIn post', 'A #b', 'A', () => client)
    expect(lesson).toEqual({ note: 'Leave out hashtags.', about: 'everyone' })
    expect(asked[0]).toMatchObject({ model: 'claude-haiku-5-5', messages: [{ role: 'user', content: learnMessage('LinkedIn post', 'A #b', 'A') }] })
    const broken: LearnClient = { messages: { create: async () => Promise.reject(new Error('offline')) } }
    expect(await learnFromEdit('key', 'Email', 'a', 'b', () => broken)).toBeNull()
  })
})
