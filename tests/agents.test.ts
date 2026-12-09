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
})
