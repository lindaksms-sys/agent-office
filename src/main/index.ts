import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { AGENTS, getAgent } from '@shared/agents'
import { deliveryTarget } from '@shared/delivery'
import { LEAD_STATUSES, leadsCsv } from '@shared/leads'
import { mediaEndings, takesMedia, takesVideo } from '@shared/media'
import type { ApprovalExtras, ConnectionId, LeadStatus, NewTaskInput, Settings, WebsiteDetails } from '@shared/types'
import {
  canDeliver,
  chooseAccount,
  connectAccount,
  connectWebsiteAccount,
  connectionStatuses,
  deliver,
  disconnect,
  initConnections,
  reconnectAccount
} from './connections'
import { runDemoTask } from './demo'
import { deleteMedia, isJpeg, isPng, previewMedia, pruneMedia, readMedia, storeDesign, storeMedia } from './media'
import { Orchestrator } from './orchestrator'
import { runAgentTask } from './runner'
import { clearApiKey, initApiKey, loadApiKey, loadState, saveApiKey, saveState } from './store'

/** Set AGENT_OFFICE_DEMO=1 to run with canned output and no API key. For development only. */
const DEMO = process.env.AGENT_OFFICE_DEMO === '1'

/** Where copies of the pictures and videos attached to posts are kept. */
const mediaDir = () => join(app.getPath('userData'), 'media')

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

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  if (!DEMO) await initApiKey()
  await initConnections()
  orchestrator = new Orchestrator({
    agents: AGENTS,
    load: loadState,
    save: saveState,
    getApiKey: () => (DEMO ? 'demo' : loadApiKey()),
    run: DEMO ? runDemoTask : runAgentTask,
    onChange: (snap) => win?.webContents.send('office:snapshot', snap),
    connections: connectionStatuses,
    canDeliver,
    // An attached picture or video is read from the app's own copy at the moment of sending.
    deliver: async (approval, title, notes) =>
      deliver(approval, title, notes, approval.media ? readMedia(mediaDir(), approval.id, approval.media) : undefined),
    dropMedia: (id) => deleteMedia(mediaDir(), id)
  })
  // Files left behind by tasks deleted or posts decided while the app was closed.
  pruneMedia(
    mediaDir(),
    orchestrator
      .snapshot()
      .approvals.filter((a) => a.media && a.delivery?.state !== 'sent' && a.status !== 'rejected')
      .map((a) => a.id)
  )

  ipcMain.handle('office:get-snapshot', () => orchestrator.snapshot())
  ipcMain.handle('office:create-task', (_e, input: NewTaskInput) => {
    orchestrator.createTask(input)
  })
  ipcMain.handle('office:delete-task', (_e, id: string) => orchestrator.deleteTask(id))
  ipcMain.handle('office:retry-task', (_e, id: string) => orchestrator.retryTask(id))
  ipcMain.handle('office:follow-up-task', (_e, id: string, text: string) => orchestrator.followUpTask(id, String(text)))
  ipcMain.handle('office:decide-approval', (_e, id: string, approve: boolean, extras?: ApprovalExtras) =>
    orchestrator.decideApproval(id, approve, extras)
  )
  ipcMain.handle('office:retry-delivery', (_e, id: string, extras?: ApprovalExtras) => orchestrator.retryDelivery(id, extras))
  ipcMain.handle('office:add-note', (_e, text: string, about: string) => {
    const result = orchestrator.addNote(text, String(about))
    return 'problem' in result ? { ok: false, error: result.problem } : { ok: true }
  })
  ipcMain.handle('office:keep-note', (_e, id: string) => orchestrator.keepNote(String(id)))
  ipcMain.handle('office:forget-note', (_e, id: string) => orchestrator.forgetNote(String(id)))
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
    try {
      const media = storeMedia(mediaDir(), approval.id, filePaths[0], target)
      if (!orchestrator.setApprovalMedia(approval.id, media)) {
        deleteMedia(mediaDir(), approval.id)
        return { ok: false, error: 'This has already gone out or been turned down.' }
      }
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('office:remove-media', (_e, id: string) => {
    if (orchestrator.setApprovalMedia(String(id), null)) deleteMedia(mediaDir(), String(id))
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
  ipcMain.handle('office:reconnect', (_e, id: ConnectionId) => signIn(() => reconnectAccount(id)))
  ipcMain.handle('office:disconnect', async (_e, id: ConnectionId) => {
    await disconnect(id)
    orchestrator.refresh()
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
  ipcMain.handle('office:clear-api-key', () => {
    clearApiKey()
    orchestrator.refresh()
  })
  ipcMain.handle('office:set-api-key', async (_e, key: string) => {
    const trimmed = key.trim()
    try {
      // Cheap check that the key works before saving it.
      await new Anthropic({ apiKey: trimmed }).models.list({ limit: 1 })
      await saveApiKey(trimmed)
      orchestrator.refresh()
      return { ok: true }
    } catch (err) {
      const message = err instanceof Anthropic.AuthenticationError ? "That key wasn't accepted." : (err as Error).message
      return { ok: false, error: message }
    }
  })

  createWindow()
  orchestrator.schedule()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => orchestrator?.stopAll())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
