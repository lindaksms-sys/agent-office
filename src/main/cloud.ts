import Anthropic from '@anthropic-ai/sdk'
import { leadsForAgent } from '@shared/leads'
import { taskAsOneMessage, taskWords } from '@shared/tasks'
import { clockNote } from '@shared/threads'
import type { AgentDefinition, Lead, Settings, Task, TeamNote } from '@shared/types'
import { answerTool, readsFor, systemFor, toolSpecs, toolStatus, type AgentContext, type ToolSpec } from './agent-tools'
import { DETACH, Detached } from './detach'
import { friendlyError, READY_CHECK, READY_NOTE, runAgentTask, type RunCallbacks, type RunResult } from './runner'

/**
 * Runs an agent's task on Anthropic's cloud (Claude Managed Agents) instead of on this computer.
 *
 * The thinking, the web searches and the writing all happen on Anthropic's side, in a "session" that
 * carries on whether or not this app is open. The app's part is to start the session, show what it's
 * doing, and carry out the agent's tool calls that touch the user's own things: the Approvals list, the
 * leads list and the team's notes. Those wait for the app, so nothing is ever sent from the cloud.
 *
 * If the app closes mid-task the session id stays on the task, and the next launch reads everything the
 * session did in the meantime and carries on from there.
 */

/** Ids of what the app has made on Anthropic's side, so each is made once and used again. */
export interface CloudSetup {
  /** The environment every session runs in. */
  environmentId?: string
  /** Anthropic's agent id for each of the office's agents. */
  agents: Record<string, string>
}

/** One thing that happened in a session. Only the fields the app reads are named. */
export interface CloudEvent {
  id: string
  type: string
  [field: string]: unknown
}

export type CloudSend =
  | { type: 'user.message'; text: string }
  | { type: 'user.custom_tool_result'; id: string; text: string; isError?: boolean }
  | { type: 'user.tool_confirmation'; id: string; allow: boolean }
  | { type: 'user.interrupt' }

export interface NewSession {
  agentId: string
  environmentId: string
  title: string
  model: string
  effort: Settings['effort']
  system: string
  tools: ToolSpec[]
  webSearch: boolean
  /** The most the session may spend, in US dollars. 0 for no cap. */
  capDollars: number
  message: string
  metadata: Record<string, string>
}

/** The part of Anthropic's service the runner uses. Tests pass a stand-in. */
export interface CloudApi {
  findEnvironment(name: string): Promise<string | null>
  createEnvironment(name: string): Promise<string>
  findAgent(name: string): Promise<string | null>
  createAgent(name: string, description: string, model: string): Promise<string>
  createSession(session: NewSession): Promise<string>
  /** False when the session can't be found any more. */
  sessionExists(sessionId: string): Promise<boolean>
  /** Everything that has happened in the session, oldest first. */
  history(sessionId: string): AsyncIterable<CloudEvent>
  /** What happens from now on, as it happens. */
  stream(sessionId: string, signal?: AbortSignal): Promise<AsyncIterable<CloudEvent>>
  send(sessionId: string, events: CloudSend[]): Promise<void>
}

export const ENVIRONMENT_NAME = 'Agent Office'
export const cloudAgentName = (agent: AgentDefinition) => `Agent Office: ${agent.name}`

/** Thrown when the work itself can't go on, so there's nothing on Anthropic's side worth going back to. */
export class CloudFailure extends Error {}

/** Thrown when the app can't reach the work, which may be carrying on fine. Trying again picks it back up. */
export class LostTouch extends Error {}

/**
 * The tools an agent has on Anthropic's cloud: its own, which the app answers, and web search for the agents
 * that have it. Never the sandbox's command or file tools.
 */
export function cloudTools(tools: ToolSpec[], webSearch: boolean) {
  return [
    {
      type: 'agent_toolset_20260401' as const,
      default_config: { enabled: false },
      configs: webSearch ? [{ name: 'web_search' as const, enabled: true, permission_policy: { type: 'always_allow' as const } }] : []
    },
    ...tools.map((tool) => ({ type: 'custom' as const, name: tool.name, description: tool.description, input_schema: tool.input_schema }))
  ]
}

/** The spending cap in the shape Anthropic takes it: whole US cents, as text. */
export const cloudBudget = (capDollars: number) => ({
  type: 'limit' as const,
  max_list_cost: { amount: String(Math.round(capDollars * 100)), currency: 'USD' as const }
})

