import { contextBridge, ipcRenderer } from 'electron'
import type { AppSnapshot, OfficeApi, UpdateNews } from '@shared/types'

const api: OfficeApi = {
  getSnapshot: () => ipcRenderer.invoke('office:get-snapshot'),
  onSnapshot: (cb) => {
    const listener = (_e: unknown, snap: AppSnapshot) => cb(snap)
    ipcRenderer.on('office:snapshot', listener)
    return () => ipcRenderer.removeListener('office:snapshot', listener)
  },
  createTask: (input) => ipcRenderer.invoke('office:create-task', input),
  deleteTask: (id) => ipcRenderer.invoke('office:delete-task', id),
  stopTask: (id) => ipcRenderer.invoke('office:stop-task', id),
  clearFinished: () => ipcRenderer.invoke('office:clear-finished'),
  appInfo: () => ipcRenderer.invoke('office:app-info'),
  checkForUpdate: (fresh) => ipcRenderer.invoke('office:check-update', fresh),
  onUpdateNews: (cb) => {
    const listener = (_e: unknown, news: UpdateNews | null) => cb(news)
    ipcRenderer.on('office:update-news', listener)
    return () => ipcRenderer.removeListener('office:update-news', listener)
  },
  restartToUpdate: () => ipcRenderer.invoke('office:restart-to-update'),
  exportOffice: () => ipcRenderer.invoke('office:export-office'),
  openDataFolder: () => ipcRenderer.invoke('office:open-data-folder'),
  assignTask: (id, agentId) => ipcRenderer.invoke('office:assign-task', id, agentId),
  retryTask: (id) => ipcRenderer.invoke('office:retry-task', id),
  followUpTask: (id, text) => ipcRenderer.invoke('office:follow-up-task', id, text),
  addNote: (text, about) => ipcRenderer.invoke('office:add-note', text, about),
  keepNote: (id) => ipcRenderer.invoke('office:keep-note', id),
  forgetNote: (id) => ipcRenderer.invoke('office:forget-note', id),
  saveProject: (input) => ipcRenderer.invoke('office:save-project', input),
  deleteProject: (id) => ipcRenderer.invoke('office:delete-project', id),
  addProjectShots: (projectId) => ipcRenderer.invoke('office:add-project-shots', projectId),
  captionProjectShot: (projectId, shotId, caption) => ipcRenderer.invoke('office:caption-project-shot', projectId, shotId, caption),
  removeProjectShot: (projectId, shotId) => ipcRenderer.invoke('office:remove-project-shot', projectId, shotId),
  projectShotPreview: (projectId, shotId) => ipcRenderer.invoke('office:project-shot-preview', projectId, shotId),
  decideApproval: (id, approve, extras) => ipcRenderer.invoke('office:decide-approval', id, approve, extras),
  decideBatch: (batchId, approve) => ipcRenderer.invoke('office:decide-batch', batchId, approve),
  cancelScheduled: (id) => ipcRenderer.invoke('office:cancel-scheduled', id),
  setPictureLink: (id, url) => ipcRenderer.invoke('office:set-picture-link', id, url),
  editApproval: (id, content) => ipcRenderer.invoke('office:edit-approval', id, content),
  retryDelivery: (id, extras) => ipcRenderer.invoke('office:retry-delivery', id, extras),
  attachMedia: (id) => ipcRenderer.invoke('office:attach-media', id),
  removeMedia: (id) => ipcRenderer.invoke('office:remove-media', id),
  mediaPreview: (id) => ipcRenderer.invoke('office:media-preview', id),
  useDesign: (id, png) => ipcRenderer.invoke('office:use-design', id, png),
  saveDesign: (id, png) => ipcRenderer.invoke('office:save-design', id, png),
  removeDesign: (id) => ipcRenderer.invoke('office:remove-design', id),
  connect: (id, clientId, clientSecret, token) => ipcRenderer.invoke('office:connect', id, clientId, clientSecret, token),
  connectN8n: (details) => ipcRenderer.invoke('office:connect-n8n', details),
  n8nWorkflows: () => ipcRenderer.invoke('office:n8n-workflows'),
  addFolders: () => ipcRenderer.invoke('office:add-folders'),
  removeFolder: (id) => ipcRenderer.invoke('office:remove-folder', id),
  connectGithub: (token) => ipcRenderer.invoke('office:connect-github', token),
  githubRepos: () => ipcRenderer.invoke('office:github-repos'),
  connectWebsite: (details) => ipcRenderer.invoke('office:connect-website', details),
  setUpSender: (token, replace) => ipcRenderer.invoke('office:set-up-sender', token, replace),
  stopSender: (gone) => ipcRenderer.invoke('office:stop-sender', gone),
  checkSender: () => ipcRenderer.invoke('office:check-sender'),
  reconnect: (id) => ipcRenderer.invoke('office:reconnect', id),
  disconnect: (id) => ipcRenderer.invoke('office:disconnect', id),
  chooseAccount: (id, choice) => ipcRenderer.invoke('office:choose-account', id, choice),
  addRoutine: (input) => ipcRenderer.invoke('office:add-routine', input),
  setRoutineOn: (id, on) => ipcRenderer.invoke('office:set-routine-on', id, on),
  runRoutineNow: (id) => ipcRenderer.invoke('office:run-routine-now', id),
  deleteRoutine: (id) => ipcRenderer.invoke('office:delete-routine', id),
  checkRoutines: () => ipcRenderer.invoke('office:check-routines'),
  setLeadStatus: (id, status) => ipcRenderer.invoke('office:set-lead-status', id, status),
  deleteLead: (id) => ipcRenderer.invoke('office:delete-lead', id),
  exportLeads: () => ipcRenderer.invoke('office:export-leads'),
  setApiKey: (key) => ipcRenderer.invoke('office:set-api-key', key),
  clearApiKey: () => ipcRenderer.invoke('office:clear-api-key'),
  updateSettings: (patch) => ipcRenderer.invoke('office:update-settings', patch),
  copyText: (text) => ipcRenderer.invoke('office:copy-text', text),
  recordStart: (shape) => ipcRenderer.invoke('office:record-start', shape),
  recordChunk: (id, which, data, position) => ipcRenderer.invoke('office:record-chunk', id, which, data, position),
  recordStop: (id, seconds) => ipcRenderer.invoke('office:record-stop', id, seconds),
  recordDiscard: (id) => ipcRenderer.invoke('office:record-discard', id),
  pickOwnMusic: (id) => ipcRenderer.invoke('office:record-pick-music', id),
  musicPreview: (music) => ipcRenderer.invoke('office:music-preview', music),
  makeFullVideo: (id, music) => ipcRenderer.invoke('office:make-full-video', id, music),
  spedOverlaysClear: (id) => ipcRenderer.invoke('office:sped-overlays-clear', id),
  spedOverlay: (id, png, seconds) => ipcRenderer.invoke('office:sped-overlay', id, png, seconds),
  makeSpedVideo: (id, music, count) => ipcRenderer.invoke('office:make-sped-video', id, music, count),
  showVideo: (file) => ipcRenderer.invoke('office:show-video', file),
  onVideoProgress: (cb) => {
    const listener = (_e: unknown, id: string, which: 'full' | 'sped', share: number) => cb(id, which, share)
    ipcRenderer.on('office:video-progress', listener)
    return () => ipcRenderer.removeListener('office:video-progress', listener)
  }
}

contextBridge.exposeInMainWorld('office', api)
