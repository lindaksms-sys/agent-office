import { join } from 'node:path'
import { AGENTS } from '@shared/agents'
import type { AppSnapshot } from '@shared/types'
import { canDeliver, connectionStatuses, deliver, initConnections } from './connections'
import { runDemoTask } from './demo'
import { host } from './host'
import { deleteMedia, pruneMedia, readMedia } from './media'
import { Orchestrator } from './orchestrator'
import { runAgentTask } from './runner'
import { initApiKey, loadApiKey, loadState, saveState } from './store'

/** Where copies of the pictures and videos attached to posts are kept. */
export const mediaDir = () => join(host().dataDir(), 'media')

export interface OfficeOptions {
  /** Canned output and no API key. For development only. */
  demo: boolean
  /** Called with the whole picture every time something changes. */
  onChange(snap: AppSnapshot): void
}

/**
 * Puts the office's brain together: saved state, the API key, connected accounts and the team. The same
 * code runs inside the desktop app and on a computer with no screen. Call `setHost` first, and call
 * `schedule()` on the result once whoever is watching is ready.
 */
export async function startOffice(options: OfficeOptions): Promise<Orchestrator> {
  const { demo } = options
  if (!demo) await initApiKey()
  await initConnections()
  const orchestrator = new Orchestrator({
    agents: AGENTS,
    load: loadState,
    save: saveState,
    getApiKey: () => (demo ? 'demo' : loadApiKey()),
    run: demo ? runDemoTask : runAgentTask,
    onChange: options.onChange,
    connections: connectionStatuses,
    canDeliver,
    // An attached picture or video is read from the office's own copy at the moment of sending.
    deliver: async (approval, title, notes) =>
      deliver(approval, title, notes, approval.media ? readMedia(mediaDir(), approval.id, approval.media) : undefined),
    dropMedia: (id) => deleteMedia(mediaDir(), id)
  })
  // Files left behind by tasks deleted or posts decided while the office was closed.
  pruneMedia(
    mediaDir(),
    orchestrator
      .snapshot()
      .approvals.filter((a) => a.media && a.delivery?.state !== 'sent' && a.status !== 'rejected')
      .map((a) => a.id)
  )
  return orchestrator
}
