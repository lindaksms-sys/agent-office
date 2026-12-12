import { describe, expect, it, vi } from 'vitest'
import { AGENTS } from '../src/shared/agents'
import { Orchestrator, type OfficeState, type OrchestratorDeps } from '../src/main/orchestrator'
import { searchBudget, searchBudgetNote, type RunCallbacks } from '../src/main/runner'
import { latestOutput, taskConversation } from '../src/shared/tasks'
import type { Approval, NewLead, Task } from '../src/shared/types'

interface SetupOptions {
  autopilot?: boolean
  requestApproval?: boolean
  fail?: boolean
  leads?: NewLead[]
  /** What the agent asks approval for. Defaults to a LinkedIn post. */
  approval?: { channel: string; destination: string; content: string; reason: string }
  /** Pretend an account is connected that can send approved items. Throws when it returns an Error. */
  deliver?: () => string | Error
  state?: Partial<OfficeState>
  /** Stands in for the look at the user's edits. */
  learn?: OrchestratorDeps['learnFromEdit']
}

function setup(opts: SetupOptions = {}) {
  const saved: unknown[] = []
  const delivered: string[] = []
  const notes: string[] = []
  const contents: string[] = []
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const run = vi.fn(async (_k: string, _a: unknown, _t: unknown, _s: unknown, cb: RunCallbacks) => {
    cb.onStatus('writing', 'Writing')
    cb.onText('Hello')
    for (const lead of opts.leads ?? []) cb.onSaveLead(lead)
    if (opts.requestApproval) {
      cb.onApprovalRequest(opts.approval ?? { channel: 'LinkedIn post', destination: 'Feed', content: 'Post', reason: 'Launch' })
    }
    await gate
    if (opts.fail) throw new Error('boom')
    return { output: 'Hello', approvalsRequested: opts.requestApproval ? 1 : 0 }
  })
  const deps: OrchestratorDeps = {
    agents: AGENTS,
    load: () => ({
      tasks: [],
      approvals: [],
      settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: !!opts.autopilot, searchLimit: 20, blogRules: '' },
      ...opts.state
    }),
    save: (s) => saved.push(s),
    getApiKey: () => 'test-key',
    run,
    onChange: () => {},
    ...(opts.learn ? { learnFromEdit: opts.learn } : {}),
    ...(opts.deliver
      ? {
          // Like the real thing: an Instagram post can only go out once it has a picture.
          canDeliver: (a) => a.channel === 'Email' || a.channel === 'Blog post' || (a.channel === 'Instagram post' && !!a.imageUrl),
          deliver: async (a, title, userNotes) => {
            notes.push(userNotes)
            contents.push(a.content)
            delivered.push(a.imageUrl ? `${a.destination}|${title}|${a.imageUrl}` : `${a.destination}|${title}`)
            const result = opts.deliver!()
            if (result instanceof Error) throw result
            return { detail: result }
          }
        }
      : {})
  }
  const o = new Orchestrator(deps)
  return { o, run, release, saved, delivered, notes, contents }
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

  it('starts a waiting unassigned task as soon as it is given to an agent', () => {
    const { o, run } = setup({ autopilot: false })
    const task = o.createTask({ title: 'Write a post', brief: '', assignee: null, tags: ['social'] })
    expect(run).not.toHaveBeenCalled()
    o.assignTask(task.id, 'nobody')
    expect(run).not.toHaveBeenCalled()
    o.assignTask(task.id, 'social')
    expect(run).toHaveBeenCalledOnce()
    expect(o.snapshot().tasks[0].workedBy).toBe('social')
  })

  it('starts waiting unassigned tasks when Autopilot is switched on', () => {
    const { o, run } = setup({ autopilot: false })
    o.createTask({ title: 'Write a post', brief: '', assignee: null, tags: ['social'] })
    o.updateSettings({ autopilot: true })
    expect(run).toHaveBeenCalledOnce()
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

  it('has an agent wait in the meeting room until its approvals are decided, also after a restart', async () => {
    const { o, release, saved } = setup({ requestApproval: true })
    const status = (from = o) => from.snapshot().agents.find((a) => a.id === 'social')?.status
    expect(status()).toBe('Having a coffee')
    o.createTask({ title: 'Draft a post', brief: '', assignee: 'social', tags: [] })
    release()
    await flush()
    expect(status()).toBe('Waiting for your OK')
    // Closing and opening the app doesn't send them back for a coffee.
    const reopened = setup({ state: saved[saved.length - 1] as OfficeState }).o
    expect(status(reopened)).toBe('Waiting for your OK')
    o.decideApproval(o.snapshot().approvals[0].id, false)
    expect(status()).toBe('Having a coffee')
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
        load: () => ({ tasks: [], approvals: [], settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: true, searchLimit: 20, blogRules: '' } }),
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
        load: () => ({ tasks: [old as unknown as Task], approvals: [], settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: false, searchLimit: 20, blogRules: '' } }),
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

describe('sending approved items', () => {
  const email = { channel: 'Email', destination: 'sam@bakerco.example', content: 'Subject: Hello\n\nHi Sam', reason: 'First contact' }
  const sam: NewLead = {
    name: 'Sam Baker',
    company: 'Baker & Co',
    role: 'Owner',
    email: 'Sam@bakerco.example',
    website: '',
    source: 'https://bakerco.example',
    fit: 'Fits.'
  }

  async function awaitingApproval(opts: SetupOptions) {
    const ctx = setup({ requestApproval: true, approval: email, ...opts })
    ctx.o.createTask({ title: 'Write to Sam', brief: '', assignee: 'outreach', tags: [] })
    ctx.release()
    await flush()
    return { ...ctx, id: ctx.o.snapshot().approvals[0].id }
  }

  it('sends nothing until the user approves, then sends once and marks the lead as contacted', async () => {
    const { o, delivered, id } = await awaitingApproval({ deliver: () => 'Sent from me@example.com', leads: [sam] })
    expect(delivered).toEqual([])
    o.decideApproval(id, true)
    o.decideApproval(id, true)
    await flush()
    expect(delivered).toEqual(['sam@bakerco.example|Write to Sam'])
    expect(o.snapshot().approvals[0].delivery).toMatchObject({ state: 'sent', detail: 'Sent from me@example.com' })
    expect(o.snapshot().leads[0].status).toBe('contacted')
  })

  it('sends nothing when the user turns it down', async () => {
    const { o, delivered, id } = await awaitingApproval({ deliver: () => 'Sent' })
    o.decideApproval(id, false)
    await flush()
    expect(delivered).toEqual([])
    expect(o.snapshot().approvals[0].delivery).toBeUndefined()
  })

  it('only copies when no connected account can take it', async () => {
    const post = await awaitingApproval({ deliver: () => 'Sent', approval: { ...email, channel: 'LinkedIn post' } })
    post.o.decideApproval(post.id, true)
    const unconnected = await awaitingApproval({})
    unconnected.o.decideApproval(unconnected.id, true)
    await flush()
    expect(post.delivered).toEqual([])
    expect(post.o.snapshot().approvals[0].delivery).toBeUndefined()
    expect(unconnected.o.snapshot().approvals[0]).toMatchObject({ status: 'approved' })
    expect(unconnected.o.snapshot().approvals[0].delivery).toBeUndefined()
  })

  it('says why a send failed, leaves the lead as new and lets the user try again', async () => {
    let outcome: string | Error = new Error('Google has signed this app out.')
    const { o, delivered, id } = await awaitingApproval({ deliver: () => outcome, leads: [sam] })
    o.decideApproval(id, true)
    await flush()
    expect(o.snapshot().approvals[0].delivery).toMatchObject({ state: 'failed', detail: 'Google has signed this app out.' })
    expect(o.snapshot().leads[0].status).toBe('new')
    outcome = 'Sent from me@example.com'
    o.retryDelivery(id)
    await flush()
    expect(delivered).toHaveLength(2)
    expect(o.snapshot().approvals[0].delivery?.state).toBe('sent')
    // Once it's gone, trying again does nothing.
    o.retryDelivery(id)
    await flush()
    expect(delivered).toHaveLength(2)
  })

  describe('editing in Approvals', () => {
    it('sends the user\'s words, keeps the agent\'s and can put them back', async () => {
      const { o, contents, id } = await awaitingApproval({ deliver: () => 'Sent' })
      expect(o.editApproval(id, 'Subject: Hi Sam\n\nShorter, warmer email.\n\n')).toEqual({ ok: true })
      expect(o.snapshot().approvals[0]).toMatchObject({ content: 'Subject: Hi Sam\n\nShorter, warmer email.', original: email.content })
      // Putting the agent's words back forgets that it was edited.
      o.editApproval(id, null)
      expect(o.snapshot().approvals[0].content).toBe(email.content)
      expect(o.snapshot().approvals[0].original).toBeUndefined()
      o.editApproval(id, 'Mine')
      o.decideApproval(id, true)
      await flush()
      expect(contents).toEqual(['Mine'])
    })

    it('refuses empty text and anything that has already gone out or been turned down', async () => {
      const { o, id } = await awaitingApproval({ deliver: () => 'Sent' })
      expect(o.editApproval(id, '   \n ')).toHaveProperty('problem')
      expect(o.editApproval(id, 42)).toHaveProperty('problem')
      o.decideApproval(id, true)
      await flush()
      expect(o.editApproval(id, 'Too late')).toHaveProperty('problem')
      const other = await awaitingApproval({})
      other.o.decideApproval(other.id, false)
      expect(other.o.editApproval(other.id, 'Too late')).toHaveProperty('problem')
    })

    it('lets the user change the words after a failed send and before trying again', async () => {
      let outcome: string | Error = new Error('Too long for LinkedIn.')
      const { o, contents, id } = await awaitingApproval({ deliver: () => outcome })
      o.decideApproval(id, true)
      await flush()
      expect(o.editApproval(id, 'Short one')).toEqual({ ok: true })
      outcome = 'Sent'
      o.retryDelivery(id)
      await flush()
      expect(contents).toEqual([email.content, 'Short one'])
    })

    it('suggests a Memory note from the user\'s changes once they approve, from the agent who wrote it', async () => {
      const learn = vi.fn(async () => ({ note: 'Keep emails under 100 words.', about: 'me' as const }))
      const { o, id } = await awaitingApproval({ learn })
      o.editApproval(id, 'Short')
      expect(learn).not.toHaveBeenCalled()
      o.decideApproval(id, true)
      await flush()
      expect(learn).toHaveBeenCalledWith('test-key', 'Email', email.content, 'Short')
      expect(o.snapshot().notes).toEqual([
        expect.objectContaining({ text: 'Keep emails under 100 words.', about: 'outreach', from: 'outreach', status: 'suggested' })
      ])
    })

    it('learns nothing from an item the user didn\'t change or turned down', async () => {
      const learn = vi.fn(async () => ({ note: 'Anything.', about: 'everyone' as const }))
      const plain = await awaitingApproval({ learn })
      plain.o.decideApproval(plain.id, true)
      const down = await awaitingApproval({ learn })
      down.o.editApproval(down.id, 'Changed')
      down.o.decideApproval(down.id, false)
      await flush()
      expect(learn).not.toHaveBeenCalled()
    })

    it('shows the agent the user\'s version when they send a follow-up', async () => {
      const { o, run, id } = await awaitingApproval({})
      o.editApproval(id, 'My version')
      o.decideApproval(id, true)
      const task = o.snapshot().tasks[0]
      o.followUpTask(task.id, 'Now a shorter one')
      const settings = run.mock.calls[1][3] as { edits?: unknown }
      expect(settings.edits).toEqual([{ channel: 'Email', destination: email.destination, original: email.content, content: 'My version' }])
    })
  })

  it('keeps the picture the user gave when approving and sends with it', async () => {
    const insta = { channel: 'Instagram post', destination: 'My Instagram account', content: 'New loaves #bakery', reason: 'Weekly post' }
    const { o, delivered, id } = await awaitingApproval({ deliver: () => 'Posted', approval: insta })
    o.decideApproval(id, true, { imageUrl: '  https://cdn.example/loaf.jpg ' })
    await flush()
    expect(o.snapshot().approvals[0].imageUrl).toBe('https://cdn.example/loaf.jpg')
    expect(delivered).toEqual(['My Instagram account|Write to Sam|https://cdn.example/loaf.jpg'])
  })

  it('only approves, without sending, when a post that needs a picture has none or a bad one', async () => {
    const insta = { channel: 'Instagram post', destination: 'My Instagram account', content: 'New loaves', reason: 'Weekly post' }
    const none = await awaitingApproval({ deliver: () => 'Posted', approval: insta })
    none.o.decideApproval(none.id, true)
    const bad = await awaitingApproval({ deliver: () => 'Posted', approval: insta })
    bad.o.decideApproval(bad.id, true, { imageUrl: 'javascript:alert(1)' })
    const turnedDown = await awaitingApproval({ deliver: () => 'Posted', approval: insta })
    turnedDown.o.decideApproval(turnedDown.id, false, { imageUrl: 'https://cdn.example/loaf.jpg' })
    await flush()
    for (const ctx of [none, bad, turnedDown]) {
      expect(ctx.delivered).toEqual([])
      expect(ctx.o.snapshot().approvals[0].imageUrl).toBeUndefined()
      expect(ctx.o.snapshot().approvals[0].delivery).toBeUndefined()
    }
  })

  it('lets the user swap the picture when trying again', async () => {
    const insta = { channel: 'Instagram post', destination: 'My Instagram account', content: 'New loaves', reason: 'Weekly post' }
    let outcome: string | Error = new Error("Instagram couldn't use that picture.")
    const { o, delivered, id } = await awaitingApproval({ deliver: () => outcome, approval: insta })
    o.decideApproval(id, true, { imageUrl: 'https://cdn.example/loaf.png' })
    await flush()
    expect(o.snapshot().approvals[0].delivery?.state).toBe('failed')
    outcome = 'Posted'
    o.retryDelivery(id, { imageUrl: 'https://cdn.example/loaf.jpg' })
    await flush()
    expect(delivered[1]).toBe('My Instagram account|Write to Sam|https://cdn.example/loaf.jpg')
    expect(o.snapshot().approvals[0].delivery?.state).toBe('sent')
  })

  it('remembers when a blog post was approved as a draft only, and never from a turned down one', async () => {
    const blog = { channel: 'Blog post', destination: 'My website', content: '# Hello\n\nWords', reason: 'Weekly post' }
    const draft = await awaitingApproval({ deliver: () => 'Saved as a draft', approval: blog })
    draft.o.decideApproval(draft.id, true, { draftOnly: true })
    const live = await awaitingApproval({ deliver: () => 'Published', approval: blog })
    live.o.decideApproval(live.id, true)
    const no = await awaitingApproval({ deliver: () => 'Published', approval: blog })
    no.o.decideApproval(no.id, false, { draftOnly: true })
    await flush()
    expect(draft.o.snapshot().approvals[0].draftOnly).toBe(true)
    expect(draft.delivered).toHaveLength(1)
    expect(live.o.snapshot().approvals[0].draftOnly).toBeUndefined()
    expect(no.o.snapshot().approvals[0].draftOnly).toBeUndefined()
    expect(no.delivered).toEqual([])
  })

  it("sends the user's own words along as notes, and nothing the agent wrote", async () => {
    const blog = { channel: 'Blog post', destination: 'My website', content: '# Hello\n\nWe saved 40 hours', reason: 'Weekly post' }
    const ctx = setup({ requestApproval: true, approval: blog, deliver: () => 'Published' })
    ctx.o.createTask({ title: 'Booking bot write-up', brief: 'It took 3 weeks to build.', assignee: 'marketing', tags: [] })
    ctx.release()
    await flush()
    ctx.o.decideApproval(ctx.o.snapshot().approvals[0].id, true)
    await flush()
    expect(ctx.notes).toEqual(['Booking bot write-up\n\nIt took 3 weeks to build.'])
    expect(ctx.notes[0]).not.toContain('40 hours')
    expect(ctx.notes[0]).not.toContain('Hello')
  })

  it('keeps what the user still has to do next to a delivery', async () => {
    const blog = { channel: 'Blog post', destination: 'My website', content: '# Hello\n\nWords', reason: 'Weekly post' }
    const ctx = setup({ requestApproval: true, approval: blog })
    const o = new Orchestrator({
      agents: AGENTS,
      load: () => ({ tasks: [], approvals: [], settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: false, searchLimit: 20, blogRules: '' } }),
      save: () => {},
      getApiKey: () => 'test-key',
      run: ctx.run,
      onChange: () => {},
      canDeliver: () => true,
      deliver: async () => ({ detail: 'Saved as a draft on example.com', note: 'Your site wants two headings.' })
    })
    o.createTask({ title: 'Post', brief: '', assignee: 'marketing', tags: [] })
    ctx.release()
    await flush()
    o.decideApproval(o.snapshot().approvals[0].id, true)
    await flush()
    expect(o.snapshot().approvals[0].delivery).toMatchObject({ state: 'sent', detail: 'Saved as a draft on example.com', note: 'Your site wants two headings.' })
  })

  it('keeps the house rules for blog posts to a sensible length and hands them to the agent', async () => {
    const { o, run, release } = setup()
    o.updateSettings({ blogRules: 'x'.repeat(7000) })
    expect(o.snapshot().settings.blogRules).toHaveLength(6000)
    o.updateSettings({ blogRules: 'End with the booking link.' })
    o.createTask({ title: 'Post', brief: '', assignee: 'marketing', tags: [] })
    release()
    await flush()
    expect(run.mock.calls[0][3]).toMatchObject({ blogRules: 'End with the booking link.' })
  })

  it("doesn't resend something that was mid-send when the app closed", () => {
    const stuck: Approval = {
      id: 'a1',
      taskId: 't1',
      agentId: 'outreach',
      ...email,
      status: 'approved',
      createdAt: 1,
      delivery: { state: 'sending', detail: 'Sending', at: 2 }
    }
    const { o, delivered } = setup({ deliver: () => 'Sent', state: { approvals: [stuck] } })
    expect(delivered).toEqual([])
    expect(o.snapshot().approvals[0].delivery).toMatchObject({ state: 'failed' })
    expect(o.snapshot().approvals[0].delivery?.detail).toMatch(/Check whether it went/)
  })
})

describe('a picture or video attached to a post', () => {
  const media = { kind: 'image', mime: 'image/png', name: 'loaf.png', size: 1234 } as const
  const email = { channel: 'Email', destination: 'jo@example.com', content: 'Subject: Hi\n\nHello', reason: 'Intro' }

  async function waiting(opts: SetupOptions = {}) {
    const made = setup({ requestApproval: true, ...opts })
    const dropped: string[] = []
    ;(made.o as unknown as { deps: OrchestratorDeps }).deps.dropMedia = (id) => void dropped.push(id)
    const task = made.o.createTask({ title: 'Draft a post', brief: '', assignee: 'social', tags: [] })
    made.release()
    await flush()
    return { ...made, dropped, task, id: made.o.snapshot().approvals[0].id }
  }

  it('is noted on the item while it waits, survives a save and can be taken off again', async () => {
    const { o, id, saved, dropped } = await waiting()
    expect(o.setApprovalMedia(id, { ...media, path: 'C:\\Users\\me\\loaf.png' } as never)).toBe(true)
    // Only the name, kind and size are kept: never where the file came from.
    expect(o.snapshot().approvals[0].media).toEqual(media)
    expect((saved[saved.length - 1] as OfficeState).approvals[0].media).toEqual(media)
    expect(o.setApprovalMedia(id, null)).toBe(true)
    expect(o.snapshot().approvals[0]).not.toHaveProperty('media')
    expect(o.setApprovalMedia('no-such-approval', media)).toBe(false)
    expect(dropped).toEqual([])
  })

  it('goes to the account with the post, and the stored copy is dropped once it is out', async () => {
    const seen: (Approval['media'] | undefined)[] = []
    const { o, id, dropped } = await waiting({ approval: email, deliver: () => 'Sent from me@example.com' })
    const deps = (o as unknown as { deps: OrchestratorDeps }).deps
    const send = deps.deliver!
    deps.deliver = async (a, title, notes) => {
      seen.push(a.media)
      return send(a, title, notes)
    }
    o.setApprovalMedia(id, media)
    o.decideApproval(id, true)
    await flush()
    expect(seen).toEqual([media])
    expect(o.snapshot().approvals[0].delivery?.state).toBe('sent')
    expect(dropped).toEqual([id])
    // Once it's out there's nothing left to change.
    expect(o.setApprovalMedia(id, null)).toBe(false)
    expect(o.snapshot().approvals[0].media).toEqual(media)
  })

  it('is kept for another try when sending fails', async () => {
    const { o, id, dropped } = await waiting({ approval: email, deliver: () => new Error('No internet') })
    o.setApprovalMedia(id, media)
    o.decideApproval(id, true)
    await flush()
    expect(o.snapshot().approvals[0].delivery?.state).toBe('failed')
    expect(dropped).toEqual([])
    expect(o.setApprovalMedia(id, { ...media, name: 'better.png' })).toBe(true)
    expect(o.snapshot().approvals[0].media?.name).toBe('better.png')
  })

  it('is dropped when the post is turned down or its task is deleted', async () => {
    const turnedDown = await waiting()
    turnedDown.o.setApprovalMedia(turnedDown.id, media)
    turnedDown.o.decideApproval(turnedDown.id, false)
    expect(turnedDown.o.snapshot().approvals[0]).not.toHaveProperty('media')
    expect(turnedDown.dropped).toEqual([turnedDown.id])
    expect(turnedDown.o.setApprovalMedia(turnedDown.id, media)).toBe(false)

    const deleted = await waiting()
    deleted.o.setApprovalMedia(deleted.id, media)
    deleted.o.deleteTask(deleted.task.id)
    expect(deleted.dropped).toEqual([deleted.id])
    expect(deleted.o.snapshot().approvals).toEqual([])
  })
})

describe("a picture the agent designed", () => {
  const design = '<svg width="1200" height="1200" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1200"><rect width="1200" height="1200"/></svg>'
  const post = { channel: 'LinkedIn post', destination: 'My LinkedIn profile', content: 'We shipped.', reason: 'The post', design }

  async function waiting(opts: SetupOptions = {}) {
    const made = setup({ requestApproval: true, approval: post, ...opts })
    made.o.createTask({ title: 'Draft a post', brief: '', assignee: 'social', tags: [] })
    made.release()
    await flush()
    return { ...made, id: made.o.snapshot().approvals[0].id }
  }

  it('waits on the item with the words and survives a save', async () => {
    const { o, saved } = await waiting()
    expect(o.snapshot().approvals[0].design).toBe(design)
    expect((saved[saved.length - 1] as OfficeState).approvals[0].design).toBe(design)
  })

  it('can be taken off while the item waits, and only then', async () => {
    const { o, id } = await waiting()
    expect(o.removeDesign('no-such-approval')).toBe(false)
    expect(o.removeDesign(id)).toBe(true)
    expect(o.snapshot().approvals[0]).not.toHaveProperty('design')
    expect(o.snapshot().approvals[0].content).toBe('We shipped.')
    expect(o.removeDesign(id)).toBe(false)
  })

  it('is marked as the agent\'s own once it has been made into the file that goes out', async () => {
    const { o, id } = await waiting()
    const made = { kind: 'image', mime: 'image/png', name: 'Picture by Sol for LinkedIn post.png', size: 4321, designed: true } as const
    expect(o.setApprovalMedia(id, made)).toBe(true)
    expect(o.snapshot().approvals[0].media).toEqual(made)
  })

  // The stand-in account in these tests only sends emails, so the two sending cases go out as one.
  const sendable = { ...post, channel: 'Email', destination: 'jo@example.com' }

  it('is dropped from the saved state once the post is out', async () => {
    const { o, id } = await waiting({ approval: sendable, deliver: () => 'Posted on LinkedIn' })
    o.decideApproval(id, true)
    await flush()
    expect(o.snapshot().approvals[0].delivery?.state).toBe('sent')
    expect(o.snapshot().approvals[0]).not.toHaveProperty('design')
  })

  it('is kept when sending fails, and when the post was only copied', async () => {
    const failed = await waiting({ approval: sendable, deliver: () => new Error('No internet') })
    failed.o.decideApproval(failed.id, true)
    await flush()
    expect(failed.o.snapshot().approvals[0].delivery?.state).toBe('failed')
    expect(failed.o.snapshot().approvals[0].design).toBe(design)

    const copied = await waiting()
    copied.o.decideApproval(copied.id, true)
    await flush()
    expect(copied.o.snapshot().approvals[0].status).toBe('approved')
    expect(copied.o.snapshot().approvals[0].design).toBe(design)
  })

  it('is dropped when the post is turned down', async () => {
    const { o, id } = await waiting()
    o.decideApproval(id, false)
    expect(o.snapshot().approvals[0]).not.toHaveProperty('design')
  })
})

describe("the team's memory", () => {
  const remember = (run: { mock: { calls: unknown[][] } }, text: string, about: 'everyone' | 'me' = 'everyone') =>
    (run.mock.calls.at(-1)![4] as RunCallbacks).onRemember!(text, about)
  const given = (run: { mock: { calls: unknown[][] } }) => (run.mock.calls.at(-1)![3] as { notes: { text: string }[] }).notes.map((n) => n.text)

  it('keeps what the user types straight away, tidied, and saves it', () => {
    const { o, saved } = setup()
    expect(o.addNote('  My brand colours are\n dark green and cream. ', 'everyone')).toEqual({ outcome: 'kept' })
    expect(o.snapshot().notes).toMatchObject([{ text: 'My brand colours are dark green and cream.', about: 'everyone', from: 'user', status: 'kept' }])
    expect((saved[saved.length - 1] as OfficeState).notes).toHaveLength(1)
  })

  it('turns away an empty note, a secret, a made-up audience and a repeat', () => {
    const { o } = setup()
    expect(o.addNote('   ', 'everyone')).toHaveProperty('problem')
    expect(o.addNote('The password is hunter2', 'everyone')).toHaveProperty('problem')
    expect(o.addNote('Hello', 'nobody')).toHaveProperty('problem')
    expect(o.addNote('Never use hashtags.', 'everyone')).toEqual({ outcome: 'kept' })
    expect(o.addNote('never use hashtags', 'everyone')).toEqual({ outcome: 'known' })
    expect(o.addNote('Never use hashtags.', 'social')).toEqual({ outcome: 'kept' })
    expect(o.snapshot().notes).toHaveLength(2)
  })

  it('gives an agent the notes for everyone and its own when it starts a task', () => {
    const { o, run } = setup()
    o.addNote('We help clinics take bookings on WhatsApp.', 'everyone')
    o.addNote('At most three hashtags.', 'social')
    o.addNote('Sign emails off with Linda.', 'outreach')
    o.createTask({ title: 'Draft a post', brief: '', assignee: 'social', tags: [] })
    expect(given(run)).toEqual(['We help clinics take bookings on WhatsApp.', 'At most three hashtags.'])
  })

  it("holds an agent's note for the user's OK, and only then gives it to the team", async () => {
    const { o, run, release } = setup()
    const task = o.createTask({ title: 'Draft a post', brief: 'Never use hashtags.', assignee: 'social', tags: [] })
    expect(remember(run, 'Never use hashtags on LinkedIn.')).toEqual({ outcome: 'suggested' })
    expect(remember(run, 'never use hashtags on linkedin')).toEqual({ outcome: 'known' })
    expect(remember(run, 'The password is hunter2')).toHaveProperty('problem')
    const [note] = o.snapshot().notes
    expect(note).toMatchObject({ about: 'everyone', from: 'social', status: 'suggested', taskId: task.id })
    release()
    await flush()

    // Not OK'd yet, so the next task doesn't get it.
    o.createTask({ title: 'Another post', brief: '', assignee: 'social', tags: [] })
    expect(given(run)).toEqual([])
    await flush()

    o.keepNote(note.id)
    expect(o.snapshot().notes[0].status).toBe('kept')
    o.createTask({ title: 'Research', brief: '', assignee: 'research', tags: [] })
    expect(given(run)).toEqual(['Never use hashtags on LinkedIn.'])
  })

  it('files a note marked as only for the agent under that agent', () => {
    const { o, run } = setup()
    o.createTask({ title: 'Draft a post', brief: '', assignee: 'social', tags: [] })
    remember(run, 'Open LinkedIn posts with a question.', 'me')
    expect(o.snapshot().notes[0]).toMatchObject({ about: 'social', from: 'social' })
  })

  it("keeps an agent's note straight away when the user has chosen that", () => {
    const { o, run } = setup()
    o.updateSettings({ memoryMode: 'keep' })
    o.createTask({ title: 'Draft a post', brief: '', assignee: 'social', tags: [] })
    expect(remember(run, 'Never use hashtags on LinkedIn.')).toEqual({ outcome: 'kept' })
    expect(o.snapshot().notes[0].status).toBe('kept')
    // Anything other than the two choices falls back to asking.
    o.updateSettings({ memoryMode: 'whatever' as never })
    expect(o.snapshot().settings.memoryMode).toBe('ask')
  })

  it('forgets a note, kept or waiting, and ignores ids it does not know', () => {
    const { o } = setup()
    o.addNote('One.', 'everyone')
    o.addNote('Two.', 'everyone')
    const [one] = o.snapshot().notes
    o.forgetNote('no-such-note')
    o.keepNote('no-such-note')
    o.forgetNote(one.id)
    expect(o.snapshot().notes.map((n) => n.text)).toEqual(['Two.'])
  })

  it('stops taking notes when the memory is full', () => {
    const { o } = setup()
    for (let i = 0; i < 100; i++) expect(o.addNote(`Fact number ${i}.`, 'everyone')).toEqual({ outcome: 'kept' })
    expect(o.addNote('One too many.', 'everyone')).toEqual({ problem: expect.stringMatching(/full at 100 notes/) })
  })

  it('opens a file saved before memory existed, and brings saved notes back', () => {
    expect(setup().o.snapshot().notes).toEqual([])
    const kept = { id: 'n1', text: 'Kept from last time.', about: 'everyone', from: 'user', status: 'kept', createdAt: 1 } as const
    expect(setup({ state: { notes: [kept] } }).o.snapshot().notes).toEqual([kept])
  })
})

describe("work on Anthropic's cloud", () => {
  const hooks = (run: ReturnType<typeof setup>['run'], call = 0) => (run.mock.calls[call][4] as RunCallbacks).cloud!
  const settingsOf = (run: ReturnType<typeof setup>['run']) => run.mock.calls[0][3] as { runsOn?: string; cloudCap?: number }
  const last = (saved: unknown[]) => saved[saved.length - 1] as OfficeState

  it('tells the run where the team works and the most a task can spend', () => {
    const { o, run } = setup()
    o.updateSettings({ runsOn: 'cloud', cloudCap: 10 })
    o.createTask({ title: 'Look into this', brief: '', assignee: 'research', tags: [] })
    expect(settingsOf(run)).toMatchObject({ runsOn: 'cloud', cloudCap: 10 })
  })

  it("keeps the two settings to the choices there are", () => {
    const { o } = setup()
    o.updateSettings({ runsOn: 'the moon' as never, cloudCap: 7 })
    expect(o.snapshot().settings).toMatchObject({ runsOn: 'computer', cloudCap: 5 })
    o.updateSettings({ runsOn: 'cloud', cloudCap: 0 })
    expect(o.snapshot().settings).toMatchObject({ runsOn: 'cloud', cloudCap: 0 })
  })

  it("saves what was set up on Anthropic's side, and hands it to the next run", () => {
    const { o, run, saved } = setup()
    expect(last(saved)?.cloud).toBeUndefined()
    o.createTask({ title: 'One', brief: '', assignee: 'research', tags: [] })
    expect(hooks(run).setup()).toEqual({ agents: {} })
    hooks(run).saveSetup({ environmentId: 'env_1', agents: { research: 'agent_1' } })
    expect(last(saved).cloud).toEqual({ environmentId: 'env_1', agents: { research: 'agent_1' } })
    o.createTask({ title: 'Two', brief: '', assignee: 'roaster', tags: [] })
    const given = hooks(run, 1).setup()
    expect(given).toEqual({ environmentId: 'env_1', agents: { research: 'agent_1' } })
    // A copy, so a run that changes its mind halfway doesn't change what's saved.
    given.agents.roaster = 'agent_2'
    expect(hooks(run, 1).setup().agents).toEqual({ research: 'agent_1' })
    // And it comes back after a restart.
    const reopened = setup({ state: last(saved) })
    reopened.o.createTask({ title: 'Three', brief: '', assignee: 'research', tags: [] })
    expect(hooks(reopened.run).setup().environmentId).toBe('env_1')
  })

  it('notes on the task where its work is, and clears the note when the work is over', () => {
    const { o, run, saved } = setup()
    const task = o.createTask({ title: 'One', brief: '', assignee: 'research', tags: [] })
    const before = o.snapshot().tasks[0].updatedAt
    hooks(run).saveRun({ sessionId: 'sesn_1', handled: ['call_1'], queued: 1 })
    expect(o.snapshot().tasks[0]).toMatchObject({ id: task.id, cloud: { sessionId: 'sesn_1', handled: ['call_1'], queued: 1 }, updatedAt: before })
    expect(last(saved).tasks[0].cloud?.sessionId).toBe('sesn_1')
    hooks(run).saveRun(null)
    expect('cloud' in o.snapshot().tasks[0]).toBe(false)
    expect('cloud' in last(saved).tasks[0]).toBe(false)
  })

  it('leaves the work running when the app closes, and the same agent goes back to it next time', async () => {
    const { DETACH, Detached } = await import('../src/main/detach')
    const saved: OfficeState[] = []
    const run = vi.fn(
      (_k: string, _a: unknown, _t: Task, _s: unknown, cb: RunCallbacks, signal: AbortSignal) =>
        new Promise<{ output: string; approvalsRequested: number }>((_, reject) => {
          cb.cloud!.saveRun({ sessionId: 'sesn_1', handled: [], queued: 0 })
          signal.addEventListener('abort', () => reject(signal.reason === DETACH ? new Detached() : new Error('Stopped.')))
        })
    )
    const o = new Orchestrator({
      agents: AGENTS,
      load: () => ({ tasks: [], approvals: [], settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: true, searchLimit: 20, blogRules: '', runsOn: 'cloud' } }),
      save: (s) => saved.push(structuredClone(s)),
      getApiKey: () => 'test-key',
      run,
      onChange: () => {}
    })
    // Unassigned, so only the note on the task says who was working on it.
    o.createTask({ title: 'Find ten leads', brief: '', assignee: null, tags: ['leads'] })
    const worker = o.snapshot().tasks[0].workedBy
    expect(worker).toBeTruthy()
    o.stopAll()
    await flush()
    const left = last(saved).tasks[0]
    expect(left).toMatchObject({ status: 'in-progress', workedBy: worker, cloud: { sessionId: 'sesn_1' } })
    expect(left.error).toBeUndefined()

    const reopened = setup({ state: last(saved) })
    reopened.o.schedule()
    expect(reopened.run).toHaveBeenCalledOnce()
    const [, agent, task] = reopened.run.mock.calls[0] as unknown as [string, { id: string }, Task]
    expect(agent.id).toBe(worker)
    expect(task.cloud?.sessionId).toBe('sesn_1')
    const log = reopened.o.snapshot().agents.find((a) => a.id === worker)!.log
    expect(log.map((l) => l.text)).toContain(`Went back to "Find ten leads" on Anthropic's cloud`)
  })

  it("goes back to the same work, not the start, when a task the app lost touch with is tried again", async () => {
    const { o, run, release } = setup({ fail: true })
    const task = o.createTask({ title: 'One', brief: '', assignee: null, tags: ['research'] })
    o.updateSettings({ autopilot: true })
    const worker = o.snapshot().tasks[0].workedBy
    hooks(run).saveRun({ sessionId: 'sesn_1', handled: [], queued: 0 })
    release()
    await flush()
    expect(o.snapshot().tasks[0]).toMatchObject({ status: 'failed', cloud: { sessionId: 'sesn_1' } })
    o.retryTask(task.id)
    expect(run).toHaveBeenCalledTimes(2)
    const [, agent, again] = run.mock.calls[1] as unknown as [string, { id: string }, Task]
    expect(agent.id).toBe(worker)
    expect(again.cloud?.sessionId).toBe('sesn_1')
  })
})

