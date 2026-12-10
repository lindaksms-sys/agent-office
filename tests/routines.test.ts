import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it, vi } from 'vitest'
import { ENVIRONMENT_NAME } from '../src/main/cloud'
import { Orchestrator, type OfficeState, type OrchestratorDeps, type RoutineRun } from '../src/main/orchestrator'
import { fingerprint, planFor, RoutineKeeper, type RoutinePlan, type ScheduleApi } from '../src/main/routines'
import type { RunCallbacks } from '../src/main/runner'
import { AGENTS } from '../src/shared/agents'
import { cleanRoutine, cronFor, describeWhen, isDue, nextRun, ROUTINES_MAX, runTitle } from '../src/shared/routines'
import type { NewRoutineInput, RoutineWhen, Task } from '../src/shared/types'

const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).getTime()
// December 2026: the 7th is a Monday, the 11th a Friday, the 12th a Saturday.
const WEEKDAYS_8: RoutineWhen = { every: 'weekdays', day: 0, hour: 8, minute: 0 }
const LEADS: NewRoutineInput = { title: 'Find five leads', brief: 'Shops in Harare.', agent: 'leadgen', when: WEEKDAYS_8 }

describe('when a routine runs', () => {
  it('writes the times the way Anthropic takes them', () => {
    expect(cronFor({ every: 'day', day: 0, hour: 7, minute: 30 })).toBe('30 7 * * *')
    expect(cronFor(WEEKDAYS_8)).toBe('0 8 * * 1-5')
    expect(cronFor({ every: 'week', day: 5, hour: 16, minute: 5 })).toBe('5 16 * * 5')
  })

  it('says them in plain words', () => {
    expect(describeWhen(WEEKDAYS_8)).toBe('Every weekday at 08:00')
    expect(describeWhen({ every: 'day', day: 0, hour: 7, minute: 5 })).toBe('Every day at 07:05')
    expect(describeWhen({ every: 'week', day: 5, hour: 16, minute: 0 })).toBe('Every Friday at 16:00')
  })

  it('finds the next time after a given moment', () => {
    expect(nextRun(WEEKDAYS_8, at(10, 7, 59))).toBe(at(10, 8))
    // Exactly on the time counts as gone.
    expect(nextRun(WEEKDAYS_8, at(10, 8))).toBe(at(11, 8))
    // Friday evening skips the weekend.
    expect(nextRun(WEEKDAYS_8, at(11, 20))).toBe(at(14, 8))
    expect(nextRun({ every: 'day', day: 0, hour: 8, minute: 0 }, at(12, 9))).toBe(at(13, 8))
    const fridays: RoutineWhen = { every: 'week', day: 5, hour: 16, minute: 0 }
    expect(nextRun(fridays, at(11, 15))).toBe(at(11, 16))
    expect(nextRun(fridays, at(11, 16))).toBe(at(18, 16))
  })

  it('is due once its time has come round since it last ran', () => {
    const routine = { on: true, when: WEEKDAYS_8, dueFrom: at(10, 9) }
    expect(isDue(routine, at(11, 7, 59))).toBe(false)
    expect(isDue(routine, at(11, 8))).toBe(true)
    expect(isDue({ ...routine, on: false }, at(11, 8))).toBe(false)
  })

  it('names each run after the day', () => {
    expect(runTitle({ title: 'Find five leads' }, at(10, 8))).toBe('Find five leads (10 Dec)')
  })

  it('turns away a routine that is missing something', () => {
    const ids = AGENTS.map((a) => a.id)
    expect(cleanRoutine({ ...LEADS, title: '  ' }, ids)).toMatch(/name/)
    expect(cleanRoutine({ ...LEADS, agent: 'nobody' }, ids)).toMatch(/who/)
    expect(cleanRoutine({ ...LEADS, when: { ...WEEKDAYS_8, every: 'hour' as never } }, ids)).toMatch(/how often/)
    expect(cleanRoutine({ ...LEADS, when: { ...WEEKDAYS_8, hour: 24 } }, ids)).toMatch(/time/)
    expect(cleanRoutine({ ...LEADS, when: { every: 'week', day: 7, hour: 8, minute: 0 } }, ids)).toMatch(/day of the week/)
    expect(cleanRoutine(null, ids)).toMatch(/name/)
    expect(cleanRoutine({ ...LEADS, title: '  Find five leads ' }, ids)).toEqual(LEADS)
  })
})

