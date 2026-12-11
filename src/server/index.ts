import { join } from 'node:path'
import { setHost } from '../main/host'
import { nodeHost } from '../main/hosts/node'
import { startOffice } from '../main/office'
import { loadTrouble } from '../main/store'

/**
 * Runs the office's brain with no window, for a computer that stays switched on. Groundwork only: it
 * picks up saved work and carries on with it, but there's no way yet to reach it from another computer.
 *
 *   AGENT_OFFICE_PASSPHRASE  protects the saved API key and sign-ins. Required, at least 16 characters.
 *   AGENT_OFFICE_DATA        folder for the office's state. Defaults to ./office-data.
 *   ANTHROPIC_API_KEY        used when no key has been saved.
 *   AGENT_OFFICE_DEMO=1      canned output and no API key.
 */
const count = (tasks: number) => `${tasks} ${tasks === 1 ? 'task' : 'tasks'}`

async function main(): Promise<void> {
  const demo = process.env.AGENT_OFFICE_DEMO === '1'
  const passphrase = process.env.AGENT_OFFICE_PASSPHRASE ?? ''
  // The passphrase is only needed here. Don't leave it where anything started later could read it.
  delete process.env.AGENT_OFFICE_PASSPHRASE
  setHost(nodeHost({ dataDir: process.env.AGENT_OFFICE_DATA || join(process.cwd(), 'office-data'), passphrase }))

  let last = ''
  const orchestrator = await startOffice({
    demo,
    onChange: (snap) => {
      const working = snap.agents.filter((a) => a.taskId !== null).length
      const waiting = snap.approvals.filter((a) => a.status === 'pending').length
      const line = `${working} working, ${waiting} waiting for an OK, ${count(snap.tasks.length)}`
      if (line !== last) console.log(`[office] ${(last = line)}`)
    }
  })
  const trouble = loadTrouble()
  if (trouble) console.warn(`[office] ${trouble}`)
  const snap = orchestrator.snapshot()
  console.log(`[office] Running without a window${demo ? ' in demo mode' : ''}. ${count(snap.tasks.length)} on the board.`)
  if (!demo && !snap.settings.hasApiKey) console.log('[office] No API key yet, so tasks will wait.')
  orchestrator.schedule()

  const stop = () => {
    orchestrator.stopAll()
    process.exit(0)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  // Nothing else keeps a process with no window alive between tasks.
  setInterval(() => {}, 60_000)
}

main().catch((err) => {
  console.error(`[office] ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