describe('Stopping a task', () => {
  /** An office whose agents write a little and then carry on until they're told to stop. */
  function office(written = 'Half a draft') {
    const run = vi.fn(
      (_k: string, _a: unknown, _t: unknown, _s: unknown, cb: RunCallbacks, signal: AbortSignal) =>
        new Promise<{ output: string; approvalsRequested: number }>((_done, reject) => {
          if (written) cb.onText(written)
          signal.addEventListener('abort', () => reject(new Error('Stopped.')))
        })
    )
    const o = new Orchestrator({
      agents: AGENTS,
      load: () => ({
        tasks: [],
        approvals: [],
        settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: false, searchLimit: 20, blogRules: '' }
      }),
      save: () => {},
      getApiKey: () => 'test-key',
      run,
      onChange: () => {}
    })
    return { o, run }
  }
  const rae = (o: Orchestrator) => o.snapshot().agents.find((a) => a.id === 'research')!

  it('keeps the task on the board with what was written so far', async () => {
    const { o } = office()
    const task = o.createTask({ title: 'Look into it', brief: '', assignee: 'research', tags: [] })
    expect(o.snapshot().tasks[0].status).toBe('in-progress')

    o.stopTask(task.id)
    await flush()

    const stopped = o.snapshot().tasks[0]
    expect(stopped.status).toBe('failed')
    expect(stopped.error).toMatch(/You stopped this/)
    expect(stopped.output).toBe('Half a draft')
    expect(rae(o).taskId).toBeNull()
    expect(rae(o).status).toBe('Having a coffee')
    expect(rae(o).log.at(-1)?.text).toBe('Stopped "Look into it" when you asked')
  })

  it("doesn't start the work again by itself, and Try again starts it over", async () => {
    const { o, run } = office()
    const task = o.createTask({ title: 'Look into it', brief: '', assignee: 'research', tags: [] })
    o.stopTask(task.id)
    await flush()
    expect(run).toHaveBeenCalledOnce()

    o.retryTask(task.id)
    expect(run).toHaveBeenCalledTimes(2)
    expect(o.snapshot().tasks[0].status).toBe('in-progress')
  })

  it('frees the agent for the next task', async () => {
    const { o, run } = office()
    const first = o.createTask({ title: 'First', brief: '', assignee: 'research', tags: [] })
    o.createTask({ title: 'Second', brief: '', assignee: 'research', tags: [] })
    expect(run).toHaveBeenCalledOnce()

    o.stopTask(first.id)
    await flush()

    expect(run).toHaveBeenCalledTimes(2)
    expect(o.snapshot().tasks.find((t) => t.title === 'Second')?.status).toBe('in-progress')
  })

  it("keeps a finished task's earlier work when it's a follow-up that's stopped", async () => {
    const { o } = office('A new answer, half')
    const task = o.createTask({ title: 'Look into it', brief: '', assignee: 'research', tags: [] })
    o.stopTask(task.id)
    await flush()
    // Make it a finished task with a follow-up under way, as the board would have it.
    const done = { ...o.snapshot().tasks[0], status: 'done' as const, output: 'The first answer', error: undefined }
    const again = new Orchestrator({
      agents: AGENTS,
      load: () => ({
        tasks: [done],
        approvals: [],
        settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: false, searchLimit: 20, blogRules: '' }
      }),
      save: () => {},
      getApiKey: () => 'test-key',
      run: (_k, _a, _t, _s, cb, signal) =>
        new Promise((_d, reject) => {
          cb.onText('A new answer, half')
          signal.addEventListener('abort', () => reject(new Error('Stopped.')))
        }),
      onChange: () => {}
    })
    expect(again.followUpTask(done.id, 'Make it shorter')).toBe(true)
    again.stopTask(done.id)
    await flush()
    const after = again.snapshot().tasks[0]
    expect(after.output).toBe('The first answer')
    expect(after.status).toBe('failed')
  })

  it('does nothing to a task nobody is working on', () => {
    const { o } = office()
    o.stopTask('no-such-task')
    expect(o.snapshot().tasks).toEqual([])
  })
})