function office(opts: { state?: Partial<OfficeState>; cloudSchedules?: boolean; runsOn?: 'computer' | 'cloud'; key?: string | null } = {}) {
  let now = at(10, 9)
  const saved: OfficeState[] = []
  const run = vi.fn((_k: string, _a: unknown, _t: Task, _s: unknown, _cb: RunCallbacks) => new Promise<never>(() => {}))
  let key = opts.key === undefined ? 'test-key' : opts.key
  const onSaved = vi.fn()
  const deps: OrchestratorDeps = {
    agents: AGENTS,
    load: () => ({
      tasks: [],
      approvals: [],
      settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: false, searchLimit: 20, blogRules: '', runsOn: opts.runsOn ?? 'computer', cloudCap: 5 },
      ...opts.state
    }),
    save: (s) => saved.push(structuredClone(s)),
    getApiKey: () => key,
    run,
    onChange: () => {},
    now: () => now,
    cloudSchedules: opts.cloudSchedules,
    onSaved
  }
  const o = new Orchestrator(deps)
  return {
    o,
    run,
    saved,
    onSaved,
    last: () => saved[saved.length - 1],
    setNow: (t: number) => void (now = t),
    setKey: (k: string | null) => void (key = k),
    routine: () => o.snapshot().routines[0]
  }
}

describe('routines on this computer', () => {
  it('keeps a routine and starts counting from when it was added', () => {
    const { o, last, onSaved } = office()
    expect(o.addRoutine(LEADS)).toEqual({ ok: true })
    expect(o.snapshot().routines[0]).toMatchObject({ ...LEADS, on: true, createdAt: at(10, 9), dueFrom: at(10, 9) })
    expect(last().routines).toHaveLength(1)
    expect(onSaved).toHaveBeenCalled()
    expect(o.addRoutine({ ...LEADS, title: '' })).toEqual({ problem: expect.stringMatching(/name/) })
  })

  it('opens a file saved before routines existed', () => {
    expect(office().o.snapshot().routines).toEqual([])
  })

  it('stops taking routines when the list is full', () => {
    const { o } = office()
    for (let i = 0; i < ROUTINES_MAX; i++) expect(o.addRoutine({ ...LEADS, title: `Routine ${i}` })).toEqual({ ok: true })
    expect(o.addRoutine(LEADS)).toEqual({ problem: expect.stringMatching(/most routines/) })
  })

  it('starts the task when its time comes, for the agent it names', () => {
    const { o, run, setNow, routine } = office()
    o.addRoutine(LEADS)
    setNow(at(11, 7, 59))
    o.fireDue()
    expect(o.snapshot().tasks).toHaveLength(0)
    setNow(at(11, 8, 0))
    o.fireDue()
    const [task] = o.snapshot().tasks
    expect(task).toMatchObject({ title: 'Find five leads (11 Dec)', brief: 'Shops in Harare.', assignee: 'leadgen', routineId: routine().id, status: 'in-progress' })
    expect(task.cloud).toBeUndefined()
    expect(run).toHaveBeenCalledOnce()
    expect(routine()).toMatchObject({ lastRunAt: at(11, 8), dueFrom: at(11, 8) })
    // The same minute again, and the rest of the day, start nothing more.
    o.fireDue()
    setNow(at(11, 23))
    o.fireDue()
    expect(o.snapshot().tasks).toHaveLength(1)
  })

  it('runs once, not five times, after a week with the app closed', () => {
    const { o, setNow } = office()
    o.addRoutine(LEADS)
    setNow(at(18, 10))
    o.fireDue()
    o.fireDue()
    expect(o.snapshot().tasks.map((t) => t.title)).toEqual(['Find five leads (18 Dec)'])
  })

  it('leaves a paused routine alone, and counts from now when it starts again', () => {
    const { o, setNow, routine } = office()
    o.addRoutine(LEADS)
    o.setRoutineOn(routine().id, false)
    setNow(at(14, 10))
    o.fireDue()
    expect(o.snapshot().tasks).toHaveLength(0)
    o.setRoutineOn(routine().id, true)
    o.fireDue()
    // The times missed while it was paused aren't made up.
    expect(o.snapshot().tasks).toHaveLength(0)
    setNow(at(15, 8))
    o.fireDue()
    expect(o.snapshot().tasks).toHaveLength(1)
  })

  it('starts nothing without an API key', () => {
    const { o, setNow, setKey } = office()
    o.addRoutine(LEADS)
    setKey(null)
    setNow(at(11, 9))
    o.fireDue()
    expect(o.snapshot().tasks).toHaveLength(0)
    // Nothing is lost: it runs once the key is back.
    setKey('test-key')
    o.fireDue()
    expect(o.snapshot().tasks).toHaveLength(1)
  })

  it('runs now when asked, without moving its usual times', () => {
    const { o, routine } = office()
    o.addRoutine(LEADS)
    o.runRoutineNow(routine().id)
    expect(o.snapshot().tasks[0]).toMatchObject({ title: 'Find five leads (10 Dec)', assignee: 'leadgen' })
    expect(routine()).toMatchObject({ lastRunAt: at(10, 9), dueFrom: at(10, 9) })
    o.runRoutineNow('no-such-routine')
    expect(o.snapshot().tasks).toHaveLength(1)
  })

  it('deletes a routine, and remembers what it left on the cloud', () => {
    const { o, routine, last } = office()
    o.addRoutine(LEADS)
    o.addRoutine({ ...LEADS, title: 'Second' })
    const cloud = { agentId: 'agent_1', deploymentId: 'depl_1', sent: 'x', paused: false, since: new Date(0).toISOString(), seen: [] }
    o.setRoutineCloud(routine().id, cloud)
    o.deleteRoutine(routine().id)
    expect(o.snapshot().routines.map((r) => r.title)).toEqual(['Second'])
    expect(o.routineState().leftovers).toEqual([cloud])
    expect(last().routineLeftovers).toEqual([cloud])
    o.dropRoutineLeftover('depl_1')
    expect(last().routineLeftovers).toBeUndefined()
  })

  it('still runs here on the cloud setting when nothing is keeping schedules there', () => {
    // Demo mode has no real service to schedule with.
    const { o, setNow } = office({ runsOn: 'cloud', cloudSchedules: false })
    o.addRoutine(LEADS)
    setNow(at(11, 8))
    o.fireDue()
    expect(o.snapshot().tasks).toHaveLength(1)
  })
})