/** Anthropic's real service, through the official SDK. */
export function anthropicCloud(apiKey: string): CloudApi {
  const client = new Anthropic({ apiKey })
  const gone = (err: unknown) => err instanceof Anthropic.NotFoundError
  return {
    async findEnvironment(name) {
      for await (const env of client.beta.environments.list()) {
        if (env.name === name && !env.archived_at) return env.id
      }
      return null
    },
    async createEnvironment(name) {
      // Open networking is what lets web search reach any site, as it does on this computer. The sandbox's
      // own tools (running commands, reading and writing files) are switched off on every session, so
      // nothing runs in it that could use that access.
      const env = await client.beta.environments.create({ name, config: { type: 'cloud', networking: { type: 'unrestricted' } } })
      return env.id
    },
    async findAgent(name) {
      for await (const agent of client.beta.agents.list()) {
        if (agent.name === name && !agent.archived_at) return agent.id
      }
      return null
    },
    async createAgent(name, description, model) {
      // Each session says exactly what the agent is told and which tools it has, so this is only a name to run under.
      const agent = await client.beta.agents.create({ name, description, model })
      return agent.id
    },
    async createSession(s) {
      const session = await client.beta.sessions.create({
        agent: {
          type: 'agent_with_overrides',
          id: s.agentId,
          model: { id: s.model, effort: s.effort },
          system: s.system,
          tools: cloudTools(s.tools, s.webSearch)
        },
        environment_id: s.environmentId,
        title: s.title,
        metadata: s.metadata,
        initial_events: [{ type: 'user.message', content: [{ type: 'text', text: s.message }] }],
        ...(s.capDollars > 0 ? { budget: cloudBudget(s.capDollars) } : {})
      })
      return session.id
    },
    async sessionExists(sessionId) {
      try {
        const session = await client.beta.sessions.retrieve(sessionId)
        return !session.archived_at
      } catch (err) {
        if (gone(err)) return false
        throw err
      }
    },
    async *history(sessionId) {
      for await (const event of client.beta.sessions.events.list(sessionId, { order: 'asc' })) {
        yield event as unknown as CloudEvent
      }
    },
    async stream(sessionId, signal) {
      const stream = await client.beta.sessions.events.stream(sessionId, {}, { signal })
      return stream as unknown as AsyncIterable<CloudEvent>
    },
    async send(sessionId, events) {
      await client.beta.sessions.events.send(sessionId, {
        events: events.map((event) => {
          if (event.type === 'user.message') return { type: event.type, content: [{ type: 'text' as const, text: event.text }] }
          if (event.type === 'user.custom_tool_result') {
            return {
              type: event.type,
              custom_tool_use_id: event.id,
              content: [{ type: 'text' as const, text: event.text }],
              ...(event.isError ? { is_error: true } : {})
            }
          }
          if (event.type === 'user.tool_confirmation') {
            return { type: event.type, tool_use_id: event.id, result: event.allow ? ('allow' as const) : ('deny' as const) }
          }
          return { type: event.type }
        })
      })
    }
  }
}

/** Only one set-up at a time, so two agents starting together don't each make an environment. */
let settingUp: Promise<unknown> = Promise.resolve()

type SetupHooks = Pick<NonNullable<RunCallbacks['cloud']>, 'setup' | 'saveSetup'>

async function environmentFor(api: Pick<CloudApi, 'findEnvironment' | 'createEnvironment'>, hooks: SetupHooks): Promise<string> {
  const saved = hooks.setup().environmentId
  if (saved) return saved
  const environmentId = (await api.findEnvironment(ENVIRONMENT_NAME)) ?? (await api.createEnvironment(ENVIRONMENT_NAME))
  hooks.saveSetup({ ...hooks.setup(), environmentId })
  return environmentId
}

/** The environment every session runs in, made on first use. Takes its turn with anything else being set up. */
export function ensureEnvironment(api: Pick<CloudApi, 'findEnvironment' | 'createEnvironment'>, hooks: SetupHooks): Promise<string> {
  const work = settingUp.then(() => environmentFor(api, hooks))
  settingUp = work.catch(() => {})
  return work
}

async function ensureSetup(
  api: CloudApi,
  agent: AgentDefinition,
  model: string,
  hooks: NonNullable<RunCallbacks['cloud']>
): Promise<{ environmentId: string; agentId: string }> {
  const work = settingUp.then(async () => {
    const environmentId = await environmentFor(api, hooks)
    let setup = hooks.setup()
    let agentId = setup.agents[agent.id]
    if (!agentId) {
      const name = cloudAgentName(agent)
      agentId = (await api.findAgent(name)) ?? (await api.createAgent(name, `${agent.name}, ${agent.role}, in Agent Office.`, model))
      setup = hooks.setup()
      hooks.saveSetup({ ...setup, agents: { ...setup.agents, [agent.id]: agentId } })
    }
    return { environmentId, agentId }
  })
  settingUp = work.catch(() => {})
  return work
}

