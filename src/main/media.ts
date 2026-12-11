import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { mediaProblem, mediaType } from '@shared/media'
import type { ApprovalMedia, ConnectionId, ProjectShot } from '@shared/types'

/**
 * Keeps the pictures and videos the user attaches to posts. Each one is copied into the app's own
 * folder under the approval's id, so the post still goes out if the original is moved or deleted,
 * and so nothing outside that folder is ever read again after the user picked it.
 */

/** A file ready to upload: what the app knows about it, plus its contents. */
export interface MediaFile extends ApprovalMedia {
  data: Buffer
}

/** Approval ids are made by the app, but they end up in a file name, so be strict about what one looks like. */
function fileFor(dir: string, approvalId: string): string {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(approvalId)) throw new Error('Unknown approval.')
  return join(dir, approvalId)
}

/** True when the file's first bytes are what its name says it is. A renamed file would only fail later, on upload. */
export function looksLike(mime: string, head: Buffer): boolean {
  if (mime === 'image/jpeg') return head[0] === 0xff && head[1] === 0xd8
  if (mime === 'image/png') return head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  if (mime === 'image/gif') return head.subarray(0, 4).toString('latin1') === 'GIF8'
  if (mime === 'video/mp4') return head.subarray(4, 8).toString('latin1') === 'ftyp'
  return false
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

/**
 * Checks the file the user picked and copies it in. Throws with a message for the user when it's
 * not a kind of file, or a size, that this kind of account takes.
 */
export function storeMedia(dir: string, approvalId: string, sourcePath: string, target: ConnectionId | null): ApprovalMedia {
  const name = basename(sourcePath)
  const type = mediaType(name)
  if (!type) throw new Error('That kind of file can\'t be posted. Pick a JPEG, PNG or GIF picture, or an MP4 video.')
  const stats = statSync(sourcePath)
  if (!stats.isFile()) throw new Error("That isn't a file.")
  const media: ApprovalMedia = { ...type, name: name.slice(0, 200), size: stats.size }
  const problem = mediaProblem(target, media)
  if (problem) throw new Error(problem)
  if (!looksLike(type.mime, firstBytes(sourcePath, 12))) {
    throw new Error(`That file's name says it's a ${type.kind === 'video' ? 'video' : 'picture'}, but its contents say otherwise. Pick another one.`)
  }
  mkdirSync(dir, { recursive: true })
  copyFileSync(sourcePath, fileFor(dir, approvalId))
  return media
}

/** True when these bytes are a PNG picture. */
export function isPng(data: Uint8Array): boolean {
  return data.length > 8 && looksLike('image/png', Buffer.from(data.subarray(0, 12)))
}

/** True when these bytes are a JPEG picture. */
export function isJpeg(data: Uint8Array): boolean {
  return data.length > 8 && looksLike('image/jpeg', Buffer.from(data.subarray(0, 12)))
}

/**
 * Keeps a picture an agent designed, already turned into a PNG, as the file that goes out with the post.
 * The bytes come from the app's window, so they're checked like any other file.
 */
export function storeDesign(dir: string, approvalId: string, name: string, png: Uint8Array, target: ConnectionId | null): ApprovalMedia {
  if (!isPng(png)) throw new Error("That picture couldn't be made into a PNG.")
  const media: ApprovalMedia = { kind: 'image', mime: 'image/png', name: name.slice(0, 200), size: png.length, designed: true }
  const problem = mediaProblem(target, media)
  if (problem) throw new Error(problem)
  mkdirSync(dir, { recursive: true })
  writeFileSync(fileFor(dir, approvalId), png)
  return media
}

/** The attached file with its contents, ready to upload. */
export function readMedia(dir: string, approvalId: string, media: ApprovalMedia): MediaFile {
  const path = fileFor(dir, approvalId)
  if (!existsSync(path)) throw new Error(`The ${media.kind === 'video' ? 'video' : 'picture'} for this post has gone missing. Attach it again.`)
  return { ...media, data: readFileSync(path) }
}

/** A picture as a data: address the approvals list can show. Videos and big pictures get no preview. */
export function previewMedia(dir: string, approvalId: string, media: ApprovalMedia): string | null {
  if (media.kind !== 'image') return null
  const path = fileFor(dir, approvalId)
  if (!existsSync(path)) return null
  return `data:${media.mime};base64,${readFileSync(path).toString('base64')}`
}

export function deleteMedia(dir: string, approvalId: string): void {
  rmSync(fileFor(dir, approvalId), { force: true })
}

/** Clears out files whose approval no longer has them attached, e.g. after a task was deleted. */
export function pruneMedia(dir: string, keep: Iterable<string>): void {
  if (!existsSync(dir)) return
  const wanted = new Set(keep)
  for (const name of readdirSync(dir)) {
    if (!wanted.has(name)) rmSync(join(dir, name), { force: true })
  }
}

/**
 * Puts a copy of one of the user's project screenshots on a post, as if they'd attached it themselves.
 * Gives back what to note on the approval, or null when the file is gone or this kind of post can't take it.
 */
export function attachShot(
  dir: string,
  approvalId: string,
  shotPath: string,
  shot: Pick<ProjectShot, 'name' | 'mime'>,
  target: ConnectionId | null
): ApprovalMedia | null {
  if (!existsSync(shotPath)) return null
  const size = statSync(shotPath).size
  const media: ApprovalMedia = { kind: 'image', mime: shot.mime, name: shot.name.slice(0, 200), size }
  if (mediaProblem(target, media)) return null
  if (!looksLike(shot.mime, firstBytes(shotPath, 12))) return null
  mkdirSync(dir, { recursive: true })
  copyFileSync(shotPath, fileFor(dir, approvalId))
  return media
}