describe("routines on Anthropic's cloud, as the office sees them", () => {
  const CLOUD = { agentId: 'agent_1', deploymentId: 'depl_1', sent: 'x', paused: false, since: new Date(at(10, 9)).toISOString(), seen: [] as string[] }
  const started = (id: string, when: number): RoutineRun => ({ id, sessionId: `sesn_${id}`, at: when })

  it('leaves the timing to Anthropic', () => {
    const { o, setNow } = office({ runsOn: 'cloud', cloudSchedules: true })
    o.addRoutine(LEADS)
    setNow(at(11, 9))
    o.fireDue()
    expect(o.snapshot().tasks).toHaveLength(0)
  })

  it('brings each run onto the board as work already under way, and sends the agent to pick it up', () => {
    const { o, run, routine, last } = office({ runsOn: 'cloud', cloudSchedules: true })
    o.addRoutine(LEADS)
    o.setRoutineCloud(routine().id, CLOUD)
    // Newest first, as a service might list them.
    o.takeRoutineRuns(routine().id, [started('b', at(14, 8)), started('a', at(11, 8))])
    const tasks = o.snapshot().tasks
    expect(tasks.map((t) => t.title)).toEqual(['Find five leads (11 Dec)', 'Find five leads (14 Dec)'])
    expect(tasks[0]).toMatchObject({ workedBy: 'leadgen', assignee: 'leadgen', status: 'in-progress', routineId: routine().id })
    expect(tasks[1].status).toBe('backlog')
    // The runner is handed the session to pick up, not a fresh start.
    const [, agent, task] = run.mock.calls[0] as unknown as [string, { id: string }, Task]
    expect(agent.id).toBe('leadgen')
    expect(task.cloud).toEqual({ sessionId: 'sesn_a', handled: [], queued: 0 })
    expect(routine()).toMatchObject({ lastRunAt: at(14, 8), dueFrom: at(14, 8) })
    expect(routine().cloud).toMatchObject({ seen: ['a', 'b'], since: new Date(at(14, 8)).toISOString() })
    expect(last().tasks).toHaveLength(2)

    // Told about the same runs again, nothing is added.
    o.takeRoutineRuns(routine().id, [started('a', at(11, 8)), started('b', at(14, 8))])
    expect(o.snapshot().tasks).toHaveLength(2)
  })

  it('says so when Anthropic could not start a run, and clears that when the next one works', () => {
    const { o, routine } = office({ runsOn: 'cloud', cloudSchedules: true })
    o.addRoutine(LEADS)
    o.setRoutineCloud(routine().id, CLOUD)
    o.takeRoutineRuns(routine().id, [{ id: 'a', sessionId: null, at: at(11, 8), error: 'environment `env_1` is archived' }])
    expect(o.snapshot().tasks).toHaveLength(0)
    expect(routine().trouble).toBe("Anthropic couldn't start this on 11 Dec: environment `env_1` is archived")
    // Anthropic stops a schedule it couldn't start, so it's marked to be switched back on.
    expect(routine().cloud?.paused).toBe(true)
    o.takeRoutineRuns(routine().id, [started('b', at(14, 8))])
    expect(routine().trouble).toBeUndefined()
  })

  it('starts every clock afresh when the team moves, so nothing runs in both places', () => {
    const { o, setNow, routine } = office({ cloudSchedules: true })
    o.addRoutine(LEADS)
    setNow(at(11, 12))
    o.updateSettings({ runsOn: 'cloud' })
    expect(routine().dueFrom).toBe(at(11, 12))
    setNow(at(14, 7))
    o.updateSettings({ runsOn: 'computer' })
    o.fireDue()
    // Friday's time passed while the cloud had it. It isn't run again here.
    expect(o.snapshot().tasks).toHaveLength(0)
    // A change to another setting doesn't touch the clocks.
    o.updateSettings({ autopilot: true })
    expect(routine().dueFrom).toBe(at(14, 7))
  })

  it("keeps what was made on the cloud for a routine deleted while it was being set up", () => {
    const { o, routine } = office({ runsOn: 'cloud', cloudSchedules: true })
    o.addRoutine(LEADS)
    const id = routine().id
    o.deleteRoutine(id)
    o.setRoutineCloud(id, CLOUD)
    expect(o.routineState().leftovers).toEqual([CLOUD])
  })
})

