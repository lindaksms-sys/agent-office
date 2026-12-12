import { describe, expect, it } from 'vitest'
import { getAgent } from '../src/shared/agents'
import { answerTool, systemFor, toolSpecs } from '../src/main/agent-tools'
import { connectN8n, listWorkflows, workflowRuns } from '../src/main/connections/n8n'
import type { RunCallbacks } from '../src/main/runner'
import { appName, n8nOrigin, summariseWorkflow, workflowText } from '../src/shared/n8n'
import { projectText } from '../src/shared/projects'
import type { Project } from '../src/shared/types'

const account = { baseUrl: 'https://n8n.example.com', apiKey: 'key-1' }

/** A stand-in n8n that records every request. */
function fakeN8n(pages: Record<string, unknown[]>, status = 200) {
  const asked: { method: string; url: URL; key: string }[] = []
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const headers = (init?.headers ?? {}) as Record<string, string>
    asked.push({ method: init?.method ?? 'GET', url, key: headers['X-N8N-API-KEY'] })
    if (status !== 200) return new Response('{}', { status })
    const key = url.pathname.endsWith('/workflows') ? 'workflows' : `runs:${url.searchParams.get('status')}`
    const all = pages[key] ?? []
    const start = Number(url.searchParams.get('cursor') ?? 0)
    const size = Number(url.searchParams.get('limit') ?? 100)
    const data = all.slice(start, start + size)
    const next = start + size < all.length ? String(start + size) : null
    return new Response(JSON.stringify({ data, nextCursor: next }), { status: 200 })
  }) as typeof fetch
  return { fetchImpl, asked }
}

const workflow = (over: Record<string, unknown> = {}) => ({
  id: 'w1',
  name: 'WhatsApp bookings',
  active: true,
  updatedAt: '2026-12-01T10:00:00.000Z',
  nodes: [
    { type: 'n8n-nodes-base.whatsAppTrigger', parameters: {} },
    { type: 'n8n-nodes-base.googleSheets', parameters: { apiKey: 'should-never-show' } },
    { type: 'n8n-nodes-base.if', parameters: {} },
    { type: 'n8n-nodes-base.stickyNote', parameters: { content: 'Books appointments for salons' } },
    { type: 'n8n-nodes-base.stickyNote', parameters: { content: 'api key: abc123' } }
  ],
  ...over
})

describe('reading a workflow', () => {
  it('names the apps a workflow uses and skips the plumbing', () => {
    expect(appName('n8n-nodes-base.whatsAppTrigger')).toBe('WhatsApp')
    expect(appName('n8n-nodes-base.googleSheets')).toBe('Google Sheets')
    expect(appName('@n8n/n8n-nodes-langchain.lmChatAnthropic')).toBe('Claude')
    expect(appName('n8n-nodes-base.someNewServiceTrigger')).toBe('Some New Service')
    expect(appName('n8n-nodes-base.if')).toBeNull()
    expect(appName('n8n-nodes-base.stickyNote')).toBeNull()
  })

  it('keeps only names, apps and notes, never step settings or anything that looks like a key', () => {
    const w = summariseWorkflow(workflow())!
    expect(w).toMatchObject({ id: 'w1', name: 'WhatsApp bookings', active: true, apps: ['WhatsApp', 'Google Sheets'] })
    expect(w.notes).toBe('Books appointments for salons')
    expect(JSON.stringify(w)).not.toContain('should-never-show')
    expect(JSON.stringify(w)).not.toContain('abc123')
  })

  it('leaves out archived workflows', () => {
    expect(summariseWorkflow(workflow({ isArchived: true }))).toBeNull()
  })

  it('says run numbers are only what n8n still keeps', () => {
    const text = workflowText(summariseWorkflow(workflow())!, {
      succeeded: 250,
      failed: 3,
      more: true,
      succeededLast30Days: 40,
      lastRunAt: '2026-12-10T08:00:00.000Z'
    })
    expect(text).toContain('at least 250 worked')
    expect(text).toContain('40 worked in the last 30 days')
    expect(text).toContain('Last run: 2026-12-10')
    expect(text).toContain('never the data it handled')
  })
})

describe('the n8n address', () => {
  it('takes the address of any page in n8n', () => {
    expect(n8nOrigin('https://n8n.example.com/home/workflows')).toBe('https://n8n.example.com')
    expect(n8nOrigin(' https://n8n.example.com/api/v1/ ')).toBe('https://n8n.example.com')
    expect(n8nOrigin('https://example.com/n8n/workflow/12')).toBe('https://example.com/n8n')
    expect(n8nOrigin('http://localhost:5678')).toBe('http://localhost:5678')
  })

  it('refuses plain http on the internet and addresses with a password', () => {
    expect(() => n8nOrigin('http://n8n.example.com')).toThrow(/https/)
    expect(() => n8nOrigin('https://me:pw@n8n.example.com')).toThrow()
    expect(() => n8nOrigin('not an address')).toThrow()
  })
})

