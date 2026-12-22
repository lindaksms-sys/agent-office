import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import {
  CloudFailure,
  ENVIRONMENT_NAME,
  LostTouch,
  runCloudTask,
  type CloudApi,
  type CloudEvent,
  type CloudSend,
  type CloudSetup,
  type NewSession
} from '../src/main/cloud'
import { DETACH, Detached } from '../src/main/detach'
import { READY_CHECK, READY_NOTE, type RunCallbacks } from '../src/main/runner'
import { AGENTS } from '../src/shared/agents'
import { taskAsOneMessage } from '../src/shared/tasks'
import type { CloudRun, Task } from '../src/shared/types'

const agentCalled = (id: string) => AGENTS.find((a) => a.id === id)!
const RAE = agentCalled('research')
const SOL = agentCalled('social')
const LEO = agentCalled('leadgen')

const SETTINGS = { model: 'claude-opus-5-5', effort: 'medium' as const, searchLimit: 20, cloudCap: 5, blogRules: '', notes: [] }

function task(patch: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Launch week post',
    brief: 'Write a LinkedIn post about launch week.',
    assignee: 'social',
    workedBy: 'social',
    tags: [],
    status: 'in-progress',
    output: '',
    followUps: [],
    createdAt: 1,
    updatedAt: 1,
    ...patch
  }
}

/** A line that delivers events as they're pushed, and can be cut or closed from the test. */
class Line implements AsyncIterable<CloudEvent> {
  private queue: (CloudEvent | Error | null)[] = []
  private wake: (() => void) | null = null
  constructor(private signal?: AbortSignal) {
    signal?.addEventListener('abort', () => this.put(new Anthropic.APIUserAbortError()))
  }
  put(item: CloudEvent | Error | null): void {
    this.queue.push(item)
    this.wake?.()
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<CloudEvent> {
    for (;;) {
      while (this.queue.length === 0) await new Promise<void>((r) => (this.wake = r))
      const item = this.queue.shift()!
      if (item === null) return
      if (item instanceof Error) throw item
      yield item
    }
  }
}

/** A stand-in for Anthropic's hosted agents: one session whose events the test writes. */
class FakeCloud implements CloudApi {
  environments = new Map<string, string>()
  agents = new Map<string, string>()
  made: string[] = []
  sessions: NewSession[] = []
  /** Everything that has happened in the session, as its history would return it. */
  events: CloudEvent[] = []
  sent: CloudSend[][] = []
  lines: Line[] = []
  exists = true
  private n = 0
  /** What the session does when the app sends it something. */
  react: (events: CloudSend[], cloud: FakeCloud) => void = () => {}
  /** What the session does once someone is listening. Runs for each new line. */
  onListen: (cloud: FakeCloud, line: number) => void = () => {}
  /** Thrown by the next attempts to create a session. */
  failCreate: Error[] = []

  id(prefix = 'sevt'): string {
    return `${prefix}_${++this.n}`
  }
  /** Something happens in the session: it joins the history and goes down every open line. */
  happen(type: string, fields: Record<string, unknown> = {}): string {
    const event: CloudEvent = { id: this.id(), type, ...fields }
    this.events.push(event)
    for (const line of this.lines) line.put(event)
    return event.id
  }
  says(text: string): string {
    return this.happen('agent.message', { content: [{ type: 'text', text }] })
  }
  calls(name: string, input: Record<string, unknown>): string {
    const id = this.happen('agent.custom_tool_use', { name, input })
    this.happen('session.status_idle', { stop_reason: { type: 'requires_action', event_ids: [id] } })
    return id
  }
  idle(reason = 'end_turn'): string {
    return this.happen('session.status_idle', { stop_reason: { type: reason } })
  }

