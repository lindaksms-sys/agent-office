import { randomUUID } from 'node:crypto'
import { matchAgentForTags } from '@shared/agents'
import { sameLead } from '@shared/leads'
import { canFollowUp, pendingFollowUp } from '@shared/tasks'
import type {
  AgentDefinition,
  AgentRuntimeState,
  AppSnapshot,
  Approval,
  Lead,
  LeadStatus,
  NewTaskInput,
  Settings,
  Task
} from '@shared/types'
import type { RunCallbacks, RunResult } from './runner'

/** Everything that's kept between runs of the app. */
export interface OfficeState {
  tasks: Task[]
  approvals: Approval[]
  /** Missing in files saved before the leads list existed. */
  leads?: Lead[]
  settings: Omit<Settings, 'hasApiKey'>
}

export interface OrchestratorDeps {
  agents: AgentDefinition[]
  load(): OfficeState
  save(state: OfficeState): void
  getApiKey(): string | null
  run(
    apiKey: string,
    agent: AgentDefinition,
    task: Task,
    settings: Pick<Settings, 'model' | 'effort' | 'searchLimit'>,
    cb: RunCallbacks,
    signal: AbortSignal
  ): Promise<RunResult>
  onChange(snap: AppSnapshot): void
  now?(): number
}

const LOG_LIMIT = 40

/**
 * Owns the task board, the approval queue and what each agent is doing.
 * Everything that changes goes through here so the renderer always gets one consistent snapshot.
 */
