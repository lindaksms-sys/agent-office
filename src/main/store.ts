import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CloudSetup } from './cloud'
import { host } from './host'
import {
  DEFAULT_CLOUD_CAP,
  DEFAULT_SEARCH_LIMIT,
  type Approval,
  type Lead,
  type Routine,
  type RoutineCloud,
  type Settings,
  type Task,
  type TeamNote
} from '@shared/types'

export interface PersistedState {
  tasks: Task[]
  approvals: Approval[]
  leads: Lead[]
  notes: TeamNote[]
  /** What the app has set up on Anthropic's cloud. Missing until the first task runs there. */
  cloud?: CloudSetup
  /** Tasks the team starts by itself at set times. Missing in files saved before routines existed. */
  routines?: Routine[]
  /** What deleted routines left on Anthropic's cloud, still to be cleared away there. */
  routineLeftovers?: RoutineCloud[]
  settings: Omit<Settings, 'hasApiKey'>
}

export const DEFAULT_SETTINGS: PersistedState['settings'] = {
  model: 'claude-opus-5-5',
  effort: 'medium',
  autopilot: false,
  searchLimit: DEFAULT_SEARCH_LIMIT,
  blogRules: '',
  memoryMode: 'ask',
  runsOn: 'computer',
  cloudCap: DEFAULT_CLOUD_CAP
}

function dataDir(): string {
  const dir = host().dataDir()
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
      leads: raw.leads ?? [],
      notes: raw.notes ?? [],
      ...(raw.cloud ? { cloud: raw.cloud } : {}),
      routines: raw.routines ?? [],
      ...(raw.routineLeftovers?.length ? { routineLeftovers: raw.routineLeftovers } : {}),
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) }
    }
  } catch {
    return { tasks: [], approvals: [], leads: [], notes: [], settings: { ...DEFAULT_SETTINGS } }
  }
}

export function saveState(state: PersistedState): void {
  // Write then rename so a crash never leaves a half-written file.
  const tmp = stateFile() + '.tmp'
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
  renameSync(tmp, stateFile())
}

/**
 * The API key is encrypted by whatever the office runs on (the system keychain in the desktop app,
 * the owner's passphrase where there's no window) and never leaves this process. It's decrypted once
 * at start-up and kept in memory, so the rest of the app can ask for it without waiting.
 */
let cachedKey: string | null = null

/** Reads the saved key into memory. Call once, after the app is ready. */
export async function initApiKey(): Promise<void> {
  cachedKey = null
  try {
    if (!existsSync(keyFile())) return
    const { text, stale } = await host().decrypt(readFileSync(keyFile()))
    cachedKey = text
    // The system has a newer or stronger key, so store the API key again under that one.
    if (stale) writeFileSync(keyFile(), await host().encrypt(text))
  } catch {
    // An unreadable key file is treated as no key: the app asks for it again.
  }
}

export async function saveApiKey(key: string): Promise<void> {
  if (!(await host().canEncrypt())) {
    throw new Error("Your system's secure storage isn't available, so the key can't be saved safely.")
  }
  writeFileSync(keyFile(), await host().encrypt(key))
  cachedKey = key
}

export function loadApiKey(): string | null {
  return process.env.ANTHROPIC_API_KEY || cachedKey
}

export function clearApiKey(): void {
  rmSync(keyFile(), { force: true })
  cachedKey = null
}