  async findEnvironment(name: string) {
    return this.environments.get(name) ?? null
  }
  async createEnvironment(name: string) {
    await Promise.resolve()
    const id = this.id('env')
    this.environments.set(name, id)
    this.made.push(`environment ${name}`)
    return id
  }
  async findAgent(name: string) {
    return this.agents.get(name) ?? null
  }
  async createAgent(name: string) {
    const id = this.id('agent')
    this.agents.set(name, id)
    this.made.push(`agent ${name}`)
    return id
  }
  async createSession(session: NewSession) {
    const fail = this.failCreate.shift()
    if (fail) throw fail
    this.sessions.push(session)
    this.happen('user.message', { content: [{ type: 'text', text: session.message }] })
    this.happen('session.status_running')
    return 'sesn_1'
  }
  async sessionExists() {
    return this.exists
  }
  async *history(): AsyncGenerator<CloudEvent> {
    for (const event of [...this.events]) yield event
  }
  async stream(_id: string, signal?: AbortSignal) {
    const line = new Line(signal)
    this.lines.push(line)
    // The session carries on a moment after someone starts listening, once the history has been read.
    const number = this.lines.length
    setTimeout(() => this.onListen(this, number), 0)
    return line
  }
  async send(_id: string, events: CloudSend[]) {
    this.sent.push(events)
    for (const event of events) {
      if (event.type === 'user.message') this.happen('user.message', { content: [{ type: 'text', text: event.text }] })
      if (event.type === 'user.custom_tool_result') this.happen('user.custom_tool_result', { custom_tool_use_id: event.id })
      if (event.type === 'user.tool_confirmation') this.happen('user.tool_confirmation', { tool_use_id: event.id })
    }
    this.react(events, this)
  }
}

const notFound = () => new Anthropic.NotFoundError(404, undefined, 'Not found', new Headers())
const dropped = () => new Anthropic.APIConnectionError({ message: 'socket hang up' })

function office(start: { setup?: CloudSetup } = {}) {
  const shown: string[] = []
  const statuses: string[] = []
  const approvals: { channel: string; content: string; design?: string }[] = []
  const leads: string[] = []
  const notes: string[] = []
  const runs: (CloudRun | null)[] = []
  let setup: CloudSetup = start.setup ?? { agents: {} }
  const cb: RunCallbacks = {
    onStatus: (_activity, status) => void statuses.push(status),
    onText: (delta) => void shown.push(delta),
    onApprovalRequest: (req) => {
      approvals.push(req)
      return `approval-${approvals.length}`
    },
    onSaveLead: (lead) => {
      leads.push(lead.company)
      return { saved: true, total: leads.length }
    },
    getLeads: () => [],
    onRemember: (note) => {
      notes.push(note)
      return { outcome: 'suggested' }
    },
    cloud: {
      setup: () => setup,
      saveSetup: (next) => void (setup = next),
      saveRun: (run) => void runs.push(run)
    }
  }
  return { cb, shown, statuses, approvals, leads, notes, runs, setup: () => setup }
}

const noWait = async () => {}
const go = (cloud: FakeCloud, agent = SOL, t = task(), o = office(), signal?: AbortSignal) =>
  runCloudTask('key', agent, t, SETTINGS, o.cb, signal, () => cloud, noWait)

const POST = { channel: 'LinkedIn post', destination: 'Feed', content: 'We launched.', reason: 'Launch week', picture: '' }

describe('a task on Anthropic\'s cloud', () => {
  it('sets up once, starts a session with the brief and returns what the agent wrote', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => {
      c.happen('agent.thinking')
      c.happen('agent.tool_use', { name: 'web_search', evaluated_permission: 'allow' })
      c.says('Here is what I found.')
      c.says('And a second part.')
      c.idle()
    }
    const o = office()
    const t = task({ assignee: 'research', workedBy: 'research', title: 'Competitors', brief: 'Who are they?' })
    const result = await go(cloud, RAE, t, o)

    expect(result).toEqual({ output: 'Here is what I found.\n\nAnd a second part.', approvalsRequested: 0 })
    expect(o.shown.join('')).toBe('Here is what I found.\n\nAnd a second part.')
    expect(o.statuses).toEqual(["Starting up on Anthropic's cloud", 'Thinking', 'Searching the web', 'Writing', 'Writing'])
    expect(cloud.made).toEqual([`environment ${ENVIRONMENT_NAME}`, 'agent Agent Office: Rae'])

    const session = cloud.sessions[0]
    expect(session).toMatchObject({ title: 'Competitors', model: 'claude-opus-5-5', effort: 'medium', webSearch: true, capDollars: 5 })
    expect(session.message).toBe(taskAsOneMessage(t))
    expect(session.system).toContain(RAE.systemPrompt)
    expect(session.system).toContain('up to 20 web searches')
    expect(session.tools.map((tool) => tool.name)).toEqual(['request_approval', 'remember'])
    expect(session.metadata).toEqual({ app: 'agent-office', agent: 'research', task: 'task-1' })

    // Where the work lives is noted as soon as there's a session, and forgotten once it's finished.
    expect(o.runs).toEqual([{ sessionId: 'sesn_1', handled: [], queued: 0 }, null])
    expect(o.setup()).toEqual({ environmentId: cloud.environments.get(ENVIRONMENT_NAME), agents: { research: cloud.agents.get('Agent Office: Rae') } })
  })

  it('gives each agent only the tools it has on this computer', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => void c.idle()
    await go(cloud, LEO, task({ assignee: 'leadgen' }))
    await go(cloud, SOL)
    expect(cloud.sessions[0].tools.map((tool) => tool.name)).toEqual(['request_approval', 'list_leads', 'save_lead', 'remember'])
    expect(cloud.sessions[1].tools.map((tool) => tool.name)).toEqual(['request_approval', 'request_threads_batch', 'remember'])
    expect(cloud.sessions[1].tools[0].input_schema.required).toContain('picture')
    expect(cloud.sessions[1].webSearch).toBe(!!SOL.webSearch)
  })

