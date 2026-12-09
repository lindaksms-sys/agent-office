import { create } from 'zustand'
import type { AppSnapshot } from '@shared/types'

interface UiState {
  snap: AppSnapshot | null
  selectedAgent: string | null
  tab: 'board' | 'approvals' | 'settings'
  setSnap(snap: AppSnapshot): void
  select(id: string | null): void
  setTab(tab: UiState['tab']): void
}

export const useOffice = create<UiState>((set) => ({
  snap: null,
  selectedAgent: null,
  tab: 'board',
  setSnap: (snap) => set({ snap }),
  select: (selectedAgent) => set({ selectedAgent }),
  setTab: (tab) => set({ tab })
}))

export function pendingApprovalsFor(snap: AppSnapshot | null, agentId: string): number {
  return snap?.approvals.filter((a) => a.agentId === agentId && a.status === 'pending').length ?? 0
}

// Stable empty arrays so selectors don't return a new value on every render.
export const EMPTY_TASKS: AppSnapshot['tasks'] = []
export const EMPTY_APPROVALS: AppSnapshot['approvals'] = []
