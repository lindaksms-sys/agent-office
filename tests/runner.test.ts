import { describe, expect, it, vi } from 'vitest'
import { AGENTS } from '../src/shared/agents'
import { READY_CHECK, READY_NOTE, runAgentTask, type ClaudeClient, type RunCallbacks } from '../src/main/runner'
import type { Task } from '../src/shared/types'

type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }

interface Reply {
  content: Block[]
  stop_reason: 'end_turn' | 'tool_use'
}

/** A stand-in for Claude that gives the next canned reply each time it's called and keeps what it was sent. */
function fakeClaude(replies: Reply[]) {
  const requests: { messages: { role: string; content: unknown }[]; system: string; tools: { name?: string; input_schema?: { required?: string[] } }[] }[] = []
  const client = {
    beta: {
      messages: {
        stream(params: { messages: { role: string; content: unknown }[]; system: string; tools: { name?: string }[] }) {
          // Copy the conversation as it was at this call: the runner keeps adding to the same list.
          requests.push({ system: params.system, messages: [...params.messages], tools: params.tools })
          const reply = replies[requests.length - 1]
          if (!reply) throw new Error('Claude was called more often than the test expected')
          const handlers: Record<string, ((arg: never) => void)[]> = {}
          return {
            on(event: string, handler: (arg: never) => void) {
              ;(handlers[event] ??= []).push(handler)
              return this
            },
            async finalMessage() {
              for (const block of reply.content) {
                for (const h of handlers.streamEvent ?? []) h({ type: 'content_block_start', content_block: block } as never)
                if (block.type === 'text') for (const h of handlers.text ?? []) h(block.text as never)
              }
              return reply
            }
          }
        }
      }
    }
  } as unknown as ClaudeClient
  return { client, requests }
}

function callbacks() {
  const shown: string[] = []
  const statuses: string[] = []
  const approvals: { channel: string; destination: string; content: string; reason: string; design?: string }[] = []
  const cb: RunCallbacks = {
    onStatus: (_activity, status) => void statuses.push(status),
    onText: (delta) => void shown.push(delta),
    onApprovalRequest: (req) => {
      approvals.push(req)
      return `approval-${approvals.length}`
    },
    onSaveLead: vi.fn(),
    getLeads: () => []
  }
  return { cb, shown, statuses, approvals }
}

function task(over: Partial<Task> = {}): Task {
  return {
    id: 't1',
    title: 'LinkedIn post about this week',
    brief: 'Write a short LinkedIn post about what I shipped this week.',
    assignee: 'social',
    workedBy: 'social',
    tags: [],
    status: 'in-progress',
    output: '',
    followUps: [],
    createdAt: 0,
    updatedAt: 0,
    ...over
  }
}

const sol = AGENTS.find((a) => a.id === 'social')!
const rae = AGENTS.find((a) => a.id === 'research')!
const settings = { model: 'claude-opus-5-5', effort: 'medium', searchLimit: 5 } as const

const POST = 'This week I shipped the booking page. Here is what I learned.'
const post = {
  channel: 'LinkedIn post',
  destination: 'My LinkedIn profile',
  content: POST,
  reason: 'The post you asked for.'
}

function run(agent: typeof sol, t: Task, replies: Reply[]) {
  const claude = fakeClaude(replies)
  const seen = callbacks()
  const result = runAgentTask('key', agent, t, settings, seen.cb, undefined, () => claude.client)
  return { result, ...claude, ...seen }
}

