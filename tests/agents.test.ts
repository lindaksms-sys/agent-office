import { describe, expect, it } from 'vitest'
import { blogRulesNote } from '../src/main/runner'
import { AGENTS, matchAgentForTags } from '../src/shared/agents'
import { parseBlogDraft } from '../src/shared/blog'
import { deliveryTarget } from '../src/shared/delivery'

describe('agent registry', () => {
  it('has unique ids and desks', () => {
    expect(new Set(AGENTS.map((a) => a.id)).size).toBe(AGENTS.length)
    expect(new Set(AGENTS.map((a) => a.desk)).size).toBe(AGENTS.length)
  })

  it('tells every agent it cannot send anything itself', () => {
    for (const a of AGENTS) expect(a.systemPrompt).toContain('request_approval')
  })

  it('matches tasks to agents by tag', () => {
    expect(matchAgentForTags(['idea'])?.id).toBe('roaster')
    expect(matchAgentForTags(['Research'])?.id).toBe('research')
    expect(matchAgentForTags(['icp'])?.id).toBe('icp')
    expect(matchAgentForTags(['email'])?.id).toBe('assistant')
    expect(matchAgentForTags(['gardening'])).toBeNull()
  })

  it('matches growth tasks to the marketing, social, outreach and lead generation agents', () => {
    expect(matchAgentForTags(['blog'])?.id).toBe('marketing')
    expect(matchAgentForTags(['linkedin'])?.id).toBe('social')
    expect(matchAgentForTags(['outreach'])?.id).toBe('outreach')
    expect(matchAgentForTags(['leads'])?.id).toBe('leadgen')
  })

  it('lets only the lead generation agent add leads, and tells it not to guess emails', () => {
    expect(AGENTS.filter((a) => a.leads === 'write').map((a) => a.id)).toEqual(['leadgen'])
    expect(AGENTS.filter((a) => a.leads === 'read').map((a) => a.id)).toEqual(['outreach'])
    expect(AGENTS.find((a) => a.id === 'leadgen')!.systemPrompt).toContain('Never guess or construct an email address')
  })

  it('has the marketing agent hand over blog posts in the shape the website connection reads', () => {
    const prompt = AGENTS.find((a) => a.id === 'marketing')!.systemPrompt
    expect(prompt).toContain('channel "Blog post"')
    expect(prompt).toContain('destination "My website"')
    expect(prompt).toContain('"Description:"')
    expect(deliveryTarget({ channel: 'Blog post', destination: 'My website' })).toBe('website')
    expect(parseBlogDraft('# A title\nDescription: One sentence.\n\nThe post.', '').description).toBe('One sentence.')
  })

  it("gives agents the user's house rules for blog posts and tells them not to invent their way past one", () => {
    const note = blogRulesNote('End with the booking link.')
    expect(note).toContain('End with the booking link.')
    expect(note).toContain("Don't make something up")
  })
})