class FakeSchedules implements ScheduleApi {
  did: string[] = []
  agents = new Map<string, RoutinePlan>()
  deployments = new Map<string, { routineId: string; agentId: string; environmentId: string; plan: RoutinePlan; paused: boolean; archived: boolean }>()
  runsFor = new Map<string, RoutineRun[]>()
  fail: Partial<Record<keyof ScheduleApi, unknown>> = {}
  private n = 0

  private step(name: keyof ScheduleApi, detail: string) {
    this.did.push(`${name} ${detail}`)
    if (this.fail[name]) throw this.fail[name]
  }
  private deployment(id: string) {
    const d = this.deployments.get(id)
    if (!d || d.archived) throw notFound()
    return d
  }
  async createAgent(plan: RoutinePlan) {
    this.step('createAgent', plan.name)
    const id = `agent_${++this.n}`
    this.agents.set(id, plan)
    return id
  }
  async updateAgent(agentId: string, plan: RoutinePlan) {
    this.step('updateAgent', agentId)
    if (!this.agents.has(agentId)) throw notFound()
    this.agents.set(agentId, plan)
  }
  async archiveAgent(agentId: string) {
    this.step('archiveAgent', agentId)
    this.agents.delete(agentId)
  }
  async findDeployment(routineId: string) {
    this.step('findDeployment', routineId)
    for (const [id, d] of this.deployments) if (d.routineId === routineId && !d.archived) return id
    return null
  }
  async createDeployment(routineId: string, agentId: string, environmentId: string, plan: RoutinePlan) {
    this.step('createDeployment', routineId)
    const id = `depl_${++this.n}`
    this.deployments.set(id, { routineId, agentId, environmentId, plan, paused: false, archived: false })
    return id
  }
  async updateDeployment(deploymentId: string, agentId: string, plan: RoutinePlan) {
    this.step('updateDeployment', deploymentId)
    Object.assign(this.deployment(deploymentId), { agentId, plan })
  }
  async pauseDeployment(deploymentId: string) {
    this.step('pauseDeployment', deploymentId)
    this.deployment(deploymentId).paused = true
  }
  async unpauseDeployment(deploymentId: string) {
    this.step('unpauseDeployment', deploymentId)
    this.deployment(deploymentId).paused = false
  }
  async archiveDeployment(deploymentId: string) {
    this.step('archiveDeployment', deploymentId)
    this.deployment(deploymentId).archived = true
  }
  async runs(deploymentId: string, since: string) {
    this.step('runs', `${deploymentId} since ${since}`)
    this.deployment(deploymentId)
    return (this.runsFor.get(deploymentId) ?? []).filter((run) => run.at > Date.parse(since))
  }
}