describe('getting finished pieces into Approvals', () => {
  it('asks a posting agent once when it wrote the post into its answer and stopped', async () => {
    const r = run(sol, task(), [
      { content: [{ type: 'text', text: `Here's your post:\n\n${POST}` }], stop_reason: 'end_turn' },
      { content: [{ type: 'tool_use', id: 'u1', name: 'request_approval', input: post }], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: 'Done, it is waiting for approval.' }], stop_reason: 'end_turn' }
    ])
    const result = await r.result
    expect(r.approvals).toEqual([post])
    expect(result.approvalsRequested).toBe(1)
    // The check is the last thing Claude was sent on the second call.
    expect(r.requests).toHaveLength(3)
    expect(r.requests[1].messages.at(-1)).toEqual({ role: 'user', content: READY_CHECK })
    // The user sees the answer and a line saying where the post is now, and nothing of the back and forth.
    expect(result.output).toBe(`Here's your post:\n\n${POST}\n\n${READY_NOTE}`)
    expect(r.shown.join('')).toBe(`Here's your post:\n\n${POST}\n\n${READY_NOTE}`)
    expect(r.statuses).toContain('Checking nothing was left out of your Approvals')
  })

  it('does the same after a follow-up', async () => {
    const asked = task({
      output: 'I need to know what you shipped. What was it?',
      followUps: [{ ask: 'The booking page. Write it up.', reply: '', askedAt: 1 }]
    })
    const r = run(sol, asked, [
      { content: [{ type: 'text', text: POST }], stop_reason: 'end_turn' },
      { content: [{ type: 'tool_use', id: 'u1', name: 'request_approval', input: post }], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: 'Queued.' }], stop_reason: 'end_turn' }
    ])
    const result = await r.result
    expect(r.requests[0].messages.at(-1)).toEqual({
      role: 'user',
      content: 'Follow-up from the user:\n\nThe booking page. Write it up.'
    })
    expect(r.approvals).toEqual([post])
    expect(result.output).toBe(`${POST}\n\n${READY_NOTE}`)
  })

  it('leaves the answer alone when nothing is ready yet', async () => {
    const r = run(sol, task(), [
      { content: [{ type: 'text', text: 'What did you ship this week?' }], stop_reason: 'end_turn' },
      { content: [{ type: 'text', text: 'NOTHING' }], stop_reason: 'end_turn' }
    ])
    const result = await r.result
    expect(r.requests).toHaveLength(2)
    expect(r.approvals).toEqual([])
    expect(result).toEqual({ output: 'What did you ship this week?', approvalsRequested: 0 })
    expect(r.shown.join('')).toBe('What did you ship this week?')
  })

  it("doesn't ask when the agent already put its post up for approval", async () => {
    const r = run(sol, task(), [
      {
        content: [
          { type: 'text', text: 'Here it is.' },
          { type: 'tool_use', id: 'u1', name: 'request_approval', input: post }
        ],
        stop_reason: 'tool_use'
      },
      { content: [{ type: 'text', text: "It's waiting for your OK." }], stop_reason: 'end_turn' }
    ])
    const result = await r.result
    expect(r.requests).toHaveLength(2)
    expect(r.approvals).toEqual([post])
    expect(result.output).toBe("Here it is.\n\nIt's waiting for your OK.")
  })

  it("doesn't ask agents whose work mostly stays in the office", async () => {
    const r = run(rae, task({ assignee: 'research', workedBy: 'research' }), [
      { content: [{ type: 'text', text: 'Here is what I found.' }], stop_reason: 'end_turn' }
    ])
    await r.result
    expect(r.requests).toHaveLength(1)
  })

  it('only asks the agents who write posts and emails', () => {
    expect(AGENTS.filter((a) => a.sendsOut).map((a) => a.id)).toEqual(['social', 'outreach'])
  })

  it('tells every agent to put a finished piece up for approval straight away, follow-ups included', () => {
    for (const a of AGENTS) {
      expect(a.systemPrompt).toContain('call request_approval in that same answer')
      expect(a.systemPrompt).toContain('A follow-up from the user carries on the same piece of work')
    }
  })
})

describe('a picture designed for a post', () => {
  const PICTURE = '<svg viewBox="0 0 1200 1200"><rect width="1200" height="1200" fill="#123"/><text x="90" y="600" font-size="72">Shipped</text></svg>'
  const KEPT = PICTURE.replace('<svg', '<svg width="1200" height="1200" xmlns="http://www.w3.org/2000/svg"')
  const fields = (r: { requests: { tools: { name?: string; input_schema?: { required?: string[] } }[] }[] }) =>
    r.requests[0].tools.find((t) => t.name === 'request_approval')?.input_schema?.required

  it('is asked for from the social agent only, with how to draw one', async () => {
    const done: Reply[] = [{ content: [{ type: 'text', text: 'What did you ship this week?' }], stop_reason: 'end_turn' }]
    // The social agent is asked once more whether anything was left out of Approvals, hence the second reply.
    const social = run(sol, task(), [...done, { content: [{ type: 'text', text: 'Nothing is ready yet.' }], stop_reason: 'end_turn' }])
    await social.result
    expect(fields(social)).toContain('picture')
    expect(social.requests[0].system).toMatch(/one complete SVG document/)
    const research = run(rae, task({ assignee: 'research', workedBy: 'research' }), done)
    await research.result
    expect(fields(research)).not.toContain('picture')
    expect(research.requests[0].system).not.toMatch(/SVG/)
  })

  it('goes onto the approval, tidied, and the agent is told it went with the post', async () => {
    const r = run(sol, task(), [
      { content: [{ type: 'tool_use', id: 'u1', name: 'request_approval', input: { ...post, picture: PICTURE } }], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: 'It is waiting for approval, with a picture.' }], stop_reason: 'end_turn' }
    ])
    await r.result
    expect(r.approvals).toEqual([{ ...post, design: KEPT }])
    expect(JSON.stringify(r.requests[1].messages.at(-1))).toMatch(/with your picture/)
  })

  it('is left off when the agent sends an empty one', async () => {
    const r = run(sol, task(), [
      { content: [{ type: 'tool_use', id: 'u1', name: 'request_approval', input: { ...post, picture: '  ' } }], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: 'Waiting for approval.' }], stop_reason: 'end_turn' }
    ])
    await r.result
    expect(r.approvals).toEqual([post])
  })

  it('is sent back to be fixed when it cannot be shown, and nothing is queued until it can', async () => {
    const r = run(sol, task(), [
      {
        content: [{ type: 'tool_use', id: 'u1', name: 'request_approval', input: { ...post, picture: '<svg viewBox="0 0 1200 1200"><script>x</script></svg>' } }],
        stop_reason: 'tool_use'
      },
      { content: [{ type: 'tool_use', id: 'u2', name: 'request_approval', input: { ...post, picture: PICTURE } }], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: 'Waiting for approval.' }], stop_reason: 'end_turn' }
    ])
    const result = await r.result
    const sentBack = JSON.stringify(r.requests[1].messages.at(-1))
    expect(sentBack).toMatch(/Nothing was queued/)
    expect(sentBack).toMatch(/Scripts are not allowed/)
    expect(sentBack).toMatch(/"is_error":true/)
    expect(r.approvals).toEqual([{ ...post, design: KEPT }])
    expect(result.approvalsRequested).toBe(1)
  })

  it('is ignored from an agent that does not design', async () => {
    const r = run(rae, task({ assignee: 'research', workedBy: 'research' }), [
      { content: [{ type: 'tool_use', id: 'u1', name: 'request_approval', input: { ...post, picture: PICTURE } }], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: 'Waiting for approval.' }], stop_reason: 'end_turn' }
    ])
    await r.result
    expect(r.approvals).toEqual([post])
  })
})