  it('tells the agent to leave the tools the app answers to the end, and gives it the leads list up front', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => void c.idle()
    const o = office()
    o.cb.getLeads = () => [
      { id: 'l1', name: 'Ada Stone', company: 'Stone & Co', role: 'Founder', email: 'ada@stone.example', website: '', source: '', fit: 'Runs a shop', status: 'new', foundBy: 'leadgen', createdAt: 1 }
    ] as never
    await go(cloud, LEO, task({ assignee: 'leadgen' }), o)
    await go(cloud, RAE, task({ assignee: 'research' }))
    const [leo, rae] = cloud.sessions.map((session) => session.system)
    expect(leo).toMatch(/<working_away>[\s\S]*wait(s)? until the app is open again: request_approval, list_leads, save_lead, remember\./)
    expect(leo).toContain('Stone & Co')
    expect(leo.trimEnd().endsWith('</working_away>')).toBe(true)
    expect(rae).toContain('request_approval, remember.')
    expect(rae).not.toContain('leads list')
  })

  it('uses what it set up before, and what another copy of the app set up', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => void c.idle()
    const o = office()
    await go(cloud, RAE, task(), o)
    await go(cloud, RAE, task(), o)
    expect(cloud.made).toHaveLength(2)

    // A fresh install with the same Anthropic account finds them by name.
    const fresh = office()
    await go(cloud, RAE, task(), fresh)
    expect(cloud.made).toHaveLength(2)
    expect(fresh.setup().agents.research).toBe(cloud.agents.get('Agent Office: Rae'))
  })

  it('makes one environment when two agents start together', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => void c.idle()
    const o = office()
    await Promise.all([go(cloud, RAE, task({ id: 'a' }), o), go(cloud, SOL, task({ id: 'b' }), o)])
    expect(cloud.made.filter((m) => m.startsWith('environment'))).toHaveLength(1)
    expect(Object.keys(o.setup().agents).sort()).toEqual(['research', 'social'])
  })

  it('sets up again when what it had belongs to another key', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => void c.idle()
    cloud.failCreate = [notFound()]
    const o = office({ setup: { environmentId: 'env_old', agents: { social: 'agent_old' } } })
    await go(cloud, SOL, task(), o)
    expect(cloud.sessions).toHaveLength(1)
    expect(cloud.sessions[0].environmentId).toBe(cloud.environments.get(ENVIRONMENT_NAME))
    expect(o.setup().agents.social).toBe(cloud.agents.get('Agent Office: Sol'))
  })

  it("puts a post in Approvals and tells the agent it hasn't been sent", async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => void c.calls('request_approval', POST)
    cloud.react = (events, c) => {
      if (events[0].type !== 'user.custom_tool_result') return
      c.happen('session.status_running')
      c.says('Your post is waiting for approval.')
      c.idle()
    }
    const o = office()
    const result = await go(cloud, SOL, task(), o)

    expect(o.approvals).toEqual([{ channel: 'LinkedIn post', destination: 'Feed', content: 'We launched.', reason: 'Launch week' }])
    expect(cloud.sent).toHaveLength(1)
    expect(cloud.sent[0][0]).toMatchObject({ type: 'user.custom_tool_result' })
    expect((cloud.sent[0][0] as { text: string }).text).toMatch(/Queued for the user's approval \(id approval-1\).*NOT been sent/)
    expect(result).toEqual({ output: 'Your post is waiting for approval.', approvalsRequested: 1 })
    // The call is noted as done before the agent hears back.
    expect(o.runs[1]).toMatchObject({ sessionId: 'sesn_1', queued: 1 })
    expect(o.runs[1]!.handled).toHaveLength(1)
    expect(o.statuses).toContain('Preparing something for your approval')
  })

  it('saves leads and notes through the app, and sends back a mistake as a mistake', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => {
      c.happen('agent.custom_tool_use', { name: 'save_lead', input: { name: '', company: 'Acme', role: '', email: '', website: 'https://acme.test', source: 'https://acme.test/about', fit: 'Fits.' } })
      c.happen('agent.custom_tool_use', { name: 'remember', input: { note: 'Never use emojis.', applies_to: 'everyone' } })
      c.calls('save_lead', { company: 'No source' })
    }
    // Each call is answered as it arrives. The session finishes once it has heard back on all three.
    cloud.react = (_events, c) => {
      if (c.sent.length === 3) c.idle()
    }
    const o = office()
    await go(cloud, LEO, task({ assignee: 'leadgen' }), o)
    expect(o.leads).toEqual(['Acme'])
    expect(o.notes).toEqual(['Never use emojis.'])
    const replies = cloud.sent.flat() as { text: string; isError?: boolean }[]
    expect(replies).toHaveLength(3)
    expect(replies[0].text).toMatch(/Saved\. The list now has 1 leads/)
    expect(replies[1].text).toMatch(/user will be asked whether to keep it/)
    expect(replies[2].isError).toBe(true)
  })

  it("asks once when an agent that sends things out finishes with nothing in Approvals, and hides the answer", async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => {
      c.says('Here is the post: We launched.')
      c.idle()
    }
    cloud.react = (events, c) => {
      if (events[0].type === 'user.message') c.calls('request_approval', POST)
      else {
        c.says('Queued it.')
        c.idle()
      }
    }
    const o = office()
    const result = await go(cloud, SOL, task(), o)
    expect(cloud.sent[0]).toEqual([{ type: 'user.message', text: READY_CHECK }])
    expect(o.approvals).toHaveLength(1)
    expect(result.output).toBe(`Here is the post: We launched.\n\n${READY_NOTE}`)
    expect(o.shown.join('')).not.toContain('Queued it.')
    expect(cloud.sent.filter((batch) => batch[0].type === 'user.message')).toHaveLength(1)
  })

  it("doesn't ask an agent that only writes for you", async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => {
      c.says('A report.')
      c.idle()
    }
    await go(cloud, RAE)
    expect(cloud.sent).toEqual([])
  })

  it('lets a held web search through and refuses anything else', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c) => {
      c.happen('agent.tool_use', { name: 'web_search', evaluated_permission: 'ask' })
      c.happen('agent.tool_use', { name: 'bash', evaluated_permission: 'ask' })
      c.idle('requires_action')
    }
    cloud.react = (_events, c) => {
      if (c.sent.length === 2) c.idle()
    }
    await go(cloud, RAE)
    expect(cloud.sent.flat()).toEqual([
      { type: 'user.tool_confirmation', id: cloud.events[2].id, allow: true },
      { type: 'user.tool_confirmation', id: cloud.events[3].id, allow: false }
    ])
  })
})