describe('talking to n8n', () => {
  it('checks the key on connecting and says plainly when it is wrong', async () => {
    const ok = fakeN8n({ workflows: [workflow()] })
    expect(await connectN8n({ url: 'https://n8n.example.com/home', apiKey: ' key-1 ' }, ok.fetchImpl)).toEqual(account)
    expect(ok.asked[0].key).toBe('key-1')
    await expect(connectN8n({ url: 'https://n8n.example.com', apiKey: 'bad' }, fakeN8n({}, 401).fetchImpl)).rejects.toThrow(/didn't accept/)
    await expect(connectN8n({ url: 'https://n8n.example.com', apiKey: 'k' }, fakeN8n({}, 404).fetchImpl)).rejects.toThrow(/API/)
    await expect(connectN8n({ url: 'https://n8n.example.com', apiKey: '' }, ok.fetchImpl)).rejects.toThrow(/Paste/)
  })

  it('reads every page of workflows, newest change first', async () => {
    const many = Array.from({ length: 300 }, (_, i) => workflow({ id: `w${i}`, name: `Flow ${i}`, updatedAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}Z` }))
    const { fetchImpl, asked } = fakeN8n({ workflows: many })
    const list = await listWorkflows(account, fetchImpl)
    expect(list).toHaveLength(300)
    expect(asked).toHaveLength(2)
    expect(list[0].updatedAt >= list[1].updatedAt).toBe(true)
  })

  it('counts runs without their data, leaves out test runs and only ever reads', async () => {
    const now = Date.parse('2026-12-12T00:00:00Z')
    const run = (mode: string, startedAt: string) => ({ id: 'x', mode, startedAt, status: 'success' })
    const { fetchImpl, asked } = fakeN8n({
      'runs:success': [run('webhook', '2026-12-10T00:00:00Z'), run('trigger', '2026-10-01T00:00:00Z'), run('manual', '2026-12-11T00:00:00Z')],
      'runs:error': [run('webhook', '2026-12-05T00:00:00Z')]
    })
    const runs = await workflowRuns(account, 'w1', fetchImpl, now)
    expect(runs).toEqual({ succeeded: 2, failed: 1, more: false, succeededLast30Days: 1, lastRunAt: '2026-12-10T00:00:00Z' })
    for (const a of asked) {
      expect(a.method).toBe('GET')
      expect(a.url.pathname).toBe('/api/v1/executions')
      expect(a.url.searchParams.get('includeData')).toBe('false')
      expect(a.url.searchParams.get('workflowId')).toBe('w1')
    }
  })

  it('says "at least" when there are more runs than it counts', async () => {
    const lots = Array.from({ length: 1100 }, () => ({ mode: 'webhook', startedAt: '2026-12-10T00:00:00Z' }))
    const { fetchImpl } = fakeN8n({ 'runs:success': lots, 'runs:error': [] })
    const runs = await workflowRuns(account, 'w1', fetchImpl)
    expect(runs.more).toBe(true)
    expect(runs.succeeded).toBe(1000)
  })
})

describe('agents and n8n', () => {
  const social = getAgent('social')!

  it('only offers the n8n tools when n8n is connected', () => {
    expect(toolSpecs(social, false).map((t) => t.name)).not.toContain('list_n8n_workflows')
    expect(toolSpecs(social, false, [], { n8n: true }).map((t) => t.name)).toEqual(expect.arrayContaining(['list_n8n_workflows', 'read_n8n_workflow']))
    expect(systemFor(social, { searchLimit: 5, n8n: true }, false)).toContain('connected their n8n')
    expect(systemFor(social, { searchLimit: 5 }, false)).not.toContain('n8n')
  })

  it('answers the n8n tools, and turns trouble into a message for the agent', async () => {
    const cb: RunCallbacks = {
      onStatus: () => {},
      onText: () => {},
      onApprovalRequest: () => 'a1',
      onSaveLead: () => ({ saved: true, total: 1 }),
      getLeads: () => [],
      n8n: {
        list: async () => '- "WhatsApp bookings"',
        read: async (ref) => {
          if (ref !== 'w1') throw new Error('No such workflow')
          return 'details'
        }
      }
    }
    expect(await answerTool(social, 'list_n8n_workflows', {}, cb)).toEqual({ content: '- "WhatsApp bookings"' })
    expect(await answerTool(social, 'read_n8n_workflow', { workflow: 'w1' }, cb)).toEqual({ content: 'details' })
    expect(await answerTool(social, 'read_n8n_workflow', { workflow: 'nope' }, cb)).toEqual({ isError: true, content: 'No such workflow' })
    expect((await answerTool(social, 'list_n8n_workflows', {}, { ...cb, n8n: undefined })).isError).toBe(true)
  })

  it('points an agent reading a project at its workflows', () => {
    const project: Project = {
      id: 'p1',
      name: 'Bot',
      summary: 'A bot',
      brief: '',
      links: [],
      shots: [],
      workflows: [{ id: 'w1', name: 'WhatsApp bookings' }],
      namePublicly: false,
      createdAt: 1,
      updatedAt: 1
    }
    expect(projectText(project, false, { n8n: true })).toContain('"WhatsApp bookings" (id w1). Call read_n8n_workflow')
    expect(projectText(project, false, {})).not.toContain('read_n8n_workflow')
  })
})
