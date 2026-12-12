import { createHash } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import { notesFor } from '@shared/memory'
import { cronFor, describeWhen } from '@shared/routines'
import { briefMessage } from '@shared/tasks'
import type { AgentDefinition, Lead, Project, Routine, Settings, SharedFolder, TeamNote } from '@shared/types'
import { systemFor, toolSpecs, type ToolSpec } from './agent-tools'
import { cloudBudget, cloudNote, cloudTools, ensureEnvironment, type CloudApi } from './cloud'
import type { Orchestrator, RoutineRun } from './orchestrator'
import { friendlyError } from './runner'

/**
 * Keeps routines running on Anthropic's cloud, so they start at their times whether or not this app is open.
 *
 * Each routine gets a schedule on Anthropic's side (a "scheduled deployment") and an agent of its own there
 * that carries the prompt and tools every run starts with. When a time comes round, Anthropic starts the
 * work. The app's part is to keep that schedule in line with the routine, and to bring each run onto the
 * task board when it's next open, where the usual cloud runner picks the work up and finishes it.
 *
 * As with any task on the cloud, nothing is sent from there. A run waits for the app before anything goes
 * into Approvals, Leads or Memory.
 */

/** Everything Anthropic's side needs to run a routine. */
export interface RoutinePlan {
  name: string
  description: string
  model: string
  effort: Settings['effort']
  system: string
  tools: ToolSpec[]
  webSearch: boolean
  /** What each run is told to do. */
  message: string
  /** Five-field cron line. */
  cron: string
  /** IANA name of the user's time zone, so "08:00" means 08:00 where they are. */
  timezone: string
  /** The most one run may spend, in US dollars. 0 for no cap. */
  capDollars: number
}

/** The part of Anthropic's service that routines use. Tests pass a stand-in. */
export interface ScheduleApi {
  createAgent(plan: RoutinePlan): Promise<string>
  updateAgent(agentId: string, plan: RoutinePlan): Promise<void>
  archiveAgent(agentId: string): Promise<void>
  /** A schedule made for this routine that the app has no note of, left by a set-up that was cut short. */
  findDeployment(routineId: string): Promise<string | null>
  createDeployment(routineId: string, agentId: string, environmentId: string, plan: RoutinePlan): Promise<string>
  updateDeployment(deploymentId: string, agentId: string, plan: RoutinePlan): Promise<void>
  pauseDeployment(deploymentId: string): Promise<void>
  unpauseDeployment(deploymentId: string): Promise<void>
  /** Stops a schedule for good. */
  archiveDeployment(deploymentId: string): Promise<void>
  /** The runs a schedule has started since the given moment (ISO time). */
  runs(deploymentId: string, since: string): Promise<RoutineRun[]>
}

const text = (words: string) => [{ type: 'text' as const, text: words }]

/** Anthropic's real service, through the official SDK. */
export function anthropicSchedules(apiKey: string): ScheduleApi {
  const client = new Anthropic({ apiKey })
  const agentBody = (plan: RoutinePlan) => ({
    name: plan.name,
    description: plan.description,
    model: { id: plan.model, effort: plan.effort },
    system: plan.system,
    tools: cloudTools(plan.tools, plan.webSearch)
  })
  const deploymentBody = (agentId: string, plan: RoutinePlan) => ({
    name: plan.name,
    agent: agentId,
    initial_events: [{ type: 'user.message' as const, content: text(plan.message) }],
    schedule: { type: 'cron' as const, expression: plan.cron, timezone: plan.timezone }
  })
  return {
    async createAgent(plan) {
      const agent = await client.beta.agents.create({ ...agentBody(plan), metadata: { app: 'agent-office' } })
      return agent.id
    },
    async updateAgent(agentId, plan) {
      await client.beta.agents.update(agentId, agentBody(plan))
    },
    async archiveAgent(agentId) {
      await client.beta.agents.archive(agentId)
    },
    async findDeployment(routineId) {
      for await (const deployment of client.beta.deployments.list()) {
        if (!deployment.archived_at && deployment.metadata?.app === 'agent-office' && deployment.metadata?.routine === routineId) {
          return deployment.id
        }
      }
      return null
    },
    async createDeployment(routineId, agentId, environmentId, plan) {
      const deployment = await client.beta.deployments.create({
        ...deploymentBody(agentId, plan),
        environment_id: environmentId,
        metadata: { app: 'agent-office', routine: routineId },
        ...(plan.capDollars > 0 ? { budget: cloudBudget(plan.capDollars) } : {})
      })
      return deployment.id
    },
    async updateDeployment(deploymentId, agentId, plan) {
      // Naming the agent again moves the schedule on to the agent's latest version.
      await client.beta.deployments.update(deploymentId, {
        ...deploymentBody(agentId, plan),
        budget: plan.capDollars > 0 ? cloudBudget(plan.capDollars) : null
      })
    },
    async pauseDeployment(deploymentId) {
      await client.beta.deployments.pause(deploymentId)
    },
    async unpauseDeployment(deploymentId) {
      await client.beta.deployments.unpause(deploymentId)
    },
    async archiveDeployment(deploymentId) {
      await client.beta.deployments.archive(deploymentId)
    },
    async runs(deploymentId, since) {
      const runs: RoutineRun[] = []
      for await (const run of client.beta.deploymentRuns.list({ deployment_id: deploymentId, 'created_at[gt]': since })) {
        runs.push({
          id: run.id,
          sessionId: run.session_id,
          at: Date.parse(run.created_at) || Date.now(),
          ...(run.error ? { error: run.error.message } : {})
        })
      }
      return runs
    }
  }
}

