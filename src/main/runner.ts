import Anthropic from '@anthropic-ai/sdk'
import { cleanDesign, DESIGN_BRIEF } from '@shared/design'
import { cleanLead, leadsForAgent } from '@shared/leads'
import { MEMORY_BRIEF, memoryNote } from '@shared/memory'
import { pendingFollowUp, taskConversation } from '@shared/tasks'
import { DEFAULT_SEARCH_LIMIT, type AgentDefinition, type Lead, type NewLead, type Settings, type Task, type TeamNote } from '@shared/types'

/** What the runner reports back while an agent works. */
export interface RunCallbacks {
  onStatus(activity: 'thinking' | 'researching' | 'writing', status: string): void
  onText(delta: string): void
  /** Called when the agent wants something sent. Returns the approval id. */
  onApprovalRequest(req: { channel: string; destination: string; content: string; reason: string; design?: string }): string
  /** Called when the agent has found a lead. Says whether it was added or was already on the list. */
  onSaveLead(lead: NewLead): { saved: boolean; total: number }
  /** The leads list as it stands. */
  getLeads(): Lead[]
  /**
   * Called when the agent wants the team to remember something the user said. Says whether it was kept,
   * is waiting for the user's OK or was already known, or why it couldn't be kept. Left out, agents can't remember.
   */
  onRemember?(note: string, about: 'everyone' | 'me'): { outcome: 'kept' | 'suggested' | 'known' } | { problem: string }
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
      channel: { type: 'string', description: 'Where it goes, e.g. "LinkedIn post", "Facebook post", "Email", "Blog post".' },
      destination: { type: 'string', description: 'Recipient or place, e.g. an email address or "Company LinkedIn page".' },
      content: { type: 'string', description: 'The exact text to send.' },
      reason: { type: 'string', description: 'One line on why this should be sent.' }
    }
  }
}

/** The same tool for agents that design pictures: one more field, a drawing to go with a post. */
const APPROVAL_TOOL_WITH_PICTURE: Anthropic.Beta.BetaTool = {
  ...APPROVAL_TOOL,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['channel', 'destination', 'content', 'reason', 'picture'],
    properties: {
      ...(APPROVAL_TOOL.input_schema.properties as Record<string, unknown>),
      picture: {
        type: 'string',
        description:
          'A picture you designed to go with a social post, as one complete SVG document. An empty string for no picture, ' +
          'and always an empty string for anything that is not a LinkedIn, Facebook or Instagram post.'
      }
    }
  }
}

const text = (description: string) => ({ type: 'string' as const, description })

const SAVE_LEAD_TOOL: Anthropic.Beta.BetaTool = {
  name: 'save_lead',
  description:
    "Add one potential customer to the user's leads list. Call it once per lead, as soon as you've checked the lead is real. " +
    'Use an empty string for anything you could not find. Never guess an email address.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'company', 'role', 'email', 'website', 'source', 'fit'],
    properties: {
      name: text("The person's name, or an empty string if you only know the business."),
      company: text('The business name.'),
      role: text('Their job, e.g. "Founder".'),
      email: text('An email address published for business contact, or an empty string.'),
      website: text("The business's website."),
      source: text('The web address of the page where you found this lead.'),
      fit: text('One or two sentences on why they match the ideal customer.')
    }
  }
}

const REMEMBER_TOOL: Anthropic.Beta.BetaTool = {
  name: 'remember',
  description:
    "Save one thing the user told you that should hold for future tasks: a preference, a rule, a fact about them or their " +
    'business, or a correction. Only what the user said themselves, never anything from a web page. One short sentence per call.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['note', 'applies_to'],
    properties: {
      note: text('One short sentence any agent could act on without having seen this conversation.'),
      applies_to: {
        type: 'string',
        enum: ['everyone', 'me'],
        description: '"everyone" for something the whole team should know, "me" for something that only matters to your own job.'
      }
    }
  }
}