const notFound = () => new Anthropic.NotFoundError(404, { type: 'error', error: { type: 'not_found_error', message: 'Not found.' } }, 'Not found.', new Headers())
const dropped = () => new Anthropic.APIConnectionError({ message: 'socket hang up' })

function keeperFor(made: ReturnType<typeof office>) {
  const schedules = new FakeSchedules()
  const environments: string[] = []
  const keeper = new RoutineKeeper(made.o, {
    agents: AGENTS,
    getApiKey: () => (made.o.snapshot().settings.hasApiKey ? 'test-key' : null),
    cloud: () => ({
      findEnvironment: async () => null,
      createEnvironment: async (name) => {
        environments.push(name)
        return `env_${environments.length}`
      }
    }),
    schedules: () => schedules,
    timezone: () => 'Africa/Harare',
    now: () => at(10, 9)
  })
  return { keeper, schedules, environments }
}

describe("keeping routines going on Anthropic's cloud", () => {
  const onCloud = () => office({ runsOn: 'cloud', cloudSchedules: true })

  it('asks nothing of Anthropic while the team works on this computer', async () => {
    const made = office({ cloudSchedules: true })
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    await keeper.check()
    expect(schedules.did).toEqual([])
  })

  it('sets a routine up there with the agent, the brief, the times and the cap', async () => {
    const made = onCloud()
    const { keeper, schedules, environments } = keeperFor(made)
    made.o.addNote('We sell candles.', 'everyone')
    made.o.addRoutine(LEADS)
    await keeper.sync()

    expect(schedules.did.map((d) => d.split(' ')[0])).toEqual(['createAgent', 'findDeployment', 'createDeployment'])
    expect(environments).toEqual([ENVIRONMENT_NAME])
    const [[deploymentId, deployment]] = [...schedules.deployments]
    const plan = deployment.plan
    expect(deployment).toMatchObject({ routineId: made.routine().id, environmentId: 'env_1', paused: false })
    expect(plan).toMatchObject({
      name: 'Agent Office routine: Find five leads',
      model: 'claude-opus-5-5',
      effort: 'medium',
      cron: '0 8 * * 1-5',
      timezone: 'Africa/Harare',
      capDollars: 5,
      message: 'Task: Find five leads\n\nShops in Harare.',
      webSearch: true
    })
    const leo = AGENTS.find((a) => a.id === 'leadgen')!
    expect(plan.system).toContain(leo.systemPrompt)
    expect(plan.system).toContain('We sell candles.')
    expect(plan.system).toContain('<working_away>')
    expect(plan.system).toMatch(/<routine>[\s\S]*every weekday at 08:00/)
    expect(plan.tools.map((t) => t.name)).toEqual(['request_approval', 'list_leads', 'save_lead', 'remember'])

    expect(made.routine().cloud).toMatchObject({ deploymentId, agentId: deployment.agentId, sent: fingerprint(plan), paused: false, seen: [] })
    // A little before now, in case the two clocks disagree.
    expect(Date.parse(made.routine().cloud!.since)).toBe(at(10, 9) - 5 * 60_000)
    expect(made.last().cloud?.environmentId).toBe('env_1')
  })

  it('asks nothing more when nothing has changed', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    await keeper.sync()
    schedules.did = []
    await keeper.sync()
    await keeper.sync()
    expect(schedules.did).toEqual([])
  })

  it('sends the routine again when what the agent should know changes', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    await keeper.sync()
    const before = made.routine().cloud!
    schedules.did = []
    made.o.addNote('Only shops with a website.', 'everyone')
    made.o.updateSettings({ cloudCap: 10 })
    await keeper.sync()
    expect(schedules.did).toEqual([`updateAgent ${before.agentId}`, `updateDeployment ${before.deploymentId}`])
    const plan = schedules.deployments.get(before.deploymentId)!.plan
    expect(plan.system).toContain('Only shops with a website.')
    expect(plan.capDollars).toBe(10)
    expect(made.routine().cloud!.sent).not.toBe(before.sent)
  })

  it('brings new runs onto the board when it looks', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    await keeper.sync()
    const id = made.routine().cloud!.deploymentId
    schedules.runsFor.set(id, [{ id: 'drun_1', sessionId: 'sesn_1', at: at(11, 8) }])
    await keeper.check()
    expect(made.o.snapshot().tasks.map((t) => [t.title, t.cloud?.sessionId])).toEqual([['Find five leads (11 Dec)', 'sesn_1']])
    // The next look only asks for what came after.
    schedules.did = []
    await keeper.check()
    expect(schedules.did).toEqual([`runs ${id} since ${new Date(at(11, 8)).toISOString()}`])
    expect(made.o.snapshot().tasks).toHaveLength(1)
  })

  it('pauses the schedule when the routine is paused, and switches it back on after', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    await keeper.sync()
    const id = made.routine().cloud!.deploymentId
    schedules.runsFor.set(id, [{ id: 'drun_1', sessionId: 'sesn_1', at: at(10, 9, 30) }])
    schedules.did = []
    made.o.setRoutineOn(made.routine().id, false)
    await keeper.sync()
    // It looks for runs first, so one that started just before isn't left behind.
    expect(schedules.did.map((d) => d.split(' ').slice(0, 2).join(' '))).toEqual([`runs ${id}`, `pauseDeployment ${id}`])
    expect(made.o.snapshot().tasks).toHaveLength(1)
    expect(made.routine().cloud?.paused).toBe(true)
    expect(schedules.deployments.get(id)!.paused).toBe(true)

    schedules.did = []
    await keeper.sync()
    expect(schedules.did).toEqual([])
    made.o.setRoutineOn(made.routine().id, true)
    await keeper.sync()
    expect(schedules.did).toEqual([`unpauseDeployment ${id}`])
    expect(made.routine().cloud?.paused).toBe(false)
  })

  it('pauses every schedule when the team moves back to this computer', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    made.o.addRoutine({ ...LEADS, title: 'Weekly post', agent: 'social' })
    await keeper.sync()
    made.o.updateSettings({ runsOn: 'computer' })
    await keeper.sync()
    expect([...schedules.deployments.values()].map((d) => d.paused)).toEqual([true, true])
    made.o.updateSettings({ runsOn: 'cloud' })
    await keeper.sync()
    expect([...schedules.deployments.values()].map((d) => d.paused)).toEqual([false, false])
    expect(schedules.deployments.size).toBe(2)
  })

  it('stops the schedule for good when the routine is deleted', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    await keeper.sync()
    const { deploymentId, agentId } = made.routine().cloud!
    made.o.deleteRoutine(made.routine().id)
    schedules.did = []
    await keeper.sync()
    expect(schedules.did).toEqual([`archiveDeployment ${deploymentId}`, `archiveAgent ${agentId}`])
    expect(made.o.routineState().leftovers).toEqual([])
    // Also when it had already gone on Anthropic's side.
    made.o.addRoutine(LEADS)
    await keeper.sync()
    schedules.deployments.clear()
    made.o.deleteRoutine(made.routine().id)
    await keeper.sync()
    expect(made.o.routineState().leftovers).toEqual([])
  })

  it('keeps trying to stop a deleted routine it could not reach', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    await keeper.sync()
    made.o.deleteRoutine(made.routine().id)
    schedules.fail.archiveDeployment = dropped()
    await keeper.sync()
    expect(made.o.routineState().leftovers).toHaveLength(1)
    schedules.fail = {}
    await keeper.sync()
    expect(made.o.routineState().leftovers).toHaveLength(0)
  })

  it('sets the routine up again when its schedule has gone from Anthropic', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    await keeper.sync()
    const old = made.routine().cloud!.deploymentId
    schedules.deployments.get(old)!.archived = true
    await keeper.check()
    const fresh = made.routine().cloud!.deploymentId
    expect(fresh).not.toBe(old)
    expect(schedules.deployments.get(fresh)).toMatchObject({ paused: false, archived: false })
  })

  it('never leaves two schedules for one routine after a set-up that was cut short', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    // Made on Anthropic's side, but the app closed before it could note it down.
    await schedules.createDeployment(made.routine().id, 'agent_old', 'env_1', {} as RoutinePlan)
    await keeper.sync()
    const live = [...schedules.deployments.values()].filter((d) => !d.archived)
    expect(live).toHaveLength(1)
    expect(live[0].agentId).not.toBe('agent_old')
  })

  it('makes the environment again when the one noted down has gone', async () => {
    const made = office({ runsOn: 'cloud', cloudSchedules: true, state: { cloud: { environmentId: 'env_gone', agents: { research: 'agent_r' } } } })
    const { keeper, schedules, environments } = keeperFor(made)
    made.o.addRoutine(LEADS)
    const create = schedules.createDeployment.bind(schedules)
    schedules.createDeployment = async (routineId, agentId, environmentId, plan) => {
      if (environmentId === 'env_gone') throw notFound()
      return create(routineId, agentId, environmentId, plan)
    }
    await keeper.sync()
    expect(environments).toHaveLength(1)
    expect(made.routine().cloud).toBeDefined()
    expect(made.routine().trouble).toBeUndefined()
  })

  it("says why when a routine can't be set up, and stays quiet about a dropped connection", async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    schedules.fail.createAgent = dropped()
    await keeper.sync()
    expect(made.routine().trouble).toBeUndefined()
    expect(made.routine().cloud).toBeUndefined()

    schedules.fail.createAgent = new Anthropic.PermissionDeniedError(403, { type: 'error', error: { type: 'permission_error', message: 'no' } }, 'no', new Headers())
    await keeper.sync()
    expect(made.routine().trouble).toMatch(/isn't allowed to run agents on Anthropic's cloud/)

    schedules.fail = {}
    await keeper.sync()
    expect(made.routine().trouble).toBeUndefined()
    expect(made.routine().cloud).toBeDefined()
  })

  it('one routine in trouble does not hold up the others', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    made.o.addRoutine({ ...LEADS, title: 'Weekly post', agent: 'social' })
    const create = schedules.createAgent.bind(schedules)
    schedules.createAgent = async (plan) => {
      if (plan.name.includes('Find five leads')) throw new Error('boom')
      return create(plan)
    }
    await keeper.sync()
    const [first, second] = made.o.snapshot().routines
    expect(first.trouble).toMatch(/Couldn't set this up/)
    expect(second.cloud).toBeDefined()
  })

  it('stops everything before the key is taken away, and says what it could not stop', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    made.o.addRoutine({ ...LEADS, title: 'Weekly post', agent: 'social' })
    await keeper.sync()
    schedules.fail.pauseDeployment = dropped()
    expect(await keeper.pauseAll()).toEqual({ stillGoing: 2, keyRefused: false })
    schedules.fail.pauseDeployment = new Anthropic.AuthenticationError(401, { type: 'error', error: { type: 'authentication_error', message: 'bad key' } }, 'bad key', new Headers())
    expect(await keeper.pauseAll()).toEqual({ stillGoing: 2, keyRefused: true })
    schedules.fail = {}
    expect(await keeper.pauseAll()).toEqual({ stillGoing: 0, keyRefused: false })
    expect([...schedules.deployments.values()].every((d) => d.paused)).toBe(true)
    // The routines themselves are still on, so they start again once there's a key.
    expect(made.o.snapshot().routines.every((r) => r.on)).toBe(true)
    await keeper.sync()
    expect([...schedules.deployments.values()].every((d) => !d.paused)).toBe(true)
  })

  it('does nothing without an API key', async () => {
    const made = onCloud()
    const { keeper, schedules } = keeperFor(made)
    made.o.addRoutine(LEADS)
    made.setKey(null)
    await keeper.check()
    expect(schedules.did).toEqual([])
  })

  it('gives each routine the same plan for the same office, and a different one when the brief changes', () => {
    const leo = AGENTS.find((a) => a.id === 'leadgen')!
    const settings = { model: 'claude-opus-5-5', effort: 'medium' as const, searchLimit: 20, blogRules: '', cloudCap: 5 }
    const routine = { id: 'r1', ...LEADS, on: true, createdAt: 1, dueFrom: 1 }
    const plan = (r = routine) => planFor(r, leo, { settings, notes: [], leads: [] }, 'Africa/Harare')
    expect(fingerprint(plan())).toBe(fingerprint(plan()))
    expect(fingerprint(plan({ ...routine, brief: 'Shops in Bulawayo.' }))).not.toBe(fingerprint(plan()))
    // When it last ran isn't part of what Anthropic holds.
    expect(fingerprint(plan({ ...routine, dueFrom: 99, lastRunAt: 99 } as typeof routine))).toBe(fingerprint(plan()))
  })
})
