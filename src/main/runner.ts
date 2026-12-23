import Anthropic from '@anthropic-ai/sdk'
import { pendingFollowUp, taskConversation, taskWords } from '@shared/tasks'
import type { AgentDefinition, CloudRun, Lead, NewLead, Project, Settings, Task } from '@shared/types'
import { answerTool, readsFor, searchBudget, systemFor, toolSpecs, toolStatus, type AgentContext } from './agent-tools'
import { clockNote, type BatchRequest } from '@shared/batches'
import type { CloudSetup } from './cloud'

export { blogRulesNote, searchBudget, searchBudgetNote } from './agent-tools'

/** What the runner reports back while an agent works. */
export interface RunCallbacks {
  onStatus(activity: 'thinking' | 'researching' | 'writing', status: string): void
  onText(delta: string): void
  /** Called when the agent wants something sent. Returns the approval id. */
  onApprovalRequest(req: { channel: string; destination: string; content: string; reason: string; design?: string; screenshot?: string }): string
  /** Called when the agent wants a batch of posts approved in one go, each with its own time. Left out, agents can't ask. */
  onBatchRequest?(batch: BatchRequest): void
  /** Called when the agent has found a lead. Says whether it was added or was already on the list. */
  onSaveLead(lead: NewLead): { saved: boolean; total: number }
  /** The leads list as it stands. */
  getLeads(): Lead[]
  /** The user's projects as they stand. Left out, agents can't read any. */
  getProjects?(): Project[]
  /** Reads the user's n8n, answering in words for the agent. Left out when n8n isn't connected. */
  n8n?: { list(): Promise<string>; read(ref: string): Promise<string> }
  /** Reads the user's GitHub, answering in words for the agent. Left out when GitHub isn't connected. */
  github?: { list(): Promise<string>; read(ref: string): Promise<string>; file(ref: string, path: string): Promise<string> }
  /** Reads the folders the user shared, answering in words for the agent. Left out when none are shared. */
  folders?: { list(folder: string, sub: string): Promise<string>; read(folder: string, path: string): Promise<string> }
  /**
   * Called when the agent wants the team to remember something the user said. Says whether it was kept,
   * is waiting for the user's OK or was already known, or why it couldn't be kept. Left out, agents can't remember.
   */
  onRemember?(note: string, about: 'everyone' | 'me'): { outcome: 'kept' | 'suggested' | 'known' } | { problem: string }
  /** What a run on Anthropic's cloud needs kept between launches of the app. Left out, work can only run on this computer. */
  cloud?: {
    /** What the app has already set up on Anthropic's side. */
    setup(): CloudSetup
    saveSetup(setup: CloudSetup): void
    /** Notes where this task's work can be found again. `null` once there's nothing to go back to. */
    saveRun(run: CloudRun | null): void
  }
}

export interface RunResult {
  output: string
  approvalsRequested: number
}

/**
 * Asked once, quietly, when an agent whose job is things that go out finishes without putting
 * anything up for approval. Agents sometimes write the finished post into their answer and stop
 * there, and then it never reaches the user's Approvals list.
 */
export const READY_CHECK =
  'A check from the app, not from the user: you finished without calling request_approval, so nothing has reached ' +
  "the user's Approvals list. If your answers so far contain a finished piece that's meant to go out, with no blanks, " +
  'placeholders or questions still open, call request_approval for it now, once per piece, with the exact final text. ' +
  "If nothing is ready to go out yet, reply with just the word NOTHING. Don't write anything else: the user won't see this reply."

/** Added to the agent's answer when the check above put something up for approval. */
export const READY_NOTE = "I've put this in your Approvals list. Nothing goes out until you approve it."

/** The part of the Claude client the runner uses. Tests pass a stand-in. */
export type ClaudeClient = Pick<Anthropic, 'beta'>

/** A cap on back-and-forth with Claude in one run, so a confused agent can't loop forever. */
const MAX_TURNS = 24

/** Turn API errors into something a non-developer can act on. */
export function friendlyError(err: unknown): Error {
  if (err instanceof Anthropic.AuthenticationError) return new Error("Your API key wasn't accepted. Check it in Settings.")
  if (err instanceof Anthropic.PermissionDeniedError) return new Error("Your API key doesn't have access to this model.")
  if (err instanceof Anthropic.RateLimitError) return new Error("Claude's rate limit was hit. Wait a minute and try again.")
  if (err instanceof Anthropic.NotFoundError) return new Error('That model is not available on your account. Pick another in Settings.')
  if (err instanceof Anthropic.APIUserAbortError) return new Error('Stopped.')
  if (err instanceof Anthropic.APIConnectionError) return new Error("Couldn't reach Claude. Check your internet connection.")
  if (err instanceof Anthropic.APIError) return new Error(`Claude returned an error (${err.status ?? 'unknown'}): ${err.message}`)
  return err instanceof Error ? err : new Error(String(err))
}

