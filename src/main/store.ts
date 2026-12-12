import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import type { CloudSetup } from './cloud'
import { host } from './host'
import {
  DEFAULT_CLOUD_CAP,
  DEFAULT_SEARCH_LIMIT,
  type Approval,
  type Lead,
  type Project,
  type Routine,
  type RoutineCloud,
  type Settings,
  type Task,
  type SharedFolder,
  type TeamNote
} from '@shared/types'

export interface PersistedState {
  tasks: Task[]
  approvals: Approval[]
  leads: Lead[]
  notes: TeamNote[]
  /** What the user has built. Missing in files saved before projects existed. */
  projects?: Project[]
  /** Folders on this computer that agents may read. Missing in files saved before folders existed. */
  folders?: SharedFolder[]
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
  cloudCap: DEFAULT_CLOUD_CAP,
  checkUpdates: true
}

function dataDir(): string {
  const dir = host().dataDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

const stateFile = () => join(dataDir(), 'office.json')
/** Where the office is saved, for making a copy of it. */
export const officeFile = (): string => stateFile()
/** The folder everything the app keeps lives in. */
export const officeFolder = (): string => dataDir()
/** The office as it stood a little while ago, kept in case the main file is ever damaged. */
const backupFile = () => join(dataDir(), 'office.backup.json')
const keyFile = () => join(dataDir(), 'anthropic-key.bin')

/** How often the earlier copy is refreshed while the office is open. */
const BACKUP_EVERY_MS = 10 * 60_000

const fresh = (): PersistedState => ({ tasks: [], approvals: [], leads: [], notes: [], projects: [], folders: [], routines: [], settings: { ...DEFAULT_SETTINGS } })

/** Throws when the text isn't a saved office: cut short, empty or not ours. */
function parseState(text: string): PersistedState {
  const raw = JSON.parse(text) as Partial<PersistedState> | null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Not a saved office.')
  for (const list of ['tasks', 'approvals', 'leads', 'notes', 'projects', 'folders', 'routines'] as const) {
    if (raw[list] !== undefined && !Array.isArray(raw[list])) throw new Error('Not a saved office.')
  }
  return {
    tasks: raw.tasks ?? [],
    approvals: raw.approvals ?? [],
    leads: raw.leads ?? [],
    notes: raw.notes ?? [],
    projects: raw.projects ?? [],
    folders: raw.folders ?? [],
    ...(raw.cloud ? { cloud: raw.cloud } : {}),
    routines: raw.routines ?? [],
    ...(raw.routineLeftovers?.length ? { routineLeftovers: raw.routineLeftovers } : {}),
    settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) }
  }
}

let trouble: string | null = null
let lastBackup = 0

/** What went wrong reading the saved office at start-up, in words for the user. Null when nothing did. */
export const loadTrouble = (): string | null => trouble

/**
 * Reads the saved office. A file that can't be read is never thrown away or written over: it's moved aside
 * under a name with the date in it, and the office opens from the earlier copy when there is one.
 */
export function loadState(): PersistedState {
  trouble = null
  lastBackup = 0
  if (!existsSync(stateFile())) return fresh()
  try {
    return parseState(readFileSync(stateFile(), 'utf8'))
  } catch {
    const aside = join(dataDir(), `office.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
    let kept = true
    try {
      renameSync(stateFile(), aside)
    } catch {
      kept = false
    }
    const where = kept ? ` The damaged file was kept as ${aside}.` : ''
    try {
      const earlier = parseState(readFileSync(backupFile(), 'utf8'))
      trouble = `The file your office is saved in couldn't be read, so it was opened from the copy made a little earlier. The last few minutes of changes may be missing.${where}`
      return earlier
    } catch {
      trouble = `The file your office is saved in couldn't be read and there was no earlier copy to open, so the office has started empty.${where}`
      return fresh()
    }
  }
}

/** Writes a file so that it's either the old one or the whole new one on disk, never part of each. */
function writeWhole(file: string, text: string): void {
  const tmp = file + '.tmp'
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, text, null, 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(tmp, file)
}

export function saveState(state: PersistedState): void {
  // Before the first save of a session, and every so often after that, keep the file as it stands as the
  // earlier copy. It's always a file this app read or wrote in full, so it's one that can be opened.
  const now = Date.now()
  if (now - lastBackup >= BACKUP_EVERY_MS && existsSync(stateFile())) {
    try {
      copyFileSync(stateFile(), backupFile() + '.tmp')
      renameSync(backupFile() + '.tmp', backupFile())
      lastBackup = now
    } catch {
      // No earlier copy this time. Saving the office itself matters more.
    }
  }
  writeWhole(stateFile(), JSON.stringify(state, null, 2))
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
