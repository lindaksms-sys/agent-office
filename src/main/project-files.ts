import { randomBytes } from 'node:crypto'
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { formatBytes } from '@shared/media'
import { PROJECT_LIMITS, SHOT_ENDINGS } from '@shared/projects'
import type { ProjectShot } from '@shared/types'
import { looksLike } from './media'

/**
 * Keeps the screenshots the user adds to their projects. Each is copied into the app's own folder, under
 * the project's id, so it's still there if the original is moved, and nothing outside that folder is read
 * again after the user picked it. Agents never see these files: they only know the caption the user wrote.
 */

const SAFE = /^[A-Za-z0-9_-]{1,80}$/

function folderFor(dir: string, projectId: string): string {
  if (!SAFE.test(projectId)) throw new Error('Unknown project.')
  return join(dir, projectId)
}

/** Where a screenshot's copy lives. Ids are made by the app, but they end up in a path, so they're checked. */
export function shotPath(dir: string, projectId: string, shotId: string): string {
  if (!SAFE.test(shotId)) throw new Error('Unknown screenshot.')
  return join(folderFor(dir, projectId), shotId)
}

function firstBytes(path: string, count: number): Buffer {
  const head = Buffer.alloc(count)
  const fd = openSync(path, 'r')
  try {
    readSync(fd, head, 0, count, 0)
  } finally {
    closeSync(fd)
  }
  return head
}

/** A short id for a screenshot, easy for an agent to copy back exactly. */
export const newShotId = (): string => `shot-${randomBytes(4).toString('hex')}`

/** Checks a picture the user picked and keeps a copy. Throws with a message for the user when it can't be used. */
export function storeShot(dir: string, projectId: string, sourcePath: string, id = newShotId()): ProjectShot {
  const name = basename(sourcePath)
  const ending = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? ''
  const mime = SHOT_ENDINGS[ending]
  if (!mime) throw new Error(`"${name}" isn't a JPEG or PNG picture.`)
  const stats = statSync(sourcePath)
  if (!stats.isFile() || stats.size === 0) throw new Error(`"${name}" is empty.`)
  if (stats.size > PROJECT_LIMITS.shotBytes) {
    throw new Error(`"${name}" is ${formatBytes(stats.size)}. Screenshots can be up to ${formatBytes(PROJECT_LIMITS.shotBytes)}.`)
  }
  if (!looksLike(mime, firstBytes(sourcePath, 12))) throw new Error(`"${name}" says it's a picture, but its contents say otherwise.`)
  mkdirSync(folderFor(dir, projectId), { recursive: true })
  copyFileSync(sourcePath, shotPath(dir, projectId, id))
  return { id, name: name.slice(0, 200), mime, size: stats.size, caption: '' }
}

/** A screenshot as a data: address the Projects tab can show, or null when its file has gone. */
export function previewShot(dir: string, projectId: string, shot: Pick<ProjectShot, 'id' | 'mime'>): string | null {
  const path = shotPath(dir, projectId, shot.id)
  if (!existsSync(path)) return null
  return `data:${shot.mime};base64,${readFileSync(path).toString('base64')}`
}

export function deleteShot(dir: string, projectId: string, shotId: string): void {
  rmSync(shotPath(dir, projectId, shotId), { force: true })
}

export function deleteProjectFiles(dir: string, projectId: string): void {
  rmSync(folderFor(dir, projectId), { recursive: true, force: true })
}

/** Clears out files left by projects and screenshots that were removed while the office was closed. */
export function pruneShots(dir: string, keep: ReadonlyMap<string, ReadonlySet<string>>): void {
  if (!existsSync(dir)) return
  for (const projectId of readdirSync(dir)) {
    const shots = keep.get(projectId)
    if (!shots) {
      rmSync(join(dir, projectId), { recursive: true, force: true })
      continue
    }
    for (const file of readdirSync(join(dir, projectId))) {
      if (!shots.has(file)) rmSync(join(dir, projectId, file), { force: true })
    }
  }
}