type CloudSettings = Pick<Settings, 'model' | 'effort' | 'cloudCap'> & AgentContext

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      done()
    })
  })

/** How many times in a row the line to Anthropic may drop before the run gives up. */
const DROPS_ALLOWED = 6
/** A line that stayed open this long before closing wasn't a failed connection. */
const QUIET_LINE_MS = 30_000

const textOf = (event: CloudEvent): string =>
  (Array.isArray(event.content) ? (event.content as { type?: string; text?: unknown }[]) : [])
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
    .join('')

function cloudError(err: unknown): Error {
  if (err instanceof CloudFailure || err instanceof LostTouch || err instanceof Detached) return err
  if (err instanceof Anthropic.PermissionDeniedError) {
    return new Error("Your API key isn't allowed to run agents on Anthropic's cloud. Switch back to this computer in Settings, or check the key in the Anthropic Console.")
  }
  if (err instanceof Anthropic.NotFoundError) {
    return new Error("Anthropic's cloud couldn't find what this task needs. Try the task again.")
  }
  return friendlyError(err)
}

export async function runCloudTask(
  apiKey: string,
  agent: AgentDefinition,
  task: Task,
  settings: CloudSettings,
  cb: RunCallbacks,
  signal?: AbortSignal,
  makeApi: (apiKey: string) => CloudApi = anthropicCloud,
  wait: (ms: number, signal?: AbortSignal) => Promise<void> = pause
): Promise<RunResult> {
  try {
    return await run(makeApi(apiKey), agent, task, settings, cb, signal, wait)
  } catch (err) {
    throw cloudError(err)
  }
}

/**
 * Told to an agent working on Anthropic's cloud. Its own tools are answered by the app, so a call to one
 * waits until the app is open. Leaving them to the end means the app being closed holds up as little as it can.
 */
export function cloudNote(agent: AgentDefinition, tools: ToolSpec[], leads: Lead[]): string {
  const names = tools.map((tool) => tool.name).join(', ')
  let note =
    `<working_away>\nYou're working on Anthropic's cloud, and the user's app may be closed while you work. ` +
    `These tools are answered by the app, so a call to one waits until the app is open again: ${names}. ` +
    `Do all of your research, thinking and writing first. Then make those calls at the end, together in one turn where you can.`
  if (agent.leads) {
    note +=
      `\n\nSo that you don't have to stop and ask, this is the leads list as it stood when you started. ` +
      `Work from it, and only call list_leads if you need it afresh.\n${leadsForAgent(leads)}`
  }
  return `${note}\n</working_away>`
}

async function startSession(
  api: CloudApi,
  agent: AgentDefinition,
  task: Task,
  settings: CloudSettings,
  cb: RunCallbacks,
  hooks: NonNullable<RunCallbacks['cloud']>
): Promise<string> {
  const tools = toolSpecs(agent, !!cb.onRemember, settings.projects, readsFor(settings))
  const session = async () => {
    const { environmentId, agentId } = await ensureSetup(api, agent, settings.model, hooks)
    return api.createSession({
      agentId,
      environmentId,
      title: task.title.slice(0, 200) || 'Task',
      model: settings.model,
      effort: settings.effort,
      system: `${systemFor(agent, settings, !!cb.onRemember, taskWords(task), true)}\n\n${cloudNote(agent, tools, agent.leads ? cb.getLeads() : [])}${agent.batches ? `\n\n${clockNote(Date.now())}` : ''}`,
      tools,
      webSearch: !!agent.webSearch,
      capDollars: Math.max(0, Number(settings.cloudCap) || 0),
      message: taskAsOneMessage(task, settings.edits),
      metadata: { app: 'agent-office', agent: agent.id, task: task.id }
    })
  }
  try {
    return await session()
  } catch (err) {
    if (!(err instanceof Anthropic.NotFoundError)) throw err
    // What was set up before is gone, or belongs to another API key. Set up again and try once more.
    hooks.saveSetup({ agents: {} })
    return session()
  }
}

