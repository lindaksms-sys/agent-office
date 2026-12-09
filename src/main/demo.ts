import type { AgentDefinition, Task } from '@shared/types'
import type { RunCallbacks, RunResult } from './runner'

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new Error('Stopped.'))
    })
  })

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
  cb.onStatus('thinking', 'Reading the brief')
  await wait(2500, signal)
  if (agent.webSearch) {
    cb.onStatus('researching', 'Searching the web')
    await wait(3000, signal)
  }
  cb.onStatus('writing', 'Writing')
  const text =
    `# Demo output for "${task.title}"\n\n` +
    `This is canned text from demo mode. ${agent.name} isn't calling Claude, so nothing here is real work. ` +
    `Add your API key and restart without AGENT_OFFICE_DEMO to put the team to work properly.\n`
  let output = ''
  for (const word of text.split(/(?<= )/)) {
    output += word
    cb.onText(word)
    await wait(90, signal)
  }
  let approvalsRequested = 0
  if (agent.id === 'assistant') {
    cb.onApprovalRequest({
      channel: 'Email',
      destination: 'demo@example.com',
      content: 'Hello! This is a demo draft. Nothing has been sent.',
      reason: 'Shows how approvals work in demo mode'
    })
    approvalsRequested = 1
  }
  return { output: output.trim(), approvalsRequested }
}