describe("the team's memory", () => {
  const notes = [
    { id: 'n1', text: 'We help clinics take bookings on WhatsApp.', about: 'everyone', from: 'user', status: 'kept', createdAt: 1 },
    { id: 'n2', text: 'At most three hashtags.', about: 'social', from: 'user', status: 'kept', createdAt: 2 },
    { id: 'n3', text: 'Sign emails off with Linda.', about: 'outreach', from: 'user', status: 'kept', createdAt: 3 }
  ] as const
  const ask: Reply[] = [{ content: [{ type: 'text', text: 'What did you ship this week?' }], stop_reason: 'end_turn' }]

  function runWith(outcomes: ({ outcome: 'kept' | 'suggested' | 'known' } | { problem: string })[], replies: Reply[]) {
    const claude = fakeClaude(replies)
    const seen = callbacks()
    const remembered: { note: string; about: string }[] = []
    seen.cb.onRemember = (note, about) => {
      remembered.push({ note, about })
      return outcomes[remembered.length - 1]
    }
    const result = runAgentTask('key', rae, task({ assignee: 'research', workedBy: 'research' }), { ...settings, notes: [...notes] }, seen.cb, undefined, () => claude.client)
    return { result, ...claude, ...seen, remembered }
  }

  it('is given to the agent with how to add to it, and only the notes that are its own or for everyone', async () => {
    const r = runWith([], ask)
    await r.result
    const { system, tools } = r.requests[0]
    expect(tools.map((t) => t.name)).toContain('remember')
    expect(system).toMatch(/call the remember tool/)
    expect(system).toContain('<team_notes>\n- We help clinics take bookings on WhatsApp.\n</team_notes>')
    expect(system).not.toContain('three hashtags')
    expect(system).not.toContain('Linda')
  })

  it('is left out altogether when the app gives the agent no way to remember', async () => {
    const r = run(rae, task({ assignee: 'research', workedBy: 'research' }), ask)
    await r.result
    expect(r.requests[0].tools.map((t) => t.name)).not.toContain('remember')
    expect(r.requests[0].system).not.toMatch(/remember tool|team_notes/)
  })

  it('tells the agent what became of each note it tried to save', async () => {
    const use = (id: string, note: string, applies_to: string): Reply => ({
      content: [{ type: 'tool_use', id, name: 'remember', input: { note, applies_to } }],
      stop_reason: 'tool_use'
    })
    const r = runWith(
      [{ outcome: 'kept' }, { outcome: 'suggested' }, { outcome: 'known' }, { problem: 'The note is empty.' }],
      [
        use('u1', 'Never use hashtags.', 'everyone'),
        use('u2', 'Open with a question.', 'me'),
        use('u3', 'Never use hashtags.', 'everyone'),
        use('u4', '', 'somebody'),
        { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' }
      ]
    )
    await r.result
    expect(r.remembered).toEqual([
      { note: 'Never use hashtags.', about: 'everyone' },
      { note: 'Open with a question.', about: 'me' },
      { note: 'Never use hashtags.', about: 'everyone' },
      { note: '', about: 'everyone' }
    ])
    const told = (call: number) => JSON.stringify(r.requests[call].messages.at(-1))
    expect(told(1)).toMatch(/Saved\. The team will work from it/)
    expect(told(2)).toMatch(/will be asked whether to keep it/)
    expect(told(3)).toMatch(/already has that note/)
    expect(told(4)).toMatch(/"is_error":true/)
    expect(told(4)).toMatch(/The note is empty/)
    expect(r.statuses).toContain('Making a note for next time')
  })
})
