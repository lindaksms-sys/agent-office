import { contextBridge, ipcRenderer } from 'electron'
import type { AppSnapshot, OfficeApi } from '@shared/types'

const api: OfficeApi = {
  getSnapshot: () => ipcRenderer.invoke('office:get-snapshot'),
  onSnapshot: (cb) => {
    const listener = (_e: unknown, snap: AppSnapshot) => cb(snap)
    ipcRenderer.on('office:snapshot', listener)
    return () => ipcRenderer.removeListener('office:snapshot', listener)
  },
  createTask: (input) => ipcRenderer.invoke('office:create-task', input),
  deleteTask: (id) => ipcRenderer.invoke('office:delete-task', id),
  retryTask: (id) => ipcRenderer.invoke('office:retry-task', id),
  followUpTask: (id, text) => ipcRenderer.invoke('office:follow-up-task', id, text),
  decideApproval: (id, approve) => ipcRenderer.invoke('office:decide-approval', id, approve),
  setApiKey: (key) => ipcRenderer.invoke('office:set-api-key', key),
  clearApiKey: () => ipcRenderer.invoke('office:clear-api-key'),
  updateSettings: (patch) => ipcRenderer.invoke('office:update-settings', patch),
  copyText: (text) => ipcRenderer.invoke('office:copy-text', text)
}

contextBridge.exposeInMainWorld('office', api)