describe('work that carried on while the app was closed', () => {
  it('is read back in full and finished without doing anything twice', async () => {
    const cloud = new FakeCloud()
    // What the session did before and after the app closed.
    cloud.happen('user.message', { content: [{ type: 'text', text: 'Task: Launch week post' }] })
    cloud.says('Drafting.')
    const first = cloud.happen('agent.custom_tool_use', { name: 'request_approval', input: POST })
    cloud.happen('user.custom_tool_result', { custom_tool_use_id: first })
    cloud.says('First one queued.')
    // This one was carried out, but the app closed before the agent heard back.
    const second = cloud.calls('request_approval', { ...POST, content: 'Second post.' })
    cloud.react = (events, c) => {
      if (events[0].type !== 'user.custom_tool_result') return
      c.says('Both are waiting for your OK.')
      c.idle()
    }
    const o = office()
    const t = task({ cloud: { sessionId: 'sesn_1', handled: [first, second], queued: 2 } })
    const result = await go(cloud, SOL, t, o)

    expect(o.approvals).toEqual([])
    expect(cloud.sessions).toEqual([])
    expect(cloud.sent).toEqual([[{ type: 'user.custom_tool_result', id: second, text: 'Done. Carry on from here.' }]])
    expect(result).toEqual({ output: 'Drafting.\n\nFirst one queued.\n\nBoth are waiting for your OK.', approvalsRequested: 2 })
    expect(o.statuses[0]).toBe("Catching up with the work on Anthropic's cloud")
    expect(o.statuses).toContain("Picked the work back up from Anthropic's cloud")
    expect(o.runs).toEqual([null])
  })

  it('carries out what the agent asked for while nobody was there', async () => {
    const cloud = new FakeCloud()
    cloud.happen('user.message', { content: [{ type: 'text', text: 'Task' }] })
    cloud.says('Here is the post.')
    const waiting = cloud.calls('request_approval', POST)
    cloud.react = (_events, c) => void c.idle()
    const o = office()
    const result = await go(cloud, SOL, task({ cloud: { sessionId: 'sesn_1', handled: [], queued: 0 } }), o)
    expect(o.approvals).toHaveLength(1)
    expect(cloud.sent[0][0]).toMatchObject({ type: 'user.custom_tool_result', id: waiting })
    expect(result.approvalsRequested).toBe(1)
  })

  it("needs nothing more when it's already finished", async () => {
    const cloud = new FakeCloud()
    cloud.happen('user.message', { content: [{ type: 'text', text: 'Task' }] })
    cloud.says('All done while you were away.')
    cloud.idle()
    const result = await go(cloud, RAE, task({ cloud: { sessionId: 'sesn_1', handled: [], queued: 0 } }))
    expect(result.output).toBe('All done while you were away.')
    expect(cloud.sent).toEqual([])
  })

  it("remembers it had already asked about Approvals", async () => {
    const cloud = new FakeCloud()
    cloud.happen('user.message', { content: [{ type: 'text', text: 'Task' }] })
    cloud.says('Here is the post.')
    cloud.idle()
    cloud.happen('user.message', { content: [{ type: 'text', text: READY_CHECK }] })
    cloud.says('NOTHING')
    cloud.idle()
    const result = await go(cloud, SOL, task({ cloud: { sessionId: 'sesn_1', handled: [], queued: 0 } }))
    expect(result.output).toBe('Here is the post.')
    expect(cloud.sent).toEqual([])
  })

  it('starts again from the brief when the session is gone', async () => {
    const cloud = new FakeCloud()
    cloud.exists = false
    cloud.onListen = (c) => {
      c.says('Fresh start.')
      c.idle()
    }
    const o = office()
    const result = await go(cloud, RAE, task({ cloud: { sessionId: 'sesn_gone', handled: ['x'], queued: 1 } }), o)
    expect(cloud.sessions).toHaveLength(1)
    expect(result).toEqual({ output: 'Fresh start.', approvalsRequested: 0 })
    expect(o.runs).toEqual([null, { sessionId: 'sesn_1', handled: [], queued: 0 }, null])
  })
})

