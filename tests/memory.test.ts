import { describe, expect, it } from 'vitest'
import { cleanNote, memoryNote, NOTE_LIMIT, notesFor, sameNote } from '../src/shared/memory'
import type { TeamNote } from '../src/shared/types'

const note = (over: Partial<TeamNote>): TeamNote => ({
  id: over.text ?? 'n',
  text: 'A note',
  about: 'everyone',
  from: 'user',
  status: 'kept',
  createdAt: 1,
  ...over
})

describe('a note for the team to remember', () => {
  it('is tidied into one line', () => {
    expect(cleanNote('  My brand colours are\n dark green   and cream. ')).toBe('My brand colours are dark green and cream.')
  })

  it('is turned away when it is empty, not a sentence or too long', () => {
    expect(cleanNote('   ')).toEqual({ problem: 'The note is empty.' })
    expect(cleanNote(undefined)).toHaveProperty('problem')
    expect(cleanNote({ text: 'hello' })).toHaveProperty('problem')
    expect(cleanNote('x'.repeat(NOTE_LIMIT + 1))).toHaveProperty('problem')
    expect(cleanNote('x'.repeat(NOTE_LIMIT))).toBe('x'.repeat(NOTE_LIMIT))
  })

  it.each([
    'The admin password is hunter2',
    'API key: abc123',
    'Use sk-ant-api03-abcdefghijklmnopqrstuvwxyz for the site',
    'My card is 4111 1111 1111 1111'
  ])('is turned away when it holds a secret: %s', (text) => {
    expect(cleanNote(text)).toEqual({ problem: expect.stringMatching(/password, key or card number/) })
  })

  it('may mention ordinary numbers and the word password without holding one', () => {
    expect(cleanNote('Call clients on +971 50 123 4567 before 5 pm.')).toBe('Call clients on +971 50 123 4567 before 5 pm.')
    expect(cleanNote('Never ask a client for their password.')).toBe('Never ask a client for their password.')
    expect(cleanNote('We have served 12,500 customers since 2019.')).toBe('We have served 12,500 customers since 2019.')
  })

  it('counts as the same note when only case, spacing or punctuation differ, for the same audience', () => {
    expect(sameNote({ text: 'Never use hashtags.', about: 'everyone' }, { text: 'never  use hashtags', about: 'everyone' })).toBe(true)
    expect(sameNote({ text: 'Never use hashtags.', about: 'everyone' }, { text: 'Never use hashtags.', about: 'social' })).toBe(false)
    expect(sameNote({ text: 'Never use hashtags.', about: 'everyone' }, { text: 'Always use hashtags.', about: 'everyone' })).toBe(false)
  })
})

describe('what an agent is given', () => {
  const notes = [
    note({ text: 'Second for everyone.', createdAt: 5 }),
    note({ text: 'First for everyone.', createdAt: 2 }),
    note({ text: 'Only for Sol.', about: 'social', createdAt: 3 }),
    note({ text: 'Only for Ola.', about: 'outreach', createdAt: 4 }),
    note({ text: 'Not OK’d yet.', status: 'suggested', from: 'social', createdAt: 6 })
  ]

  it("is the team's notes and its own, oldest first, and never one still waiting for an OK", () => {
    expect(notesFor('social', notes).map((n) => n.text)).toEqual(['First for everyone.', 'Only for Sol.', 'Second for everyone.'])
    expect(notesFor('research', notes).map((n) => n.text)).toEqual(['First for everyone.', 'Second for everyone.'])
  })

  it('reads as a list inside team_notes, with its own notes marked', () => {
    const told = memoryNote('social', notes)
    expect(told).toContain('<team_notes>\n- First for everyone.\n- (for you) Only for Sol.\n- Second for everyone.\n</team_notes>')
    expect(told).toMatch(/nothing is sent, posted or published without the user approving it/)
    expect(told).not.toContain('Only for Ola')
    expect(told).not.toContain('Not OK')
  })

  it('is nothing at all when there are no notes for it', () => {
    expect(memoryNote('social', [])).toBe('')
    expect(memoryNote('research', [note({ about: 'social' })])).toBe('')
  })
})