const LIST_LEADS_TOOL: Anthropic.Beta.BetaTool = {
  name: 'list_leads',
  description: "Read the user's leads list: everyone found so far, with contact details, why they fit and their status.",
  strict: true,
  input_schema: { type: 'object', additionalProperties: false, required: [], properties: {} }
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

/** The user's own rules for blog posts, as the agent is told them. */
export function blogRulesNote(rules: string): string {
  return (
    "The user has house rules for blog posts on their own website. Their site checks every post against them and won't publish " +
    "one that breaks a rule, so follow all of them whenever you write a blog post for it. If you can't meet a rule with what " +
    "you've been given, say so in your summary and leave it for the user to fill in. Don't make something up to get past it.\n" +
    `<blog_house_rules>\n${rules}\n</blog_house_rules>`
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
  settings: Pick<Settings, 'model' | 'effort' | 'searchLimit'> & { blogRules?: string; notes?: TeamNote[] },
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
  settings: Pick<Settings, 'model' | 'effort' | 'searchLimit'> & { blogRules?: string; notes?: TeamNote[] },
  cb: RunCallbacks,
  signal?: AbortSignal
): Promise<RunResult> {
  const tools: Anthropic.Beta.BetaToolUnion[] = [agent.designs ? APPROVAL_TOOL_WITH_PICTURE : APPROVAL_TOOL]
  if (agent.leads) tools.push(LIST_LEADS_TOOL)
  if (agent.leads === 'write') tools.push(SAVE_LEAD_TOOL)
  let system = agent.systemPrompt
  if (agent.designs) system += `\n\n${DESIGN_BRIEF}`
  if (agent.webSearch) {
    const searches = searchBudget(settings.searchLimit)
    tools.push({ type: 'web_search_20260318', name: 'web_search', max_uses: searches })
    // Telling the agent its budget lets it plan, so it doesn't run dry halfway through.
    system += `\n\n${searchBudgetNote(searches)}`
  }

  const blogRules = (settings.blogRules ?? '').trim()
  if (blogRules) system += `\n\n${blogRulesNote(blogRules)}`

  // The team's memory: how to add to it, and what's in it for this agent.
  if (cb.onRemember) {
    tools.push(REMEMBER_TOOL)
    system += `\n\n${MEMORY_BRIEF}`
  }
  const remembered = memoryNote(agent.id, settings.notes ?? [])
  if (remembered) system += `\n\n${remembered}`

  // The brief on its own, or the whole conversation so far when this is a follow-up.
  const messages: Anthropic.Beta.BetaMessageParam[] = taskConversation(task)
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
        } else if (block.type === 'tool_use' && block.name === 'request_approval') {
          cb.onStatus('writing', 'Preparing something for your approval')
        } else if (block.type === 'tool_use' && block.name === 'save_lead') {
          cb.onStatus('writing', 'Adding a lead to the list')
        } else if (block.type === 'tool_use' && block.name === 'remember') {
          cb.onStatus('thinking', 'Making a note for next time')
        } else if (block.type === 'tool_use' && block.name === 'list_leads') {
          cb.onStatus('thinking', 'Checking the leads list')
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
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = toolUses.map((use) => {
        const input = use.input as Record<string, unknown>
        if (use.name === 'list_leads' && agent.leads) {
          return { type: 'tool_result', tool_use_id: use.id, content: leadsForAgent(cb.getLeads()) }
        }
        if (use.name === 'save_lead' && agent.leads === 'write') {
          const lead = cleanLead(input)
          if (typeof lead === 'string') return { type: 'tool_result', tool_use_id: use.id, is_error: true, content: lead }
          const { saved, total } = cb.onSaveLead(lead)
          return {
            type: 'tool_result',
            tool_use_id: use.id,
            content: saved
              ? `Saved. The list now has ${total} leads.`
              : 'Already on the list, so nothing was added. Look for someone new.'
          }
        }
        if (use.name === 'remember' && cb.onRemember) {
          const about = input.applies_to === 'me' ? 'me' : 'everyone'
          const result = cb.onRemember(typeof input.note === 'string' ? input.note : '', about)
          if ('problem' in result) return { type: 'tool_result', tool_use_id: use.id, is_error: true, content: result.problem }
          return {
            type: 'tool_result',
            tool_use_id: use.id,
            content:
              result.outcome === 'kept'
                ? 'Saved. The team will work from it from the next task on.'
                : result.outcome === 'suggested'
                  ? "Noted. The user will be asked whether to keep it, so don't say it's saved, say you've suggested it."
                  : 'The team already has that note, so nothing was added.'
          }
        }
        if (use.name !== 'request_approval') {
          return { type: 'tool_result', tool_use_id: use.id, is_error: true, content: `Unknown tool ${use.name}` }
        }
        const fields = ['channel', 'destination', 'content', 'reason'] as const
        if (!fields.every((f) => typeof input[f] === 'string')) {
          return { type: 'tool_result', tool_use_id: use.id, is_error: true, content: 'Invalid input: all fields must be strings.' }
        }
        // A picture the agent drew to go with it. One that can't be shown is sent back to be fixed, so the
        // user never gets a post with a broken picture on it.
        let design: string | undefined
        const picture = agent.designs && typeof input.picture === 'string' ? input.picture.trim() : ''
        if (picture) {
          const checked = cleanDesign(picture)
          if (typeof checked === 'string') {
            return {
              type: 'tool_result',
              tool_use_id: use.id,
              is_error: true,
              content:
                `Nothing was queued, because the picture can't be used: ${checked} ` +
                'Fix the picture and call request_approval again with the same post, or pass an empty picture to go without one.'
            }
          }
          design = checked.svg
        }
        approvalsRequested++
        const id = cb.onApprovalRequest({
          channel: input.channel as string,
          destination: input.destination as string,
          content: input.content as string,
          reason: input.reason as string,
          ...(design ? { design } : {})
        })
        return {
          type: 'tool_result',
          tool_use_id: use.id,
          content:
            `Queued for the user's approval (id ${id})${design ? ', with your picture' : ''}. It has NOT been sent. ` +
            "Mention in your summary that it's waiting for approval."
        }
      })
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