async function run(
  api: CloudApi,
  agent: AgentDefinition,
  task: Task,
  settings: CloudSettings,
  cb: RunCallbacks,
  signal: AbortSignal | undefined,
  wait: (ms: number, signal?: AbortSignal) => Promise<void>
): Promise<RunResult> {
  const hooks = cb.cloud
  if (!hooks) throw new CloudFailure("This task can't run on Anthropic's cloud from here.")

  const handled = new Set<string>(task.cloud?.handled ?? [])
  let queued = task.cloud?.queued ?? 0
  let sessionId = task.cloud?.sessionId ?? ''
  const resuming = !!sessionId

  if (sessionId) {
    cb.onStatus('thinking', "Catching up with the work on Anthropic's cloud")
    if (!(await api.sessionExists(sessionId))) {
      // Nothing to go back to, so the work starts again from the brief.
      sessionId = ''
      handled.clear()
      queued = 0
      hooks.saveRun(null)
    }
  }
  if (!sessionId) {
    cb.onStatus('thinking', "Starting up on Anthropic's cloud")
    sessionId = await startSession(api, agent, task, settings, cb, hooks)
    hooks.saveRun({ sessionId, handled: [], queued: 0 })
  }

  let output = ''
  /** True once the agent has been asked whether it left a finished piece out of Approvals. What it writes after that isn't shown. */
  let checking = false
  let done = false
  /** The last thing a session said went wrong. Most are retried on Anthropic's side, so it only matters if the session gives up. */
  let trouble = ''
  /** Where the session stands, as far as the events read so far say. `null` while it's working. */
  let standing: { idle: string } | { ended: true } | null = null

  const seen = new Set<string>()
  /** The agent's tool calls that nothing has answered yet. */
  const calls = new Map<string, CloudEvent>()
  const answered = new Set<string>()
  /** Web tool calls held for a yes or no. */
  const asks = new Map<string, CloudEvent>()

  /** Takes in one event. `live` is false for events read back from the session's history. Returns false for one already taken in. */
  const take = (event: CloudEvent, live: boolean): boolean => {
    // Previews of a message still being written share its id. The finished message is the one to keep.
    if (typeof event.type !== 'string' || event.type.startsWith('event_')) return false
    if (seen.has(event.id)) return false
    seen.add(event.id)
    switch (event.type) {
      case 'user.message':
        standing = null
        if (textOf(event) === READY_CHECK) checking = true
        break
      case 'user.custom_tool_result': {
        const id = String(event.custom_tool_use_id ?? '')
        answered.add(id)
        calls.delete(id)
        standing = null
        break
      }
      case 'user.tool_confirmation':
        asks.delete(String(event.tool_use_id ?? ''))
        standing = null
        break
      case 'agent.message': {
        const words = textOf(event)
        if (!words || checking) break
        const piece = (output ? '\n\n' : '') + words
        output += piece
        cb.onText(piece)
        if (live) cb.onStatus('writing', 'Writing')
        break
      }
      case 'agent.thinking':
        if (live) cb.onStatus('thinking', checking ? 'Checking nothing was left out of your Approvals' : 'Thinking')
        break
      case 'agent.tool_use':
        if (event.evaluated_permission === 'ask') asks.set(event.id, event)
        else if (live && event.name === 'web_search') cb.onStatus('researching', 'Searching the web')
        break
      case 'agent.custom_tool_use':
        if (!answered.has(event.id)) calls.set(event.id, event)
        break
      case 'session.status_running':
      case 'session.status_rescheduled':
        standing = null
        break
      case 'session.status_idle':
        standing = { idle: String((event.stop_reason as { type?: unknown } | undefined)?.type ?? '') }
        break
      case 'session.status_terminated':
      case 'session.deleted':
        standing = { ended: true }
        break
      case 'session.error': {
        const message = (event.error as { message?: unknown } | undefined)?.message
        if (typeof message === 'string' && message) trouble = message
        break
      }
    }
    return true
  }

  /** Acts on where things stand: answers what the agent is waiting for, or finishes. */
  const settle = async (): Promise<void> => {
    const replies: CloudSend[] = []
    for (const [id, call] of [...calls]) {
      calls.delete(id)
      answered.add(id)
      const name = String(call.name ?? '')
      if (handled.has(id)) {
        // Carried out before the app last closed, but the agent never heard. Don't do it twice.
        replies.push({ type: 'user.custom_tool_result', id, text: 'Done. Carry on from here.' })
        continue
      }
      const doing = toolStatus(name)
      if (doing) cb.onStatus(doing.activity, doing.status)
      const answer = await answerTool(agent, name, (call.input ?? {}) as Record<string, unknown>, cb)
      handled.add(id)
      if (answer.queued) queued++
      // Noted before the agent is told, so a crash in between can't lead to the same thing being done again.
      hooks.saveRun({ sessionId, handled: [...handled], queued })
      replies.push({ type: 'user.custom_tool_result', id, text: answer.content, ...(answer.isError ? { isError: true } : {}) })
    }
    for (const [id, ask] of [...asks]) {
      asks.delete(id)
      // Searching the web is the only built-in tool these agents have. Anything else is refused.
      replies.push({ type: 'user.tool_confirmation', id, allow: ask.name === 'web_search' })
    }
    if (replies.length > 0) {
      standing = null
      await api.send(sessionId, replies)
      return
    }

    const now = standing as { idle: string } | { ended: true } | null
    if (!now) return
    if ('ended' in now) {
      throw new CloudFailure(trouble ? `The work stopped on Anthropic's cloud: ${trouble}` : "The work stopped on Anthropic's cloud before it was finished. Try the task again.")
    }
    if (now.idle === 'requires_action') return
    if (now.idle === 'refusal') throw new CloudFailure('Claude declined this task. Try rewording the brief.')
    if (now.idle === 'budget_reached') {
      throw new CloudFailure(
        `This task reached its spending cap${settings.cloudCap ? ` of $${settings.cloudCap}` : ''} before it finished. Raise the cap in Settings and try it again.`
      )
    }
    if (now.idle === 'retries_exhausted') {
      throw new CloudFailure(trouble ? `Claude ran into a problem: ${trouble}` : 'Claude ran into a problem it couldn\'t get past. Try the task again in a few minutes.')
    }
    // The agent has finished its turn.
    if (agent.sendsOut && !checking && queued === 0 && output.trim()) {
      checking = true
      standing = null
      cb.onStatus('thinking', 'Checking nothing was left out of your Approvals')
      await api.send(sessionId, [{ type: 'user.message', text: READY_CHECK }])
      return
    }
    done = true
  }

  let drops = 0
  let caughtUp = false
  while (!done) {
    try {
      if (signal?.aborted) throw new Anthropic.APIUserAbortError()
      // Open the live line first, then read the history, so nothing falls between the two.
      const live = await api.stream(sessionId, signal)
      const opened = Date.now()
      const before = seen.size
      for await (const event of api.history(sessionId)) take(event, false)
      if (!caughtUp) {
        caughtUp = true
        if (resuming) cb.onStatus(output ? 'writing' : 'thinking', "Picked the work back up from Anthropic's cloud")
      }
      await settle()
      if (done) break
      for await (const event of live) {
        if (signal?.aborted) throw new Anthropic.APIUserAbortError()
        if (!take(event, true)) continue
        drops = 0
        await settle()
        if (done) break
      }
      if (done) break
      // The line closed without the work finishing. Count it as a drop unless something new came through,
      // or it had been open a good while: long quiet stretches are normal while an agent thinks.
      if (seen.size > before || Date.now() - opened > QUIET_LINE_MS) drops = 0
      throw new Anthropic.APIConnectionError({ message: 'The line closed.' })
    } catch (err) {
      if (signal?.aborted) {
        if (signal.reason === DETACH) throw new Detached()
        // The user stopped the task, so stop the work on Anthropic's side too. Best effort: the task is going either way.
        void api.send(sessionId, [{ type: 'user.interrupt' }]).catch(() => {})
        hooks.saveRun(null)
        throw new CloudFailure('Stopped.')
      }
      const dropped =
        err instanceof Anthropic.APIConnectionError ||
        err instanceof Anthropic.RateLimitError ||
        err instanceof Anthropic.InternalServerError
      if (!dropped) {
        // Work that can't go on isn't worth going back to. Anything else leaves the session to be picked up again.
        if (err instanceof CloudFailure) hooks.saveRun(null)
        throw err
      }
      if (++drops > DROPS_ALLOWED) {
        throw new LostTouch("Lost touch with Anthropic's cloud. The work may still be going there. Check your internet connection, then try again to pick it back up.")
      }
      await wait(Math.min(30_000, 1000 * 2 ** (drops - 1)), signal)
    }
  }

  if (checking && queued > 0) {
    output = `${output.trim()}\n\n${READY_NOTE}`
    cb.onText(`\n\n${READY_NOTE}`)
  }
  hooks.saveRun(null)
  return { output: output.trim(), approvalsRequested: queued }
}

type AnySettings = CloudSettings & Pick<Settings, 'runsOn'>

/**
 * Runs a task wherever the user has chosen. Work already under way on Anthropic's cloud is always picked
 * back up there, whatever the setting says now.
 */
export function runTask(
  apiKey: string,
  agent: AgentDefinition,
  task: Task,
  settings: AnySettings,
  cb: RunCallbacks,
  signal: AbortSignal
): Promise<RunResult> {
  return task.cloud || settings.runsOn === 'cloud'
    ? runCloudTask(apiKey, agent, task, settings, cb, signal)
    : runAgentTask(apiKey, agent, task, settings, cb, signal)
}