describe('when the line to the cloud drops', () => {
  it('reconnects, reads what it missed and shows nothing twice', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c, line) => {
      if (line === 1) {
        c.says('Part one.')
        c.lines[0].put(dropped())
        // This happens while nobody is listening.
        c.says('Part two.')
      } else {
        c.says('Part three.')
        c.idle()
      }
    }
    const o = office()
    const result = await go(cloud, RAE, task(), o)
    expect(result.output).toBe('Part one.\n\nPart two.\n\nPart three.')
    expect(o.shown.join('')).toBe('Part one.\n\nPart two.\n\nPart three.')
    expect(cloud.lines).toHaveLength(2)
  })

  it('gives up after a run of drops but keeps the session to go back to', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c, line) => void c.lines[line - 1].put(dropped())
    const o = office()
    await expect(go(cloud, RAE, task(), o)).rejects.toBeInstanceOf(LostTouch)
    expect(cloud.lines.length).toBe(7)
    expect(o.runs).toEqual([{ sessionId: 'sesn_1', handled: [], queued: 0 }])
  })

  it('treats a line that closes quietly as a drop', async () => {
    const cloud = new FakeCloud()
    cloud.onListen = (c, line) => {
      if (line === 1) c.lines[0].put(null)
      else {
        c.says('Done.')
        c.idle()
      }
    }
    expect((await go(cloud, RAE)).output).toBe('Done.')
  })
})

