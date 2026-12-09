import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Approval, Settings, Task } from '@shared/types'

export interface PersistedState {
  tasks: Task[]
  approvals: Approval[]
  settings: Omit<Settings, 'hasApiKey'>
}

export const DEFAULT_SETTINGS: PersistedState['settings'] = {
  model: 'claude-opus-5-5',
  effort: 'medium',
  autopilot: false
}

function dataDir(): string {
  const dir = app.getPath('userData')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

const stateFile = () => join(dataDir(), 'office.json')
const keyFile = () => join(dataDir(), 'anthropic-key.bin')

export function loadState(): PersistedState {
  try {
    const raw = JSON.parse(readFileSync(stateFile(), 'utf8')) as Partial<PersistedState>
    return {
      tasks: raw.tasks ?? [],
      approvals: raw.approvals ?? [],
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) }
    }
  } catch {
    return { tasks: [], approvals: [], settings: { ...DEFAULT_SETTINGS } }
  }
}

export function saveState(state: PersistedState): void {
  // Write then rename so a crash never leaves a half-written file.
  const tmp = stateFile() + '.tmp'
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
  renameSync(tmp, stateFile())
}

/**
 * The API key is encrypted with the operating system's keychain (Keychain on macOS,
 * DPAPI on Windows) and never leaves the main process.
 */
export function saveApiKey(key: string): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Your system's secure storage isn't available, so the key can't be saved safely.")
  }
  writeFileSync(keyFile(), safeStorage.encryptString(key))
}

export function loadApiKey(): string | null {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY
  try {
    if (!existsSync(keyFile())) return null
    return safeStorage.decryptString(readFileSync(keyFile()))
  } catch {
    return null
  }
}

export function clearApiKey(): void {
  rmSync(keyFile(), { force: true })
}
