import Anthropic from '@anthropic-ai/sdk'
import { pendingFollowUp, taskConversation } from '@shared/tasks'
import { DEFAULT_SEARCH_LIMIT, type AgentDefinition, type Settings, type Task } from '@shared/types'

/** What the runner reports back while an agent works. */
export interface RunCallbacks {
  onStatus(activity: 'thinking' | 'researching' | 'writing', status: string): void
  onText(delta: string): void
  /** Called when the agent wants something sent. Returns the approval id. */
  onApprovalRequest(req: { channel: string; destination: string; content: string; reason: string }): string
}

export interface RunResult {
  output: string
  approvalsRequested: number
}

const APPROVAL_TOOL: Anthropic.Beta.BetaTool = {
  name: 'request_approval',
  description:
    'Ask the user to approve something that would go out into the world, like a social post, email or message. ' +
    "Nothing is sent until the user approves it. Use this once per item that needs sending, with the final text.",
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['channel', 'destination', 'content', 'reason'],
    properties: {
      channel: { type: 'string', description: 'Where it goes, e.g. "LinkedIn post", "Email", "X post".' },
      destination: { type: 'string', description: 'Recipient or place, e.g. an email address or "Company LinkedIn page".' },
      content: { type: 'string', description: 'The exact text to send.' },
      reason: { type: 'string', description: 'One line on why this should be sent.' }
    }
  }
}

const MAX_TURNS = 12

/** The search limit from settings, kept to a sensible whole number. */
export function searchBudget(limit: number | undefined): number {
  const n = Math.round(Number(limit))
  if (!Number.isFinite(n)) return DEFAULT_SEARCH_LIMIT
  return Math.min(50, Math.max(1, n))
}

export function searchBudgetNote(searches: number): string {
  return (
    `You can make up to ${searches} web searches for this piece of work. Plan them: start with the searches that matter most ` +
    'and make each query specific. If you run out, don\'t stop or apologise at length. Write up what you found, ' +
    'say plainly what you couldn\'t check and suggest what to look up next, so the user can send a follow-up.'
  )
}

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
  settings: Pick<Settings, 'model' | 'effort' | 'searchLimit'>,
  cb: RunCallbacks,
  signal?: AbortSignal
): Promise<RunResult> {
  try {
    return await runInner(apiKey, agent, task, settings, cb, signal)
  } catch (err) {
    throw friendlyError(err)
  }
}

async function runInner(
  apiKey: string,
  agent: AgentDefinition,
  task: Task,
  settings: Pick<Settings, 'model' | 'effort' | 'searchLimit'>,
  cb: RunCallbacks,
  signal?: AbortSignal
): Promise<RunResult> {
  const client = new Anthropic({ apiKey })

  const tools: Anthropic.Beta.BetaToolUnion[] = [APPROVAL_TOOL]
  let system = agent.systemPrompt
  if (agent.webSearch) {
    const searches = searchBudget(settings.searchLimit)
    tools.push({ type: 'web_search_20260318', name: 'web_search', max_uses: searches })
    // Telling the agent its budget lets it plan, so it doesn't run dry halfway through.
    system += `\n\n${searchBudgetNote(searches)}`
  }

  // The brief on its own, or the whole conversation so far when this is a follow-up.
  const messages: Anthropic.Beta.BetaMessageParam[] = taskConversation(task)
  const followUp = !!pendingFollowUp(task)

  let output = ''
  let approvalsRequested = 0

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    cb.onStatus('thinking', turn > 0 ? 'Thinking about next steps' : followUp ? 'Reading your follow-up' : 'Reading the brief')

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
          cb.onStatus('writing', 'Writing')
        } else if (block.type === 'tool_use' && block.name === 'request_approval') {
          cb.onStatus('writing', 'Preparing something for your approval')
        }
      }
    })
    stream.on('text', (delta) => {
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
    if (message.stop_reason !== 'tool_use' || toolUses.length === 0) break

    {
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = toolUses.map((use) => {
        if (use.name !== 'request_approval') {
          return { type: 'tool_result', tool_use_id: use.id, is_error: true, content: `Unknown tool ${use.name}` }
        }
        const input = use.input as Record<string, unknown>
        const fields = ['channel', 'destination', 'content', 'reason'] as const
        if (!fields.every((f) => typeof input[f] === 'string')) {
          return { type: 'tool_result', tool_use_id: use.id, is_error: true, content: 'Invalid input: all fields must be strings.' }
        }
        approvalsRequested++
        const id = cb.onApprovalRequest({
          channel: input.channel as string,
          destination: input.destination as string,
          content: input.content as string,
          reason: input.reason as string
        })
        return {
          type: 'tool_result',
          tool_use_id: use.id,
          content: `Queued for the user's approval (id ${id}). It has NOT been sent. Mention in your summary that it's waiting for approval.`
        }
      })
      messages.push({ role: 'user', content: results })
      output += '\n\n'
      cb.onText('\n\n')
    }
  }

  return { output: output.trim(), approvalsRequested }
}