/** What the team is told about working to a routine. */
const routineNote = (routine: Routine) =>
  `<routine>\nThis task is a routine: it comes round again and again (${describeWhen(routine.when).toLowerCase()}), and it starts by itself. ` +
  `Nobody is watching while you work. Each time starts afresh, so you can't see what you wrote the time before. ` +
  `Do the whole task as the brief asks, every time.\n</routine>`

export const routineAgentName = (routine: Pick<Routine, 'title'>) => `Agent Office routine: ${routine.title}`

/** Works out what Anthropic's side should hold for a routine, from how the office stands now. */
export function planFor(
  routine: Routine,
  agent: AgentDefinition,
  office: {
    settings: Pick<Settings, 'model' | 'effort' | 'searchLimit' | 'blogRules' | 'cloudCap'>
    notes: TeamNote[]
    leads: Lead[]
    projects?: Project[]
    connections?: { id: string; connected: boolean }[]
    folders?: SharedFolder[]
  },
  timezone: string
): RoutinePlan {
  const projects = office.projects ?? []
  const on = (id: string) => !!office.connections?.some((c) => c.id === id && c.connected)
  const folders = office.folders ?? []
  const reads = { n8n: on('n8n'), github: on('github'), folders: folders.length > 0 }
  const tools = toolSpecs(agent, true, projects, reads)
  const settings = { ...office.settings, notes: notesFor(agent.id, office.notes), projects, n8n: reads.n8n, github: reads.github, folders }
  return {
    name: routineAgentName(routine),
    description: `${agent.name} (${agent.role}): ${describeWhen(routine.when)}.`,
    model: office.settings.model,
    effort: office.settings.effort,
    system: [systemFor(agent, settings, true, `${routine.title}\n${routine.brief}`, true), cloudNote(agent, tools, agent.leads ? office.leads : []), routineNote(routine)].join('\n\n'),
    tools,
    webSearch: !!agent.webSearch,
    message: briefMessage(routine.title, routine.brief),
    cron: cronFor(routine.when),
    timezone,
    capDollars: Math.max(0, Number(office.settings.cloudCap) || 0)
  }
}

/** A short stand-in for a plan, to tell whether what was last sent still holds. */
export const fingerprint = (plan: RoutinePlan): string => createHash('sha256').update(JSON.stringify(plan)).digest('hex').slice(0, 16)

export interface KeeperDeps {
  agents: AgentDefinition[]
  getApiKey(): string | null
  cloud(apiKey: string): Pick<CloudApi, 'findEnvironment' | 'createEnvironment'>
  schedules(apiKey: string): ScheduleApi
  /** IANA name of the user's time zone. */
  timezone(): string
  now?(): number
}

const gone = (err: unknown) => err instanceof Anthropic.NotFoundError

const passing = (err: unknown) =>
  err instanceof Anthropic.APIConnectionError || err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError

function trouble(err: unknown): string {
  if (err instanceof Anthropic.PermissionDeniedError) {
    return "Your API key isn't allowed to run agents on Anthropic's cloud, so this can't be scheduled there."
  }
  return `Couldn't set this up on Anthropic's cloud. ${friendlyError(err).message}`
}

/** Runs that started this long before a schedule was noted down still count, in case the two clocks disagree. */
const CLOCK_SLACK_MS = 5 * 60_000

export class RoutineKeeper {
  private queue: Promise<void> = Promise.resolve()
  private timer: ReturnType<typeof setTimeout> | null = null
  /** What went wrong in the latest pass. */
  private failures: unknown[] = []

  constructor(
    private office: Orchestrator,
    private deps: KeeperDeps
  ) {}

