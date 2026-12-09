import { describe, expect, it, vi } from 'vitest'
import { AGENTS } from '../src/shared/agents'
import { Orchestrator, type OrchestratorDeps } from '../src/main/orchestrator'
import { searchBudget, searchBudgetNote, type RunCallbacks } from '../src/main/runner'
import { latestOutput, taskConversation } from '../src/shared/tasks'
import type { NewLead, Task } from '../src/shared/types'

function setup(opts: { autopilot?: boolean; requestApproval?: boolean; fail?: boolean; leads?: NewLead[] } = {}) {
  const saved: unknown[] = []
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const run = vi.fn(async (_k: string, _a: unknown, _t: unknown, _s: unknown, cb: RunCallbacks) => {
    cb.onStatus('writing', 'Writing')
    cb.onText('Hello')
    for (const lead of opts.leads ?? []) cb.onSaveLead(lead)
    if (opts.requestApproval) {
      cb.onApprovalRequest({ channel: 'LinkedIn post', destination: 'Feed', content: 'Post', reason: 'Launch' })
    }
    await gate
    if (opts.fail) throw new Error('boom')
    return { output: 'Hello', approvalsRequested: opts.requestApproval ? 1 : 0 }
  })
  const deps: OrchestratorDeps = {
    agents: AGENTS,
    load: () => ({ tasks: [], approvals: [], settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: !!opts.autopilot, searchLimit: 20 } }),
    save: (s) => saved.push(s),
    getApiKey: () => 'test-key',
    run,
    onChange: () => {}
  }
  const o = new Orchestrator(deps)
  return { o, run, release, saved }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('Orchestrator', () => {
  it('sends an assigned task to its agent and marks it done', async () => {
    const { o, run, release } = setup()
    const task = o.createTask({ title: 'Roast my idea', brief: '', assignee: 'roaster', tags: [] })
    expect(run).toHaveBeenCalledOnce()
    expect(o.snapshot().agents.find((a) => a.id === 'roaster')?.taskId).toBe(task.id)
    release()
    await flush()
    expect(o.snapshot().tasks[0].status).toBe('done')
    expect(o.snapshot().agents.find((a) => a.id === 'roaster')?.activity).toBe('resting')
  })

  it('leaves unassigned tasks alone when autopilot is off', () => {
    const { o, run } = setup({ autopilot: false })
    o.createTask({ title: 'Look into this', brief: '', assignee: null, tags: ['research'] })
    expect(run).not.toHaveBeenCalled()
  })

  it('lets a matching agent pick up an unassigned task on autopilot', () => {
    const { o, run } = setup({ autopilot: true })
    o.createTask({ title: 'Look into this', brief: '', assignee: null, tags: ['research'] })
    expect(run).toHaveBeenCalledOnce()
    expect(o.snapshot().tasks[0].workedBy).toBe('research')
  })

  it('holds a task until every approval is decided', async () => {
    const { o, release } = setup({ requestApproval: true })
    o.createTask({ title: 'Draft a post', brief: '', assignee: 'assistant', tags: [] })
    release()
    await flush()
    const snap = o.snapshot()
    expect(snap.tasks[0].status).toBe('awaiting-approval')
    expect(snap.approvals[0].status).toBe('pending')
    o.decideApproval(snap.approvals[0].id, true)
    expect(o.snapshot().tasks[0].status).toBe('done')
    expect(o.snapshot().approvals[0].status).toBe('approved')
  })

  it('marks a task failed when the run throws', async () => {
    const { o, release } = setup({ fail: true })
    o.createTask({ title: 'x', brief: '', assignee: 'research', tags: [] })
    release()
    await flush()
    expect(o.snapshot().tasks[0].status).toBe('failed')
    expect(o.snapshot().tasks[0].error).toBe('boom')
  })

  it('does nothing without an API key', () => {
    const { o, run } = setup()
    ;(o as unknown as { deps: OrchestratorDeps }).deps.getApiKey = () => null
    o.createTask({ title: 'x', brief: '', assignee: 'research', tags: [] })
    expect(run).not.toHaveBeenCalled()
  })

  describe('follow-ups', () => {
    /** A run that finishes straight away and answers with whatever the last user turn asked. */
    function quick(opts: { failOn?: number } = {}) {
      let calls = 0
      const seen: Task[] = []
      const run = vi.fn(async (_k: string, _a: unknown, task: Task) => {
        calls++
        seen.push(structuredClone(task))
        if (opts.failOn === calls) throw new Error('boom')
        return { output: `answer ${calls}`, approvalsRequested: 0 }
      })
      const deps: OrchestratorDeps = {
        agents: AGENTS,
        load: () => ({ tasks: [], approvals: [], settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: true, searchLimit: 20 } }),
        save: () => {},
        getApiKey: () => 'test-key',
        run,
        onChange: () => {}
      }
      return { o: new Orchestrator(deps), run, seen }
    }

    it('sends a follow-up back to the agent who did the work, with the earlier work as context', async () => {
      const { o, run, seen } = quick()
      // Unassigned, so autopilot picks the agent. The follow-up must still go to that same agent.
      const task = o.createTask({ title: 'Look into this', brief: 'Be brief', assignee: null, tags: ['research'] })
      await flush()
      expect(o.snapshot().tasks[0]).toMatchObject({ status: 'done', output: 'answer 1', workedBy: 'research' })

      expect(o.followUpTask(task.id, '  Make it shorter  ')).toBe(true)
      expect(run).toHaveBeenCalledTimes(2)
      expect((run.mock.calls[1][1] as { id: string }).id).toBe('research')
      expect(taskConversation(seen[1])).toEqual([
        { role: 'user', content: 'Task: Look into this\n\nBe brief' },
        { role: 'assistant', content: 'answer 1' },
        { role: 'user', content: 'Follow-up from the user:\n\nMake it shorter' }
      ])
      await flush()

      const done = o.snapshot().tasks[0]
      expect(done.status).toBe('done')
      expect(done.output).toBe('answer 1')
      expect(done.followUps).toMatchObject([{ ask: 'Make it shorter', reply: 'answer 2' }])
      expect(latestOutput(done)).toBe('answer 2')

      // A second follow-up carries the whole conversation.
      o.followUpTask(task.id, 'Add sources')
      expect(taskConversation(seen[2]).map((t) => t.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user'])
      expect(taskConversation(seen[2])[3].content).toBe('answer 2')
      await flush()
      expect(o.snapshot().tasks[0].followUps.map((f) => f.reply)).toEqual(['answer 2', 'answer 3'])
    })

    it('only takes a follow-up on finished work, and ignores an empty one', async () => {
      const { o, release } = setup()
      const task = o.createTask({ title: 'Roast my idea', brief: '', assignee: 'roaster', tags: [] })
      expect(o.followUpTask(task.id, 'Go on')).toBe(false) // still in progress
      release()
      await flush()
      expect(o.followUpTask(task.id, '   ')).toBe(false)
      expect(o.followUpTask('nope', 'Go on')).toBe(false)
      expect(o.snapshot().tasks[0].followUps).toEqual([])
    })

    it('keeps the earlier work when a follow-up fails, and retries just the follow-up', async () => {
      const { o, run } = quick({ failOn: 2 })
      const task = o.createTask({ title: 'Draft it', brief: '', assignee: 'assistant', tags: [] })
      await flush()
      o.followUpTask(task.id, 'Friendlier please')
      await flush()
      let t = o.snapshot().tasks[0]
      expect(t).toMatchObject({ status: 'failed', error: 'boom', output: 'answer 1' })
      expect(t.followUps).toMatchObject([{ ask: 'Friendlier please', reply: '' }])

      o.retryTask(task.id)
      await flush()
      t = o.snapshot().tasks[0]
      expect(run).toHaveBeenCalledTimes(3)
      expect(t).toMatchObject({ status: 'done', output: 'answer 1', workedBy: 'assistant' })
      expect(t.followUps).toMatchObject([{ ask: 'Friendlier please', reply: 'answer 3' }])
    })

    it('waits for the agent to be free before starting a follow-up', async () => {
      const { o, run, release } = setup()
      const first = o.createTask({ title: 'One', brief: '', assignee: 'roaster', tags: [] })
      release()
      await flush()
      // The mock's gate is already open, so later runs finish on the next tick.
      const second = o.createTask({ title: 'Two', brief: '', assignee: 'roaster', tags: [] })
      expect(o.followUpTask(first.id, 'More')).toBe(true)
      expect(run).toHaveBeenCalledTimes(2) // busy with "Two", so the follow-up queues
      expect(o.snapshot().tasks.find((t) => t.id === first.id)?.status).toBe('backlog')
      await flush()
      await flush()
      expect(run).toHaveBeenCalledTimes(3)
      expect(o.snapshot().tasks.find((t) => t.id === first.id)?.followUps[0].reply).toBe('Hello')
      expect(o.snapshot().tasks.find((t) => t.id === second.id)?.status).toBe('done')
    })

    it('loads tasks saved before follow-ups existed', () => {
      const old = { id: 't', title: 'Old', brief: '', assignee: 'research', workedBy: 'research', tags: [], status: 'done', output: 'x', createdAt: 1, updatedAt: 1 }
      const o = new Orchestrator({
        agents: AGENTS,
        load: () => ({ tasks: [old as unknown as Task], approvals: [], settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: false, searchLimit: 20 } }),
        save: () => {},
        getApiKey: () => null,
        run: vi.fn(),
        onChange: () => {}
      })
      expect(o.snapshot().tasks[0].followUps).toEqual([])
    })
  })

  it('passes the search limit from settings to the run', () => {
    const { o, run } = setup()
    o.updateSettings({ searchLimit: 40 })
    o.createTask({ title: 'Dig deep', brief: '', assignee: 'research', tags: [] })
    expect(run.mock.calls[0][3]).toMatchObject({ searchLimit: 40 })
  })
})

