import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setHost } from '../src/main/host'
import { nodeHost } from '../src/main/hosts/node'
import { DEFAULT_SETTINGS, loadState, loadTrouble, saveState, type PersistedState } from '../src/main/store'
import type { Task } from '../src/shared/types'

const made: string[] = []
function office(): string {
  const dir = mkdtempSync(join(tmpdir(), 'office-store-'))
  made.push(dir)
  setHost(nodeHost({ dataDir: dir, passphrase: 'correct horse battery staple' }))
  return dir
}
afterEach(() => {
  vi.useRealTimers()
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const task = (title: string): Task =>
  ({ id: title, title, brief: '', assignee: null, tags: [], status: 'done', output: 'Done', followUps: [], workedBy: null, createdAt: 1, updatedAt: 1 }) as unknown as Task
const state = (...titles: string[]): PersistedState => ({
  tasks: titles.map(task),
  approvals: [],
  leads: [],
  notes: [],
  routines: [],
  settings: { ...DEFAULT_SETTINGS }
})
const titles = (s: PersistedState) => s.tasks.map((t) => t.title)

describe('the saved office', () => {
  it('starts empty with nothing to say on a first run', () => {
    office()
    expect(loadState().tasks).toEqual([])
    expect(loadTrouble()).toBeNull()
  })

  it('comes back as it was saved', () => {
    const dir = office()
    loadState()
    saveState(state('One', 'Two'))
    expect(titles(loadState())).toEqual(['One', 'Two'])
    expect(loadTrouble()).toBeNull()
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })

  it('keeps the office as it stood at the start of a session as an earlier copy', () => {
    const dir = office()
    loadState()
    saveState(state('Yesterday'))
    // A new session: the first save keeps what was there before writing over it.
    loadState()
    saveState(state('Yesterday', 'Today'))
    expect(JSON.parse(readFileSync(join(dir, 'office.backup.json'), 'utf8')).tasks.map((t: Task) => t.title)).toEqual(['Yesterday'])
    // Saves that follow soon after leave the earlier copy alone.
    saveState(state('Yesterday', 'Today', 'More'))
    expect(JSON.parse(readFileSync(join(dir, 'office.backup.json'), 'utf8')).tasks.map((t: Task) => t.title)).toEqual(['Yesterday'])
  })

  it('refreshes the earlier copy every so often while the office stays open', () => {
    vi.useFakeTimers({ now: new Date('2026-12-11T08:00:00Z') })
    const dir = office()
    loadState()
    saveState(state('One'))
    saveState(state('One', 'Two'))
    vi.setSystemTime(new Date('2026-12-11T08:11:00Z'))
    saveState(state('One', 'Two', 'Three'))
    expect(JSON.parse(readFileSync(join(dir, 'office.backup.json'), 'utf8')).tasks).toHaveLength(2)
  })

  for (const [what, damage] of [
    ['cut short', '{"tasks":[{"id":"One","title":"O'],
    ['empty', ''],
    ['not an office at all', '[1,2,3]'],
    ['holding the wrong kind of thing', '{"tasks":"none"}']
  ] as const) {
    it(`opens from the earlier copy when the file is ${what}, and keeps the damaged one`, () => {
      const dir = office()
      loadState()
      saveState(state('Kept'))
      loadState()
      saveState(state('Kept', 'Newest'))
      writeFileSync(join(dir, 'office.json'), damage)

      expect(titles(loadState())).toEqual(['Kept'])
      expect(loadTrouble()).toMatch(/opened from the copy made a little earlier/)
      const aside = readdirSync(dir).filter((f) => f.startsWith('office.damaged-'))
      expect(aside).toHaveLength(1)
      expect(readFileSync(join(dir, aside[0]), 'utf8')).toBe(damage)
      expect(loadTrouble()).toContain(aside[0])
      // The damaged file is out of the way, so the next save can't be mistaken for it.
      expect(existsSync(join(dir, 'office.json'))).toBe(false)
    })
  }

  it('starts empty and says so when there is no earlier copy either', () => {
    const dir = office()
    writeFileSync(join(dir, 'office.json'), 'not json')
    expect(loadState().tasks).toEqual([])
    expect(loadTrouble()).toMatch(/no earlier copy to open, so the office has started empty/)
    expect(readdirSync(dir).filter((f) => f.startsWith('office.damaged-'))).toHaveLength(1)
  })

  it("never writes over a damaged file, even when the earlier copy can't be read either", () => {
    const dir = office()
    writeFileSync(join(dir, 'office.json'), 'damaged main')
    writeFileSync(join(dir, 'office.backup.json'), 'damaged copy')
    loadState()
    saveState(state('Fresh'))
    const aside = readdirSync(dir).filter((f) => f.startsWith('office.damaged-'))
    expect(readFileSync(join(dir, aside[0]), 'utf8')).toBe('damaged main')
    expect(titles(loadState())).toEqual(['Fresh'])
    expect(loadTrouble()).toBeNull()
  })

  it('carries on from a restored office without trouble next time', () => {
    const dir = office()
    loadState()
    saveState(state('Kept'))
    loadState()
    saveState(state('Kept', 'Newest'))
    writeFileSync(join(dir, 'office.json'), '')
    const restored = loadState()
    saveState({ ...restored, tasks: [...restored.tasks, task('After')] })
    expect(titles(loadState())).toEqual(['Kept', 'After'])
    expect(loadTrouble()).toBeNull()
  })

  it('fills in settings and lists a file saved by an older version leaves out', () => {
    const dir = office()
    writeFileSync(join(dir, 'office.json'), JSON.stringify({ tasks: [task('Old')], settings: { model: 'claude-sonnet-5-5' } }))
    const loaded = loadState()
    expect(titles(loaded)).toEqual(['Old'])
    expect(loaded.settings.model).toBe('claude-sonnet-5-5')
    expect(loaded.settings.runsOn).toBe('computer')
    expect(loaded.routines).toEqual([])
    expect(loadTrouble()).toBeNull()
  })
})
