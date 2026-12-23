import senderScript from 'virtual:sender'
import { clearSender, SenderTaken, setUpSender } from './sender'
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { copyFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { getAgent } from '@shared/agents'
import { deliveryTarget } from '@shared/delivery'
import { LEAD_STATUSES, leadsCsv } from '@shared/leads'
import { mediaEndings, takesMedia, takesVideo } from '@shared/media'
import type { ApprovalExtras, ConnectionId, LeadStatus, NewRoutineInput, NewTaskInput, ProjectInput, ProjectShot, Settings, WebsiteDetails } from '@shared/types'
import {
  chooseAccount,
  connectAccount,
  connectGithubAccount,
  connectN8nAccount,
  connectWebsiteAccount,
  disconnect,
  githubRepos,
  n8nWorkflows,
  reconnectAccount
} from './connections'
import { setHost } from './host'
import { electronHost } from './hosts/electron'
import { deleteMedia, isJpeg, isPng, previewMedia, storeDesign, storeMedia } from './media'
import { mediaDir, projectsDir, routineKeeper, startOffice } from './office'
import { previewShot, storeShot } from './project-files'
import { PROJECT_LIMITS, SHOT_ENDINGS } from '@shared/projects'
import type { Orchestrator } from './orchestrator'
import { setUpRecorder } from './recorder'
import { startUpCheck } from './smoke'
import { clearApiKey, loadTrouble, officeFile, officeFolder, saveApiKey } from './store'
import { UpdateWatch } from './updates'
import { SelfUpdate } from './self-update'
import { autoUpdater } from 'electron-updater'

/**
 * Set AGENT_OFFICE_SMOKE to a file path to check that a built app starts: it opens on made-up work in a
 * throwaway folder, writes what it saw to that file and quits. Used by the build, never in normal use.
 */
const SMOKE = process.env.AGENT_OFFICE_SMOKE || ''
if (SMOKE) app.setPath('userData', mkdtempSync(join(tmpdir(), 'agent-office-check-')))

/** Set AGENT_OFFICE_DEMO=1 to run with canned output and no API key. For development only. */
const DEMO = process.env.AGENT_OFFICE_DEMO === '1' || !!SMOKE

let win: BrowserWindow | null = null
let orchestrator: Orchestrator

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'Agent Office',
    backgroundColor: '#0f1115',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  // Open links (e.g. research sources) in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // The window only ever shows the app itself. A link that slips through without opening a new window goes
  // to the browser too, and the app stays where it is.
  win.webContents.on('will-navigate', (event, url) => {
    if (url === win?.webContents.getURL()) return
    event.preventDefault()
    if (/^https?:\/\//.test(url) && !process.env.ELECTRON_RENDERER_URL) void shell.openExternal(url)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Two copies of the office would both save over the same file and both start the same routines. The second
// one to open hands over to the first and goes away.
const FIRST = app.requestSingleInstanceLock()
if (!FIRST) app.quit()
app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

app.whenReady().then(async () => {
  if (!FIRST) return
  setHost(electronHost)
  orchestrator = await startOffice({ demo: DEMO, onChange: (snap) => win?.webContents.send('office:snapshot', snap) })

  setUpRecorder(() => win)
  ipcMain.handle('office:get-snapshot', () => orchestrator.snapshot())
  ipcMain.handle('office:create-task', (_e, input: NewTaskInput) => {
    orchestrator.createTask(input)
  })
  ipcMain.handle('office:delete-task', (_e, id: string) => orchestrator.deleteTask(id))
  ipcMain.handle('office:stop-task', (_e, id: string) => orchestrator.stopTask(String(id)))
  ipcMain.handle('office:clear-finished', () => orchestrator.clearFinished())
  // Only an installed copy looks for newer versions. Run from source, updates come from the repository.
  const installed = app.isPackaged && !DEMO
  const updates = new UpdateWatch(app.getVersion())
  ipcMain.handle('office:app-info', () => ({ version: app.getVersion(), installed }))
  const looking = () => orchestrator.snapshot().settings.checkUpdates !== false
  // An installed copy on Windows fetches a new version by itself and offers a restart. Elsewhere it only says one is out.
  const self = installed && process.platform === 'win32' ? new SelfUpdate(autoUpdater, (news) => win?.webContents.send('office:update-news', news), looking) : null
  self?.start()
  ipcMain.handle('office:check-update', async (_e, fresh?: boolean) => {
    if (!installed || !looking()) return null
    if (self) {
      if (fresh) await self.look()
      if (self.current()) return self.current()
    }
    return updates.check(!!fresh)
  })
  ipcMain.handle('office:restart-to-update', () => {
    if (!self?.ready()) return false
    // Work in progress is put back on the board first, as when the app is closed normally.
    orchestrator.stopAll()
    return self.restart()
  })
  ipcMain.handle('office:export-office', async () => {
    if (!existsSync(officeFile())) return null
    const day = new Date().toISOString().slice(0, 10)
    const options = {
      title: 'Save a copy of your office',
      defaultPath: join(app.getPath('documents'), `agent-office-${day}.json`),
      filters: [{ name: 'Agent Office copy', extensions: ['json'] }]
    }
    const { canceled, filePath } = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (canceled || !filePath) return null
    copyFileSync(officeFile(), filePath)
    return filePath
  })
  ipcMain.handle('office:open-data-folder', async () => {
    await shell.openPath(officeFolder())
  })
  ipcMain.handle('office:assign-task', (_e, id: string, agentId: string) => orchestrator.assignTask(String(id), String(agentId)))
  ipcMain.handle('office:retry-task', (_e, id: string) => orchestrator.retryTask(id))
  ipcMain.handle('office:follow-up-task', (_e, id: string, text: string) => orchestrator.followUpTask(id, String(text)))
  ipcMain.handle('office:decide-approval', (_e, id: string, approve: boolean, extras?: ApprovalExtras) =>
    orchestrator.decideApproval(id, approve, extras)
  )
  /** An answer for the window: what went wrong, or that nothing did. */
  const said = (result: unknown) =>
    result && typeof result === 'object' && 'problem' in result ? { ok: false, error: String(result.problem) } : { ok: true }
  ipcMain.handle('office:decide-batch', (_e, batchId: string, approve: boolean) => {
    const result = orchestrator.decideBatch(String(batchId), approve === true)
    return 'problem' in result ? { ok: false, error: result.problem } : { ok: true }
  })
  ipcMain.handle('office:cancel-scheduled', async (_e, id: string) => said(await orchestrator.changePost(String(id), () => orchestrator.cancelScheduled(String(id)))))
  ipcMain.handle('office:set-picture-link', async (_e, id: string, url: unknown) =>
    said(await orchestrator.changePost(String(id), () => orchestrator.setPictureLink(String(id), String(url ?? ''))))
  )
  ipcMain.handle('office:edit-approval', async (_e, id: string, content: unknown) =>
    said(await orchestrator.changePost(String(id), () => orchestrator.editApproval(String(id), content === null ? null : content)))
  )
  ipcMain.handle('office:retry-delivery', (_e, id: string, extras?: ApprovalExtras) => orchestrator.retryDelivery(id, extras))
  ipcMain.handle('office:add-note', (_e, text: string, about: string) => {
    const result = orchestrator.addNote(text, String(about))
    return 'problem' in result ? { ok: false, error: result.problem } : { ok: true }
  })
  ipcMain.handle('office:keep-note', (_e, id: string) => orchestrator.keepNote(String(id)))
  ipcMain.handle('office:forget-note', (_e, id: string) => orchestrator.forgetNote(String(id)))
  ipcMain.handle('office:save-project', (_e, input: ProjectInput) => {
    const result = orchestrator.saveProject(input)
    return 'problem' in result ? { ok: false, error: result.problem } : { ok: true, id: result.id }
  })
  ipcMain.handle('office:delete-project', (_e, id: string) => orchestrator.deleteProject(String(id)))
  ipcMain.handle('office:add-project-shots', async (_e, projectId: string) => {
    const id = String(projectId)
    if (!orchestrator.project(id)) return null
    const room = orchestrator.roomForShots(id)
    if (room === 0) return { ok: false, error: `A project can have up to ${PROJECT_LIMITS.shots} screenshots. Remove one first.` }
    const options = {
      title: 'Choose screenshots of this project',
      properties: ['openFile' as const, 'multiSelections' as const],
      filters: [{ name: 'Pictures', extensions: Object.keys(SHOT_ENDINGS) }]
    }
    const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (canceled || filePaths.length === 0) return null
    const kept: ProjectShot[] = []
    const problems: string[] = []
    for (const path of filePaths.slice(0, room)) {
      try {
        kept.push(storeShot(projectsDir(), id, path))
      } catch (err) {
        problems.push(err instanceof Error ? err.message : String(err))
      }
    }
    if (filePaths.length > room) problems.push(`Only ${room} more would fit, so the rest were left out.`)
    orchestrator.addProjectShots(id, kept)
    return problems.length > 0 ? { ok: kept.length > 0, error: problems.join(' ') } : { ok: true }
  })
  ipcMain.handle('office:caption-project-shot', (_e, projectId: string, shotId: string, caption: string) =>
    orchestrator.captionProjectShot(String(projectId), String(shotId), String(caption ?? ''))
  )
  ipcMain.handle('office:remove-project-shot', (_e, projectId: string, shotId: string) =>
    orchestrator.removeProjectShot(String(projectId), String(shotId))
  )
  ipcMain.handle('office:project-shot-preview', (_e, projectId: string, shotId: string) => {
    const shot = orchestrator.project(String(projectId))?.shots.find((x) => x.id === String(shotId))
    return shot ? previewShot(projectsDir(), String(projectId), shot) : null
  })
  ipcMain.handle('office:attach-media', async (_e, id: string) => {
    const approval = orchestrator.snapshot().approvals.find((a) => a.id === String(id))
    if (!approval) return null
    const target = deliveryTarget(approval)
    if (!takesMedia(target)) return { ok: false, error: "A file can't be attached to this kind of post." }
    const options = {
      title: takesVideo(target) ? 'Choose a picture or video to post' : 'Choose a picture to post',
      properties: ['openFile' as const],
      filters: [{ name: takesVideo(target) ? 'Pictures and videos' : 'Pictures', extensions: mediaEndings(target) }]
    }
    const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (canceled || !filePaths[0]) return null
    const attach = () => {
      try {
        const media = storeMedia(mediaDir(), approval.id, filePaths[0], target)
        if (orchestrator.setApprovalMedia(approval.id, media)) return { ok: true }
        deleteMedia(mediaDir(), approval.id)
        return { problem: 'This has already gone out or been turned down.' }
      } catch (err) {
        return { problem: err instanceof Error ? err.message : String(err) }
      }
    }
    return said(await orchestrator.changePost(approval.id, attach))
  })
  ipcMain.handle('office:remove-media', async (_e, id: string) => {
    const remove = () => {
      if (orchestrator.setApprovalMedia(String(id), null)) deleteMedia(mediaDir(), String(id))
    }
    return said(await orchestrator.changePost(String(id), remove))
  })
  ipcMain.handle('office:media-preview', (_e, id: string) => {
    const approval = orchestrator.snapshot().approvals.find((a) => a.id === String(id))
    return approval?.media ? previewMedia(mediaDir(), approval.id, approval.media) : null
  })
  // The agent's own picture arrives from the window as a PNG it made from the drawing on the approval.
  const pngFrom = (bytes: unknown): Uint8Array | null =>
    bytes instanceof Uint8Array && bytes.length <= 10 * 1024 * 1024 && isPng(bytes) ? bytes : null
  const pictureName = (approval: { agentId: string; channel: string }, ending = 'png') =>
    `Picture by ${getAgent(approval.agentId)?.name ?? 'an agent'} for ${approval.channel.replace(/[^\w -]/g, '').trim().slice(0, 40) || 'post'}.${ending}`
  ipcMain.handle('office:use-design', (_e, id: string, bytes: unknown) => {
    const approval = orchestrator.snapshot().approvals.find((a) => a.id === String(id))
    if (!approval?.design) return { ok: false, error: 'There is no picture on this one.' }
    // A file the user picked themselves always wins over the agent's picture.
    if (approval.media) return { ok: true }
    const png = pngFrom(bytes)
    if (!png) return { ok: false, error: "That picture couldn't be made into a PNG." }
    try {
      const media = storeDesign(mediaDir(), approval.id, pictureName(approval), png, deliveryTarget(approval))
      if (!orchestrator.setApprovalMedia(approval.id, media)) {
        deleteMedia(mediaDir(), approval.id)
        return { ok: false, error: 'This has already gone out or been turned down.' }
      }
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('office:save-design', async (_e, id: string, bytes: unknown) => {
    const approval = orchestrator.snapshot().approvals.find((a) => a.id === String(id))
    // A PNG, or a JPEG when the copy is for Instagram. Nothing else is written to disk.
    const jpeg = bytes instanceof Uint8Array && bytes.length <= 10 * 1024 * 1024 && isJpeg(bytes)
    const picture = jpeg ? (bytes as Uint8Array) : pngFrom(bytes)
    if (!approval?.design || !picture) return null
    const options = {
      title: 'Save the picture',
      defaultPath: join(app.getPath('pictures'), pictureName(approval, jpeg ? 'jpg' : 'png')),
      filters: [jpeg ? { name: 'Picture (JPEG)', extensions: ['jpg'] } : { name: 'Picture (PNG)', extensions: ['png'] }]
    }
    const { canceled, filePath } = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (canceled || !filePath) return null
    writeFileSync(filePath, picture)
    return filePath
  })
  ipcMain.handle('office:remove-design', (_e, id: string) => {
    orchestrator.removeDesign(String(id))
  })
  const signIn = async (work: () => Promise<void>) => {
    try {
      await work()
      orchestrator.refresh()
      // A new sign-in may be one the sender has been waiting for.
      void orchestrator.syncHeld()
      win?.focus()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }
  ipcMain.handle('office:connect', (_e, id: ConnectionId, clientId: string, clientSecret: string, token?: string) =>
    signIn(() => connectAccount(id, String(clientId), String(clientSecret), token ? String(token) : undefined))
  )
  ipcMain.handle('office:choose-account', async (_e, id: ConnectionId, choice: string) => {
    await chooseAccount(id, String(choice))
    orchestrator.refresh()
    void orchestrator.syncHeld()
  })
  ipcMain.handle('office:connect-n8n', (_e, details: { url?: unknown; apiKey?: unknown }) =>
    signIn(() => connectN8nAccount({ url: String(details?.url ?? ''), apiKey: String(details?.apiKey ?? '') }))
  )
  ipcMain.handle('office:n8n-workflows', async () => {
    try {
      const workflows = (await n8nWorkflows()) ?? []
      return { ok: true, workflows: workflows.map((w) => ({ id: w.id, name: w.name, active: w.active })) }
    } catch (err) {
      return { ok: false, workflows: [], error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('office:add-folders', async () => {
    const options: Electron.OpenDialogOptions = {
      title: 'Choose folders your agents may read',
      buttonLabel: 'Share with agents',
      properties: ['openDirectory', 'multiSelections']
    }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return { ok: true }
    const result = orchestrator.addFolders(picked.filePaths)
    return result.problem ? { ok: false, error: result.problem } : { ok: true }
  })
  ipcMain.handle('office:remove-folder', (_e, id: unknown) => orchestrator.removeFolder(String(id)))
  ipcMain.handle('office:connect-github', (_e, token: unknown) => signIn(() => connectGithubAccount(String(token ?? ''))))
  ipcMain.handle('office:github-repos', async () => {
    try {
      const repos = (await githubRepos()) ?? []
      return { ok: true, repos: repos.map((r) => ({ id: r.fullName, description: r.description, private: r.private })) }
    } catch (err) {
      return { ok: false, repos: [], error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('office:connect-website', (_e, details: WebsiteDetails) =>
    signIn(() =>
      connectWebsiteAccount({
        siteUrl: String(details?.siteUrl ?? ''),
        backendUrl: String(details?.backendUrl ?? ''),
        publishableKey: String(details?.publishableKey ?? ''),
        email: String(details?.email ?? ''),
        password: String(details?.password ?? '')
      })
    )
  )
  ipcMain.handle('office:set-up-sender', async (_e, token: unknown, replace: unknown) => {
    try {
      await setUpSender(String(token ?? ''), senderScript, replace === true)
      await orchestrator.syncHeld()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err), taken: err instanceof SenderTaken }
    }
  })
  ipcMain.handle('office:stop-sender', async (_e, gone: unknown) => {
    try {
      await orchestrator.stopSender(() => clearSender(gone === true), gone === true)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('office:check-sender', () => orchestrator.syncHeld())
  ipcMain.handle('office:reconnect', (_e, id: ConnectionId) => signIn(() => reconnectAccount(id)))
  ipcMain.handle('office:disconnect', async (_e, id: ConnectionId) => {
    await disconnect(id)
    orchestrator.refresh()
    void orchestrator.syncHeld()
  })
  ipcMain.handle('office:add-routine', (_e, input: NewRoutineInput) => {
    const result = orchestrator.addRoutine(input)
    return 'problem' in result ? { ok: false, error: result.problem } : { ok: true }
  })
  ipcMain.handle('office:set-routine-on', (_e, id: string, on: boolean) => orchestrator.setRoutineOn(String(id), !!on))
  ipcMain.handle('office:run-routine-now', (_e, id: string) => orchestrator.runRoutineNow(String(id)))
  ipcMain.handle('office:delete-routine', (_e, id: string) => orchestrator.deleteRoutine(String(id)))
  ipcMain.handle('office:check-routines', async () => {
    orchestrator.fireDue()
    await routineKeeper()?.check().catch(() => {})
  })
  ipcMain.handle('office:set-lead-status', (_e, id: string, status: LeadStatus) => {
    if (LEAD_STATUSES.some((s) => s.value === status)) orchestrator.setLeadStatus(id, status)
  })
  ipcMain.handle('office:delete-lead', (_e, id: string) => orchestrator.deleteLead(id))
  ipcMain.handle('office:export-leads', async () => {
    const options = {
      title: 'Save your leads',
      defaultPath: join(app.getPath('documents'), 'agent-office-leads.csv'),
      filters: [{ name: 'Spreadsheet (CSV)', extensions: ['csv'] }]
    }
    const { canceled, filePath } = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (canceled || !filePath) return null
    // The byte order mark makes Excel read accented names correctly.
    writeFileSync(filePath, '\uFEFF' + leadsCsv(orchestrator.snapshot().leads), 'utf8')
    return filePath
  })
  ipcMain.handle('office:update-settings', (_e, patch: Partial<Omit<Settings, 'hasApiKey'>>) =>
    orchestrator.updateSettings(patch)
  )
  ipcMain.handle('office:copy-text', (_e, text: string) => clipboard.writeText(text))
  ipcMain.handle('office:clear-api-key', async () => {
    // Routines on Anthropic's cloud would carry on starting, and spending, with nothing here able to reach
    // them. Stop them first, giving up after a few seconds so a dead connection can't hold the key here.
    const unknown = { stillGoing: 1, keyRefused: false }
    const paused = await Promise.race([
      routineKeeper()?.pauseAll().catch(() => unknown) ?? Promise.resolve({ stillGoing: 0, keyRefused: false }),
      new Promise<typeof unknown>((done) => setTimeout(() => done(unknown), 10_000))
    ])
    if (paused.stillGoing > 0 && !paused.keyRefused) {
      return {
        ok: false,
        error:
          "Couldn't reach Anthropic to pause your routines there, so your key is still here. They would have kept starting by themselves. Check your internet connection and try again."
      }
    }
    clearApiKey()
    orchestrator.refresh()
    return { ok: true }
  })
  ipcMain.handle('office:set-api-key', async (_e, key: string) => {
    const trimmed = key.trim()
    try {
      // Cheap check that the key works before saving it.
      await new Anthropic({ apiKey: trimmed }).models.list({ limit: 1 })
      await saveApiKey(trimmed)
      orchestrator.refresh()
      // Routines that were paused on Anthropic's cloud when the last key was taken away start again.
      routineKeeper()?.nudge(0)
      return { ok: true }
    } catch (err) {
      const message = err instanceof Anthropic.AuthenticationError ? "That key wasn't accepted." : (err as Error).message
      return { ok: false, error: message }
    }
  })

  createWindow()
  if (SMOKE && win) startUpCheck(win, SMOKE)
  orchestrator.schedule()

  // The saved office couldn't be read. Say what happened and where the damaged file is, once.
  const trouble = loadTrouble()
  if (trouble && win) {
    void dialog.showMessageBox(win, { type: 'warning', title: 'Agent Office', message: "Your saved office couldn't be read", detail: trouble })
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => orchestrator?.stopAll())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