export async function runAgentTask(
  apiKey: string,
  agent: AgentDefinition,
  task: Task,
  settings: Pick<Settings, 'model' | 'effort'> & AgentContext,
  cb: RunCallbacks,
  signal?: AbortSignal,
  makeClient: (apiKey: string) => ClaudeClient = (key) => new Anthropic({ apiKey: key })
): Promise<RunResult> {
  try {
    return await runInner(makeClient(apiKey), agent, task, settings, cb, signal)
  } catch (err) {
    throw friendlyError(err)
  }
}

async function runInner(
  client: ClaudeClient,
  agent: AgentDefinition,
  task: Task,
  settings: Pick<Settings, 'model' | 'effort'> & AgentContext,
  cb: RunCallbacks,
  signal?: AbortSignal
): Promise<RunResult> {
  const tools: Anthropic.Beta.BetaToolUnion[] = toolSpecs(agent, !!cb.onRemember, settings.projects, readsFor(settings)).map((spec) => ({ ...spec, strict: true }))
  if (agent.webSearch) tools.push({ type: 'web_search_20260318', name: 'web_search', max_uses: searchBudget(settings.searchLimit) })
  const system = systemFor(agent, settings, !!cb.onRemember, taskWords(task)) + (agent.batches ? `\n\n${clockNote(Date.now())}` : '')

  // The brief on its own, or the whole conversation so far when this is a follow-up.
  const messages: Anthropic.Beta.BetaMessageParam[] = taskConversation(task, settings.edits)
  const followUp = !!pendingFollowUp(task)

  let output = ''
  let approvalsRequested = 0
  /** True once the agent has been asked whether it left a finished piece out of Approvals. What it writes after that isn't shown. */
  let checking = false

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    cb.onStatus(
      'thinking',
      checking
        ? 'Checking nothing was left out of your Approvals'
        : turn > 0
          ? 'Thinking about next steps'
          : followUp
            ? 'Reading your follow-up'
            : 'Reading the brief'
    )

    const stream = client.beta.messages.stream(
      {
        model: settings.model,
        max_tokens: 64000,
        system,
        tools,
        messages,
        output_config: { effort: settings.effort },
        // If a request is declined by a safety classifier, let the API retry on a suitable model.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default'
      },
      { signal }
    )

    stream.on('streamEvent', (event) => {
      if (event.type === 'content_block_start') {
        const block = event.content_block
        if (block.type === 'server_tool_use' && block.name === 'web_search') {
          cb.onStatus('researching', 'Searching the web')
        } else if (block.type === 'text') {
          if (!checking) cb.onStatus('writing', 'Writing')
        } else if (block.type === 'tool_use') {
          const doing = toolStatus(block.name)
          if (doing) cb.onStatus(doing.activity, doing.status)
        }
      }
    })
    stream.on('text', (delta) => {
      if (checking) return
      output += delta
      cb.onText(delta)
    })

    const message = await stream.finalMessage()

    if (message.stop_reason === 'refusal') {
      throw new Error('Claude declined this task. Try rewording the brief.')
    }

    messages.push({ role: 'assistant', content: message.content })

    if (message.stop_reason === 'pause_turn') {
      // A long server-side tool turn paused. Send the conversation back so it carries on.
      continue
    }

    const toolUses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
    if (message.stop_reason !== 'tool_use' || toolUses.length === 0) {
      const finished = message.stop_reason === 'end_turn' && message.content.length > 0
      if (agent.sendsOut && finished && !checking && approvalsRequested === 0 && output.trim()) {
        checking = true
        messages.push({ role: 'user', content: READY_CHECK })
        continue
      }
      break
    }

    {
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
      // One at a time, in order, so two approvals or leads from one turn land in the order the agent gave them.
      for (const use of toolUses) {
        const answer = await answerTool(agent, use.name, use.input as Record<string, unknown>, cb)
        if (answer.queued) approvalsRequested++
        results.push({ type: 'tool_result', tool_use_id: use.id, content: answer.content, ...(answer.isError ? { is_error: true } : {}) })
      }
      messages.push({ role: 'user', content: results })
      if (!checking) {
        output += '\n\n'
        cb.onText('\n\n')
      }
    }
  }

  if (checking && approvalsRequested > 0) {
    output = `${output.trim()}\n\n${READY_NOTE}`
    cb.onText(`\n\n${READY_NOTE}`)
  }

  return { output: output.trim(), approvalsRequested }
}
