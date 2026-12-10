import { cleanDesign } from '@shared/design'
import { pendingFollowUp } from '@shared/tasks'
import type { AgentDefinition, NewLead, Task } from '@shared/types'
import type { RunCallbacks, RunResult } from './runner'

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new Error('Stopped.'))
    })
  })

/** A picture of the kind the social agent draws, so demo mode shows one on its post. */
export const DEMO_PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1200">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#12343b"/>
      <stop offset="1" stop-color="#1f6f78"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="1200" fill="url(#sky)"/>
  <circle cx="1010" cy="210" r="260" fill="#f2a65a" opacity="0.9"/>
  <circle cx="180" cy="1080" r="200" fill="#ffffff" opacity="0.08"/>
  <rect x="90" y="330" width="120" height="10" rx="5" fill="#f2a65a"/>
  <text font-family="Segoe UI, Helvetica Neue, Arial, sans-serif" font-size="96" font-weight="700" fill="#ffffff">
    <tspan x="90" y="500">This is a demo</tspan>
    <tspan x="90" y="620">picture.</tspan>
  </text>
  <text x="90" y="760" font-family="Segoe UI, Helvetica Neue, Arial, sans-serif" font-size="44" fill="#d7eef0">Nothing has been posted.</text>
  <text x="90" y="1100" font-family="Georgia, Times New Roman, serif" font-size="36" fill="#f2a65a">Agent Office</text>
</svg>`

/** Made-up drafts so the approvals queue has something in it for each kind of agent. */
const DEMO_APPROVALS: Record<string, { channel: string; destination: string; content: string }> = {
  assistant: { channel: 'Email', destination: 'demo@example.com', content: 'Hello! This is a demo draft. Nothing has been sent.' },
  outreach: {
    channel: 'Email',
    destination: 'hello@example.com',
    content: 'Subject: A demo email\n\nHello! This is a demo outreach email. Nothing has been sent.'
  },
  social: { channel: 'LinkedIn post', destination: 'My LinkedIn profile', content: 'This is a demo post. Nothing has been posted.' }
}

/** Made-up leads on the reserved example.com domain, so nobody real ends up on a demo list. */
const DEMO_LEADS: NewLead[] = [
  {
    name: 'Alex Example',
    company: 'Example Bakery',
    role: 'Owner',
    email: 'hello@example.com',
    website: 'https://example.com',
    source: 'https://example.com/about',
    fit: 'Demo lead. A small local business of the kind the brief describes.'
  },
  {
    name: '',
    company: 'Sample Studio',
    role: '',
    email: '',
    website: 'https://example.org',
    source: 'https://example.org',
    fit: 'Demo lead with no published email address.'
  }
]

/**
 * A stand-in for Claude used when AGENT_OFFICE_DEMO=1. It needs no API key and costs nothing,
 * so you can watch the office work (walking, typing, approvals) while developing the 3D scene.
 * The output is canned text, not real work.
 */
export async function runDemoTask(
  _apiKey: string,
  agent: AgentDefinition,
  task: Task,
  _settings: unknown,
  cb: RunCallbacks,
  signal?: AbortSignal
): Promise<RunResult> {
  const followUp = pendingFollowUp(task)
  cb.onStatus('thinking', followUp ? 'Reading your follow-up' : 'Reading the brief')
  await wait(2500, signal)
  if (agent.webSearch) {
    cb.onStatus('researching', 'Searching the web')
    await wait(3000, signal)
  }
  cb.onStatus('writing', 'Writing')
  const text = followUp
    ? `# Demo reply to your follow-up\n\n` +
      `You asked: "${followUp.ask}". This is canned text from demo mode, so ${agent.name} hasn't really reworked ` +
      `"${task.title}". With an API key, the agent sees the brief, its earlier work and your follow-up.\n`
    : `# Demo output for "${task.title}"\n\n` +
      `This is canned text from demo mode. ${agent.name} isn't calling Claude, so nothing here is real work. ` +
      `Add your API key and restart without AGENT_OFFICE_DEMO to put the team to work properly.\n`
  let output = ''
  for (const word of text.split(/(?<= )/)) {
    output += word
    cb.onText(word)
    await wait(90, signal)
  }
  // A brief or follow-up that states a standing rule gets noted, as a real agent would.
  const said = followUp?.ask ?? task.brief
  const rule = said.split(/(?<=[.!?])\s+/).find((sentence) => /\b(always|never|from now on|remember)\b/i.test(sentence))
  if (rule && cb.onRemember) {
    cb.onStatus('thinking', 'Making a note for next time')
    cb.onRemember(rule.trim(), 'everyone')
    await wait(600, signal)
  }
  let approvalsRequested = 0
  const demoApproval = DEMO_APPROVALS[agent.id]
  if (demoApproval && !followUp) {
    const picture = agent.designs ? cleanDesign(DEMO_PICTURE) : null
    cb.onApprovalRequest({
      ...demoApproval,
      reason: 'Shows how approvals work in demo mode',
      ...(picture && typeof picture !== 'string' ? { design: picture.svg } : {})
    })
    approvalsRequested = 1
  }
  if (agent.leads === 'write' && !followUp) {
    cb.onStatus('writing', 'Adding a lead to the list')
    for (const lead of DEMO_LEADS) {
      cb.onSaveLead(lead)
      await wait(600, signal)
    }
  }
  return { output: output.trim(), approvalsRequested }
}
