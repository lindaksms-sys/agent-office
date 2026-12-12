import { create } from 'zustand'
import type { AppSnapshot, UpdateNews } from '@shared/types'

export type CameraView = 'close' | 'overview' | 'board'

interface UiState {
  snap: AppSnapshot | null
  selectedAgent: string | null
  tab: 'board' | 'leads' | 'approvals' | 'memory' | 'projects' | 'routines' | 'settings'
  /** Ask the 3D camera to fly somewhere. The number changes every time so repeat asks still count. */
  cameraRequest: { view: CameraView; n: number } | null
  /** A newer version of the app that's out, once that's known. */
  news: UpdateNews | null
  setNews(news: UpdateNews | null): void
  setSnap(snap: AppSnapshot): void
  select(id: string | null): void
  setTab(tab: UiState['tab']): void
  /** Fly in close to the selected agent, over to the meeting room board, or back out to see the whole office. */
  lookAt(view: CameraView): void
}

export const useOffice = create<UiState>((set) => ({
  snap: null,
  selectedAgent: null,
  tab: 'board',
  cameraRequest: null,
  news: null,
  setNews: (news) => set({ news }),
  setSnap: (snap) => set({ snap }),
  select: (selectedAgent) => set({ selectedAgent }),
  setTab: (tab) => set({ tab }),
  lookAt: (view) =>
    set((s) => ({
      cameraRequest: { view, n: (s.cameraRequest?.n ?? 0) + 1 },
      // Only the close-up is about an agent. The other views let go of whoever was picked.
      selectedAgent: view === 'close' ? s.selectedAgent : null
    }))
}))

export function pendingApprovalsFor(snap: AppSnapshot | null, agentId: string): number {
  return snap?.approvals.filter((a) => a.agentId === agentId && a.status === 'pending').length ?? 0
}

// Stable empty arrays so selectors don't return a new value on every render.
export const EMPTY_TASKS: AppSnapshot['tasks'] = []
export const EMPTY_APPROVALS: AppSnapshot['approvals'] = []
export const EMPTY_LEADS: AppSnapshot['leads'] = []
export const EMPTY_NOTES: AppSnapshot['notes'] = []
export const EMPTY_PROJECTS: AppSnapshot['projects'] = []
export const EMPTY_ROUTINES: AppSnapshot['routines'] = []
export const EMPTY_CONNECTIONS: AppSnapshot['connections'] = []
export const EMPTY_FOLDERS: AppSnapshot['folders'] = []
