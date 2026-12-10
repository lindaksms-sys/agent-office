import { describe, expect, it } from 'vitest'
import { BLOG_LIMITS, blogNotes, clip, parseBlogDraft, slugify } from '../src/shared/blog'

describe('parseBlogDraft', () => {
  it('takes the title from the first heading and the description from its own line', () => {
    const draft = parseBlogDraft(
      '# How a booking bot cut our no-shows\nDescription: What I changed in a clinic booking bot and why.\n\nLast month I rebuilt it.\n\n## What changed\n\nReminders.',
      'Task title'
    )
    expect(draft).toEqual({
      title: 'How a booking bot cut our no-shows',
      seoTitle: 'How a booking bot cut our no-shows',
      description: 'What I changed in a clinic booking bot and why.',
      slug: 'how-a-booking-bot-cut-our-no-shows',
      body: 'Last month I rebuilt it.\n\n## What changed\n\nReminders.'
    })
  })

  it("works out what's missing from the post itself", () => {
    const draft = parseBlogDraft('# Hello\n\n## Start\n\nThis is the **first** paragraph with a [link](https://example.com).\n\nMore.', '')
    expect(draft.description).toBe('This is the first paragraph with a link.')
    expect(draft.body.startsWith('## Start')).toBe(true)
  })

  it('falls back to the task title when the post has no heading, and keeps the whole text as the post', () => {
    const draft = parseBlogDraft('Just some words.\n\nAnd more.', 'Weekly write-up')
    expect(draft.title).toBe('Weekly write-up')
    expect(draft.slug).toBe('weekly-write-up')
    expect(draft.body).toBe('Just some words.\n\nAnd more.')
  })

  it('reads SEO title and slug lines in any order, before or after the heading', () => {
    const draft = parseBlogDraft('Slug: My Custom Address!\nSEO title: Booking bots for clinics\n# A long story about bots\n\nBody', '')
    expect(draft.slug).toBe('my-custom-address')
    expect(draft.seoTitle).toBe('Booking bots for clinics')
    expect(draft.title).toBe('A long story about bots')
    expect(draft.body).toBe('Body')
  })

  it('only treats lines at the very top as settings, not ones inside the post', () => {
    const draft = parseBlogDraft('# Title\n\nIntro paragraph.\n\nDescription: this is part of the post\n\n# Another big heading', '')
    expect(draft.body).toBe('Intro paragraph.\n\nDescription: this is part of the post\n\n# Another big heading')
    expect(draft.description).toBe('Intro paragraph.')
  })

  it('cuts everything to the lengths a blog allows, at the end of a word', () => {
    const long = 'word '.repeat(60).trim()
    const draft = parseBlogDraft(`# ${long}\nDescription: ${long}\n\nBody`, '')
    expect(draft.title.length).toBeLessThanOrEqual(BLOG_LIMITS.title)
    expect(draft.seoTitle.length).toBeLessThanOrEqual(BLOG_LIMITS.seoTitle)
    expect(draft.description.length).toBeLessThanOrEqual(BLOG_LIMITS.description)
    expect(draft.slug.length).toBeLessThanOrEqual(BLOG_LIMITS.slug)
    expect(draft.title.endsWith('word')).toBe(true)
    expect(draft.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })

  it('always gives an address a website can use', () => {
    expect(slugify("Linda's Café: 10 ideas & more!")).toBe('lindas-cafe-10-ideas-more')
    expect(parseBlogDraft('# !!!\n\nBody', '').slug).toBe('post')
    expect(clip('one two three', 7)).toBe('one two')
  })
})

describe('blogNotes', () => {
  it("is the user's brief and follow-ups, never the agent's replies", () => {
    const notes = blogNotes({
      title: 'Write up the booking bot',
      brief: 'It took 3 weeks.',
      followUps: [{ ask: 'Mention the 2 clinics.', reply: 'Done, and I added that it saved 40 hours.', askedAt: 1 }]
    })
    expect(notes).toBe('Write up the booking bot\n\nIt took 3 weeks.\n\nMention the 2 clinics.')
    expect(blogNotes(undefined)).toBe('')
    expect(blogNotes({ title: 'x'.repeat(9000), brief: '', followUps: [] })).toHaveLength(BLOG_LIMITS.notes)
  })
})