describe('Clearing finished tasks', () => {
  it('takes done tasks off the board and leaves everything else', async () => {
    const { o, release } = setup({ requestApproval: false })
    o.createTask({ title: 'Finished', brief: '', assignee: 'research', tags: [] })
    release()
    await flush()
    o.createTask({ title: 'Nobody has this yet', brief: '', assignee: null, tags: [] })
    expect(o.snapshot().tasks.map((t) => t.status).sort()).toEqual(['backlog', 'done'])

    expect(o.clearFinished()).toBe(1)
    expect(o.snapshot().tasks.map((t) => t.title)).toEqual(['Nobody has this yet'])
    expect(o.clearFinished()).toBe(0)
  })

  it("keeps a task that's waiting for an OK, one that failed and one with a follow-up still owed", async () => {
    const waiting = setup({ requestApproval: true })
    waiting.o.createTask({ title: 'Post', brief: '', assignee: 'social', tags: [] })
    waiting.release()
    await flush()
    expect(waiting.o.snapshot().tasks[0].status).toBe('awaiting-approval')
    expect(waiting.o.clearFinished()).toBe(0)
    expect(waiting.o.snapshot().approvals).toHaveLength(1)

    const failed = setup({ fail: true })
    failed.o.createTask({ title: 'Breaks', brief: '', assignee: 'research', tags: [] })
    failed.release()
    await flush()
    expect(failed.o.clearFinished()).toBe(0)

    const done = { id: 't1', title: 'Asked again', brief: '', assignee: 'research', tags: [], status: 'done', output: 'First', workedBy: 'research', createdAt: 1, updatedAt: 1, followUps: [{ ask: 'More', reply: '', askedAt: 2 }] } as unknown as Task
    const owed = setup({ state: { tasks: [done] } })
    expect(owed.o.clearFinished()).toBe(0)
  })

  it('leaves leads and decided approvals that came from a cleared task', async () => {
    const { o, release } = setup({ requestApproval: true, leads: [{ name: 'Ada', company: 'Ada & Co', role: 'Founder', email: '', website: 'https://ada.example', source: 'https://ada.example/about', fit: 'Fits' }] })
    o.createTask({ title: 'Find and post', brief: '', assignee: 'leadgen', tags: [] })
    release()
    await flush()
    o.decideApproval(o.snapshot().approvals[0].id, false)
    await flush()
    expect(o.snapshot().tasks[0].status).toBe('done')
    expect(o.clearFinished()).toBe(1)
    expect(o.snapshot().leads).toHaveLength(1)
    expect(o.snapshot().approvals).toHaveLength(1)
  })
})