describe('stopping', () => {
  it("leaves the work running when the app closes", async () => {
    const cloud = new FakeCloud()
    const stop = new AbortController()
    cloud.onListen = (c) => {
      c.says('Working.')
      queueMicrotask(() => stop.abort(DETACH))
    }
    const o = office()
    await expect(go(cloud, RAE, task(), o, stop.signal)).rejects.toBeInstanceOf(Detached)
    expect(cloud.sent).toEqual([])
    expect(o.runs).toEqual([{ sessionId: 'sesn_1', handled: [], queued: 0 }])
  })

  it('stops the work on the cloud too when the task is deleted', async () => {
    const cloud = new FakeCloud()
    const stop = new AbortController()
    cloud.onListen = () => queueMicrotask(() => stop.abort())
    const o = office()
    await expect(go(cloud, RAE, task(), o, stop.signal)).rejects.toThrow('Stopped.')
    expect(cloud.sent).toEqual([[{ type: 'user.interrupt' }]])
    expect(o.runs[o.runs.length - 1]).toBeNull()
  })
})

describe('work that can\'t go on', () => {
  const ending = async (end: (c: FakeCloud) => void) => {
    const cloud = new FakeCloud()
    cloud.onListen = end
    const o = office()
    const error = await go(cloud, RAE, task(), o).then(
      () => null,
      (err: Error) => err
    )
    return { error, o }
  }

  it('says when the spending cap was reached', async () => {
    const { error, o } = await ending((c) => void c.idle('budget_reached'))
    expect(error).toBeInstanceOf(CloudFailure)
    expect(error!.message).toMatch(/spending cap of \$5/)
    expect(o.runs[o.runs.length - 1]).toBeNull()
  })

  it('says when Claude declined', async () => {
    const { error } = await ending((c) => void c.idle('refusal'))
    expect(error!.message).toBe('Claude declined this task. Try rewording the brief.')
  })

  it('passes on what went wrong when the session gives up', async () => {
    const { error } = await ending((c) => {
      c.happen('session.error', { error: { type: 'model_overloaded_error', message: 'The model is overloaded.' } })
      c.idle('retries_exhausted')
    })
    expect(error!.message).toBe('Claude ran into a problem: The model is overloaded.')
  })

  it('says when the session ended early', async () => {
    const { error, o } = await ending((c) => void c.happen('session.status_terminated'))
    expect(error!.message).toMatch(/stopped on Anthropic's cloud before it was finished/)
    expect(o.runs[o.runs.length - 1]).toBeNull()
  })

  it("explains a key that can't use the cloud, and keeps nothing half made", async () => {
    const cloud = new FakeCloud()
    cloud.failCreate = [new Anthropic.PermissionDeniedError(403, undefined, 'Forbidden', new Headers())]
    const o = office()
    await expect(go(cloud, RAE, task(), o)).rejects.toThrow(/isn't allowed to run agents on Anthropic's cloud/)
    expect(o.runs).toEqual([])
  })

  it("can't run without somewhere to keep its place", async () => {
    const o = office()
    delete o.cb.cloud
    await expect(go(new FakeCloud(), RAE, task(), o)).rejects.toBeInstanceOf(CloudFailure)
  })
})

describe('a task as one message', () => {
  it('is just the brief the first time', () => {
    expect(taskAsOneMessage(task())).toBe('Task: Launch week post\n\nWrite a LinkedIn post about launch week.')
  })

  it('carries the earlier work and every follow-up, ending on the one to answer', () => {
    const message = taskAsOneMessage(
      task({
        output: 'First draft.',
        followUps: [
          { ask: 'Shorter.', reply: 'Short draft.', askedAt: 2 },
          { ask: 'Add a question at the end.', reply: '', askedAt: 3 }
        ]
      })
    )
    expect(message).toContain('<task>\nTask: Launch week post')
    expect(message).toContain('<your_answer>\nFirst draft.\n</your_answer>')
    expect(message).toContain('<follow_up>\nFollow-up from the user:\n\nShorter.\n</follow_up>')
    expect(message).toContain('<your_answer>\nShort draft.\n</your_answer>')
    expect(message.endsWith('Follow-up from the user:\n\nAdd a question at the end.')).toBe(true)
    expect(message.match(/Add a question at the end\./g)).toHaveLength(1)
  })
})