export class Orchestrator {
  private tasks: Task[]
  private approvals: Approval[]
  private leads: Lead[]
  private settings: Omit<Settings, 'hasApiKey'>
  private runtime = new Map<string, AgentRuntimeState>()
  private running = new Map<string, AbortController>()
  private emitTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private deps: OrchestratorDeps) {
    const state = deps.load()
    // Anything that was mid-flight when the app closed goes back on the board.
    // A follow-up stays with the agent who did the original work.
    this.tasks = state.tasks
      .map((t) => ({ ...t, followUps: t.followUps ?? [] }))
      .map((t) =>
        t.status === 'in-progress' ? { ...t, status: 'backlog', workedBy: pendingFollowUp(t) ? t.workedBy : null } : t
      )
    this.approvals = state.approvals
    this.leads = state.leads ?? []
    this.settings = state.settings
    for (const a of deps.agents) {
      this.runtime.set(a.id, { id: a.id, activity: 'resting', taskId: null, status: 'Having a coffee', liveOutput: '', log: [] })
    }
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  snapshot(): AppSnapshot {
    return {
      agents: [...this.runtime.values()].map((r) => ({ ...r, log: [...r.log] })),
      tasks: this.tasks.map((t) => ({ ...t })),
      approvals: this.approvals.map((a) => ({ ...a })),
      leads: this.leads.map((l) => ({ ...l })),
      settings: { ...this.settings, hasApiKey: !!this.deps.getApiKey() }
    }
  }

  private persist(): void {
    this.deps.save({ tasks: this.tasks, approvals: this.approvals, leads: this.leads, settings: this.settings })
  }

  /** Batches updates so streaming text doesn't flood the renderer. */
  private emit(immediate = false): void {
    if (immediate) {
      if (this.emitTimer) clearTimeout(this.emitTimer)
      this.emitTimer = null
      this.deps.onChange(this.snapshot())
      return
    }
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.deps.onChange(this.snapshot())
    }, 80)
  }

  private updateTask(id: string, patch: Partial<Task>): void {
    this.tasks = this.tasks.map((t) => (t.id === id ? { ...t, ...patch, updatedAt: this.now() } : t))
  }

  private setAgent(id: string, patch: Partial<AgentRuntimeState>, logLine?: string): void {
    const cur = this.runtime.get(id)
    if (!cur) return
    const log = logLine ? [...cur.log, { at: this.now(), text: logLine }].slice(-LOG_LIMIT) : cur.log
    this.runtime.set(id, { ...cur, ...patch, log })
  }

  createTask(input: NewTaskInput): Task {
    const task: Task = {
      id: randomUUID(),
      title: input.title.trim(),
      brief: input.brief.trim(),
      assignee: input.assignee,
      workedBy: null,
      tags: input.tags.map((t) => t.toLowerCase().trim()).filter(Boolean),
      status: 'backlog',
      output: '',
      followUps: [],
      createdAt: this.now(),
      updatedAt: this.now()
    }
    this.tasks = [...this.tasks, task]
    this.persist()
    this.emit(true)
    this.schedule()
    return task
  }

  deleteTask(id: string): void {
    this.running.get(id)?.abort()
    this.tasks = this.tasks.filter((t) => t.id !== id)
    this.approvals = this.approvals.filter((a) => a.taskId !== id || a.status !== 'pending')
    this.persist()
    this.emit(true)
  }

  retryTask(id: string): void {
    const task = this.tasks.find((t) => t.id === id)
    if (!task) return
    if (pendingFollowUp(task)) {
      // Only the follow-up failed, so keep the earlier work and have the same agent try it again.
      this.updateTask(id, { status: 'backlog', error: undefined })
    } else {
      this.updateTask(id, { status: 'backlog', error: undefined, output: '', followUps: [], workedBy: null })
    }
    this.persist()
    this.emit(true)
    this.schedule()
  }

  /**
   * Sends a finished task back to the agent who did it, with something more to do.
   * The agent sees the brief, what it wrote before and every earlier follow-up.
   */
  followUpTask(id: string, text: string): boolean {
    const ask = text.trim()
    const task = this.tasks.find((t) => t.id === id)
    if (!ask || !task || !canFollowUp(task)) return false
    this.updateTask(id, {
      status: 'backlog',
      error: undefined,
      followUps: [...task.followUps, { ask, reply: '', askedAt: this.now() }]
    })
    if (task.workedBy) this.setAgent(task.workedBy, {}, `You sent a follow-up on "${task.title}"`)
    this.persist()
    this.emit(true)
    this.schedule()
    return true
  }

  decideApproval(id: string, approve: boolean): void {
    const approval = this.approvals.find((a) => a.id === id)
    if (!approval || approval.status !== 'pending') return
    this.approvals = this.approvals.map((a) =>
      a.id === id ? { ...a, status: approve ? 'approved' : 'rejected', decidedAt: this.now() } : a
    )
    this.setAgent(
      approval.agentId,
      {},
      approve ? `You approved the ${approval.channel.toLowerCase()}` : `You turned down the ${approval.channel.toLowerCase()}`
    )
    // A task is done once every approval it raised has been decided.
    const stillPending = this.approvals.some((a) => a.taskId === approval.taskId && a.status === 'pending')
    const task = this.tasks.find((t) => t.id === approval.taskId)
    if (task && task.status === 'awaiting-approval' && !stillPending) {
      this.updateTask(task.id, { status: 'done' })
    }
    this.persist()
    this.emit(true)
  }

  setLeadStatus(id: string, status: LeadStatus): void {
    if (!this.leads.some((l) => l.id === id)) return
    this.leads = this.leads.map((l) => (l.id === id ? { ...l, status } : l))
    this.persist()
    this.emit(true)
  }

  deleteLead(id: string): void {
    this.leads = this.leads.filter((l) => l.id !== id)
    this.persist()
    this.emit(true)
  }

  updateSettings(patch: Partial<Omit<Settings, 'hasApiKey'>>): void {
    this.settings = { ...this.settings, ...patch }
    this.persist()
    this.emit(true)
    this.schedule()
  }

  /** Call after the API key changes. */
  refresh(): void {
    this.emit(true)
    this.schedule()
  }

  /**
   * Hands backlog tasks to free agents. Assigned tasks always go to their assignee.
   * Unassigned tasks are only picked up when autopilot is on and an agent's tags match.
   */
  schedule(): void {
    const apiKey = this.deps.getApiKey()
    if (!apiKey) return
    for (const task of this.tasks) {
      if (task.status !== 'backlog') continue
      let agent: AgentDefinition | null = null
      if (pendingFollowUp(task) && task.workedBy) {
        agent = this.deps.agents.find((a) => a.id === task.workedBy) ?? null
      } else if (task.assignee) {
        agent = this.deps.agents.find((a) => a.id === task.assignee) ?? null
      } else if (this.settings.autopilot) {
        const free = this.deps.agents.filter((a) => this.isFree(a.id))
        agent = matchAgentForTags(task.tags, free)
      }
      if (!agent || !this.isFree(agent.id)) continue
      void this.start(agent, task, apiKey)
    }
  }

  private isFree(agentId: string): boolean {
    const r = this.runtime.get(agentId)
    return !!r && r.taskId === null
  }

  private async start(agent: AgentDefinition, task: Task, apiKey: string): Promise<void> {
    const controller = new AbortController()
    this.running.set(task.id, controller)
    const followUp = !!pendingFollowUp(task)
    // A follow-up keeps the earlier output; a fresh run starts from nothing.
    this.updateTask(task.id, { status: 'in-progress', workedBy: agent.id, error: undefined, ...(followUp ? {} : { output: '' }) })
    this.setAgent(
      agent.id,
      { activity: 'thinking', taskId: task.id, status: `Starting "${task.title}"`, liveOutput: '' },
      followUp
        ? `Picked up your follow-up on "${task.title}"`
        : task.assignee
          ? `Picked up "${task.title}"`
          : `Spotted "${task.title}" on the board and took it on`
    )
    this.persist()
    this.emit(true)

    try {
      const result = await this.deps.run(
        apiKey,
        agent,
        task,
        { model: this.settings.model, effort: this.settings.effort, searchLimit: this.settings.searchLimit },
        {
          onStatus: (activity, status) => {
            const cur = this.runtime.get(agent.id)
            const changed = cur?.status !== status
            this.setAgent(agent.id, { activity, status }, changed ? status : undefined)
            this.emit()
          },
          onText: (delta) => {
            const cur = this.runtime.get(agent.id)
            this.setAgent(agent.id, { liveOutput: (cur?.liveOutput ?? '') + delta })
            this.emit()
          },
          onApprovalRequest: (req) => {
            const approval: Approval = {
              id: randomUUID(),
              taskId: task.id,
              agentId: agent.id,
              ...req,
              status: 'pending',
              createdAt: this.now()
            }
            this.approvals = [...this.approvals, approval]
            this.setAgent(agent.id, {}, `Asked for your OK on a ${req.channel.toLowerCase()}`)
            this.persist()
            this.emit(true)
            return approval.id
          },
          onSaveLead: (found) => {
            if (this.leads.some((l) => sameLead(l, found))) return { saved: false, total: this.leads.length }
            const lead: Lead = {
              id: randomUUID(),
              ...found,
              status: 'new',
              foundBy: agent.id,
              taskId: task.id,
              createdAt: this.now()
            }
            this.leads = [...this.leads, lead]
            this.setAgent(agent.id, {}, `Added ${found.name || found.company} to the leads list`)
            this.persist()
            this.emit(true)
            return { saved: true, total: this.leads.length }
          },
          getLeads: () => this.leads.map((l) => ({ ...l }))
        },
        controller.signal
      )
      if (!this.tasks.some((t) => t.id === task.id)) return // deleted while running
      const pending = this.approvals.some((a) => a.taskId === task.id && a.status === 'pending')
      if (followUp) {
        const current = this.tasks.find((t) => t.id === task.id)
        const followUps = (current?.followUps ?? []).map((f, i, all) =>
          i === all.length - 1 ? { ...f, reply: result.output || '(No written reply.)' } : f
        )
        this.updateTask(task.id, { status: pending ? 'awaiting-approval' : 'done', followUps })
      } else {
        this.updateTask(task.id, { status: pending ? 'awaiting-approval' : 'done', output: result.output })
      }
      this.setAgent(
        agent.id,
        { activity: 'resting', taskId: null, status: pending ? 'Waiting for your OK' : 'Having a coffee' },
        pending
          ? `Finished "${task.title}" and is waiting for your OK`
          : followUp
            ? `Answered your follow-up on "${task.title}"`
            : `Finished "${task.title}"`
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (this.tasks.some((t) => t.id === task.id)) {
        this.updateTask(task.id, { status: 'failed', error: message })
      }
      this.setAgent(agent.id, { activity: 'resting', taskId: null, status: 'Something went wrong' }, `Hit a problem: ${message}`)
    } finally {
      this.running.delete(task.id)
      this.persist()
      this.emit(true)
      this.schedule()
    }
  }

  stopAll(): void {
    for (const c of this.running.values()) c.abort()
  }
}