describe('search budget', () => {
  it('keeps the limit to a sensible whole number', () => {
    expect(searchBudget(20)).toBe(20)
    expect(searchBudget(7.6)).toBe(8)
    expect(searchBudget(0)).toBe(1)
    expect(searchBudget(500)).toBe(50)
    // Settings saved before the limit existed have no value.
    expect(searchBudget(undefined)).toBe(20)
    expect(searchBudget(Number.NaN)).toBe(20)
  })

  it('tells the agent its budget and what to do when it runs out', () => {
    expect(searchBudgetNote(10)).toContain('up to 10 web searches')
    expect(searchBudgetNote(10)).toContain("couldn't check")
  })
})

describe('leads', () => {
  const lead = (over: Partial<NewLead> = {}): NewLead => ({
    name: 'Sam Baker',
    company: 'Baker & Co',
    role: 'Owner',
    email: 'sam@bakerco.example',
    website: 'https://bakerco.example',
    source: 'https://bakerco.example/about',
    fit: 'Small bakery in the right area.',
    ...over
  })

  it('adds what an agent finds to the leads list and saves it', async () => {
    const { o, release, saved } = setup({ leads: [lead()] })
    const task = o.createTask({ title: 'Find bakeries', brief: '', assignee: 'leadgen', tags: [] })
    release()
    await flush()
    const leads = o.snapshot().leads
    expect(leads).toHaveLength(1)
    expect(leads[0]).toMatchObject({ name: 'Sam Baker', status: 'new', foundBy: 'leadgen', taskId: task.id })
    expect((saved[saved.length - 1] as { leads: unknown[] }).leads).toHaveLength(1)
  })

  it("doesn't add the same lead twice", async () => {
    const { o, release } = setup({
      leads: [lead(), lead({ name: 'S. Baker', email: 'SAM@bakerco.example' }), lead({ name: 'Jo Miller', email: '' }), lead({ name: 'jo  miller', email: '' })]
    })
    o.createTask({ title: 'Find bakeries', brief: '', assignee: 'leadgen', tags: [] })
    release()
    await flush()
    expect(o.snapshot().leads.map((l) => l.name)).toEqual(['Sam Baker', 'Jo Miller'])
  })

  it('lets the user change a lead\'s status and remove it', async () => {
    const { o, release } = setup({ leads: [lead()] })
    o.createTask({ title: 'Find bakeries', brief: '', assignee: 'leadgen', tags: [] })
    release()
    await flush()
    const id = o.snapshot().leads[0].id
    o.setLeadStatus(id, 'contacted')
    expect(o.snapshot().leads[0].status).toBe('contacted')
    o.deleteLead(id)
    expect(o.snapshot().leads).toEqual([])
  })

  it('starts with an empty list when the saved file is from before leads existed', () => {
    expect(setup().o.snapshot().leads).toEqual([])
  })
})
