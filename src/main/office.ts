import { join } from 'node:path'
import { AGENTS } from '@shared/agents'
import type { AppSnapshot } from '@shared/types'
import { canDeliver, connectionStatuses, deliver, githubReader, initConnections, keepThreadsSignedIn, n8nReader } from './connections'
import { anthropicCloud, runTask } from './cloud'
import { runDemoTask } from './demo'
import { listFolder, readFolderFile } from './folder-files'
import { host } from './host'
import { deliveryTarget } from '@shared/delivery'
import { demoLearnFromEdit, learnFromEdit } from './learn'
import { postHolder } from './sender'
import { attachShot, deleteMedia, pruneMedia, readMedia } from './media'
import { deleteProjectFiles, deleteShot, pruneShots, shotPath } from './project-files'
import { Orchestrator } from './orchestrator'
import { anthropicSchedules, RoutineKeeper } from './routines'
import { initApiKey, loadApiKey, loadState, saveState } from './store'

/** Where copies of the pictures and videos attached to posts are kept. */
export const mediaDir = () => join(host().dataDir(), 'media')

/** Where copies of the screenshots the user keeps with their projects are kept. */
export const projectsDir = () => join(host().dataDir(), 'projects')

let keeper: RoutineKeeper | null = null

/** Whatever keeps routines going on Anthropic's cloud. Null in demo mode, where there's no real service to talk to. */
export const routineKeeper = (): RoutineKeeper | null => keeper

/** How often the office looks at the clock for routines that are due on this computer. */
const CLOCK_MS = 60_000
/** How often it looks for work that routines started on Anthropic's cloud. */
const LOOK_MS = 3 * 60_000
/** How often it checks whether a sign-in should be renewed before it runs out. */
const RENEW_MS = 12 * 60 * 60_000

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
    run: demo ? runDemoTask : runTask,
    onChange: options.onChange,
    connections: connectionStatuses,
    canDeliver,
    // An attached picture or video is read from the office's own copy at the moment of sending.
    deliver: async (approval, title, notes) =>
      deliver(approval, title, notes, approval.media ? readMedia(mediaDir(), approval.id, approval.media) : undefined),
    // Demo mode holds nothing anywhere else.
    ...(demo ? {} : { sender: postHolder((post) => readMedia(mediaDir(), post.id, post.approval.media!).data) }),
    dropMedia: (id) => deleteMedia(mediaDir(), id),
    attachShot: (approval, projectId, shot) =>
      attachShot(mediaDir(), approval.id, shotPath(projectsDir(), projectId, shot.id), shot, deliveryTarget(approval)),
    dropShot: (projectId, shotId) => deleteShot(projectsDir(), projectId, shotId),
    dropProject: (projectId) => deleteProjectFiles(projectsDir(), projectId),
    // Demo mode never talks to a real n8n.
    n8n: () => (demo ? null : n8nReader()),
    github: () => (demo ? null : githubReader()),
    folderFiles: { list: listFolder, read: (folder, path) => readFolderFile(folder, path) },
    caseless: process.platform === 'win32' || process.platform === 'darwin',
    cloudSchedules: !demo,
    onSaved: () => keeper?.nudge(),
    learnFromEdit: demo ? demoLearnFromEdit : learnFromEdit
  })
  keeper = demo
    ? null
    : new RoutineKeeper(orchestrator, {
        agents: AGENTS,
        getApiKey: loadApiKey,
        cloud: anthropicCloud,
        schedules: anthropicSchedules,
        timezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      })
  // Routines: start what's due here, and bring in what Anthropic's cloud started while the office was closed.
  const look = () => void keeper?.check().catch(() => {})
  setTimeout(() => {
    orchestrator.fireDue()
    void orchestrator.syncHeld()
    void orchestrator.sendDue()
    look()
  }, 3000).unref?.()
  setInterval(() => {
    orchestrator.fireDue()
    void orchestrator.syncHeld()
    void orchestrator.sendDue()
  }, CLOCK_MS).unref?.()
  // Approved Threads posts can be weeks away, so the sign-in is kept fresh even when nothing is posted.
  const renew = () => void keepThreadsSignedIn().catch(() => {})
  renew()
  setInterval(renew, RENEW_MS).unref?.()
  setInterval(look, LOOK_MS).unref?.()
  // Files left behind by tasks deleted or posts decided while the office was closed.
  pruneMedia(
    mediaDir(),
    orchestrator
      .snapshot()
      .approvals.filter((a) => a.media && a.delivery?.state !== 'sent' && a.status !== 'rejected')
      .map((a) => a.id)
  )
  pruneShots(projectsDir(), new Map(orchestrator.snapshot().projects.map((p) => [p.id, new Set(p.shots.map((x) => x.id))])))
  return orchestrator
}