  /** Something in the office changed. Bring Anthropic's side in line shortly, once things have settled. */
  nudge(delayMs = 5000): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.sync()
    }, delayMs)
    // A pending catch-up shouldn't keep a closing app alive.
    this.timer.unref?.()
  }

  /** Brings every schedule on Anthropic's side in line with its routine. Nothing is asked of Anthropic when nothing changed. */
  sync(): Promise<void> {
    return this.next(() => this.pass({ adjust: true, collect: false }))
  }

  /** Brings runs that started since the last look onto the task board, then does what `sync` does. */
  check(): Promise<void> {
    return this.next(() => this.pass({ adjust: true, collect: true }))
  }

  /**
   * Stops every schedule from starting new work, for when the API key is about to be taken away. Says how
   * many are still going afterwards, and whether that's because Anthropic no longer accepts the key.
   */
  async pauseAll(): Promise<{ stillGoing: number; keyRefused: boolean }> {
    await this.next(() => this.pass({ adjust: false, collect: true, pause: true }))
    const { routines, leftovers } = this.office.routineState()
    return {
      stillGoing: routines.filter((r) => r.cloud && !r.cloud.paused).length + leftovers.length,
      keyRefused: this.failures.some((err) => err instanceof Anthropic.AuthenticationError)
    }
  }

  private next(work: () => Promise<void>): Promise<void> {
    const run = this.queue.then(work)
    this.queue = run.catch(() => {})
    return run
  }

  private cloudOf(id: string) {
    return this.office.routineState().routines.find((r) => r.id === id)?.cloud
  }

  private async pass(how: { adjust: boolean; collect: boolean; pause?: boolean }): Promise<void> {
    this.failures = []
    const apiKey = this.deps.getApiKey()
    if (!apiKey) return
    const { routines, leftovers } = this.office.routineState()
    const snap = this.office.snapshot()
    const onCloud = snap.settings.runsOn === 'cloud'
    if (leftovers.length === 0 && !routines.some((r) => r.cloud || (onCloud && r.on))) return
    const api = this.deps.schedules(apiKey)

    // Schedules of routines that have been deleted.
    for (const left of leftovers) {
      try {
        await api.archiveDeployment(left.deploymentId)
      } catch (err) {
        // Still there but couldn't be stopped: keep it on the list and try again next time.
        if (!gone(err)) {
          this.failures.push(err)
          continue
        }
      }
      await api.archiveAgent(left.agentId).catch(() => {})
      this.office.dropRoutineLeftover(left.deploymentId)
    }

    for (const routine of routines) {
      const agent = this.deps.agents.find((a) => a.id === routine.agent)
      const want = onCloud && routine.on && !how.pause && !!agent
      try {
        let cloud = routine.cloud
        // Look for new runs when asked to, and always before a schedule is paused, so none is left behind.
        if (cloud && (how.collect || (!want && !cloud.paused))) {
          try {
            this.office.takeRoutineRuns(routine.id, await api.runs(cloud.deploymentId, cloud.since))
            cloud = this.cloudOf(routine.id)
          } catch (err) {
            if (!gone(err)) throw err
            this.office.setRoutineCloud(routine.id, undefined)
            cloud = undefined
          }
        }
        if (!want) {
          if (cloud && !cloud.paused) {
            await api.pauseDeployment(cloud.deploymentId)
            this.office.setRoutineCloud(routine.id, { ...cloud, paused: true })
          }
          continue
        }
        if (!how.adjust || !agent) continue

        const plan = planFor(routine, agent, snap, this.deps.timezone())
        const print = fingerprint(plan)
        if (cloud) {
          try {
            const changed = cloud.sent !== print
            if (changed) {
              await api.updateAgent(cloud.agentId, plan)
              await api.updateDeployment(cloud.deploymentId, cloud.agentId, plan)
            }
            if (cloud.paused) await api.unpauseDeployment(cloud.deploymentId)
            if (changed || cloud.paused) {
              this.office.setRoutineCloud(routine.id, { ...cloud, sent: print, paused: false })
              if (changed) this.office.setRoutineTrouble(routine.id, undefined)
            }
            continue
          } catch (err) {
            if (!gone(err)) throw err
            // Deleted on Anthropic's side, or made with another key. Start again below.
            this.office.setRoutineCloud(routine.id, undefined)
          }
        }
        await this.setUp(apiKey, api, routine, plan, print)
      } catch (err) {
        this.failures.push(err)
        // A dropped connection or a busy service sorts itself out by the next look. Anything else the user should see.
        if (!passing(err)) this.office.setRoutineTrouble(routine.id, trouble(err))
      }
    }
  }

  private async setUp(apiKey: string, api: ScheduleApi, routine: Routine, plan: RoutinePlan, print: string): Promise<void> {
    const hooks = {
      setup: () => this.office.routineState().setup,
      saveSetup: (setup: Parameters<Orchestrator['saveCloudSetup']>[0]) => this.office.saveCloudSetup(setup)
    }
    const agentId = await api.createAgent(plan)
    // A set-up that was cut short may have left a schedule behind. Two would mean every run happening twice.
    const stray = await api.findDeployment(routine.id)
    if (stray) await api.archiveDeployment(stray)
    const create = async () => api.createDeployment(routine.id, agentId, await ensureEnvironment(this.deps.cloud(apiKey), hooks), plan)
    let deploymentId: string
    try {
      deploymentId = await create()
    } catch (err) {
      if (!gone(err)) throw err
      // The environment noted down has gone, or belongs to another API key. Make it again and try once more.
      hooks.saveSetup({ agents: {} })
      deploymentId = await create()
    }
    const now = this.deps.now?.() ?? Date.now()
    this.office.setRoutineCloud(routine.id, {
      agentId,
      deploymentId,
      sent: print,
      paused: false,
      since: new Date(now - CLOCK_SLACK_MS).toISOString(),
      seen: []
    })
    this.office.setRoutineTrouble(routine.id, undefined)
  }
}
