import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { AGENTS } from '@shared/agents'
import { LEAD_STATUSES, leadsCsv } from '@shared/leads'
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
import { Orchestrator } from './orchestrator'
import { runAgentTask } from './runner'
import { clearApiKey, initApiKey, loadApiKey, loadState, saveApiKey, saveState } from './store'

/** Set AGENT_OFFICE_DEMO=1 to run with canned output and no API key. For development only. */
const DEMO = process.env.AGENT_OFFICE_DEMO === '1'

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
    deliver
  })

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
