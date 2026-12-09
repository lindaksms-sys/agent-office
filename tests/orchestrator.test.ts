import { describe, expect, it, vi } from 'vitest'
import { AGENTS } from '../src/shared/agents'
import { Orchestrator, type OrchestratorDeps } from '../src/main/orchestrator'
import type { RunCallbacks } from '../src/main/runner'

function setup(opts: { autopilot?: boolean; requestApproval?: boolean; fail?: boolean } = {}) {
  const saved: unknown[] = []
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const run = vi.fn(async (_k: string, _a: unknown, _t: unknown, _s: unknown, cb: RunCallbacks) => {
    cb.onStatus('writing', 'Writing')
    cb.onText('Hello')
    if (opts.requestApproval) {
      cb.onApprovalRequest({ channel: 'LinkedIn post', destination: 'Feed', content: 'Post', reason: 'Launch' })
    }
    await gate
    if (opts.fail) throw new Error('boom')
    return { output: 'Hello', approvalsRequested: opts.requestApproval ? 1 : 0 }
  })
  const deps: OrchestratorDeps = {
    agents: AGENTS,
    load: () => ({ tasks: [], approvals: [], settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: !!opts.autopilot } }),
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
})
