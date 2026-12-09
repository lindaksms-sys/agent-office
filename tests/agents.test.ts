import { describe, expect, it } from 'vitest'
import { AGENTS, matchAgentForTags } from '../src/shared/agents'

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
})
