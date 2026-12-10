import type { ApprovalMedia, ConnectionId } from './types'

/** The kinds of file that can go out with a post, by file ending. */
const TYPES: Record<string, Pick<ApprovalMedia, 'kind' | 'mime'>> = {
  jpg: { kind: 'image', mime: 'image/jpeg' },
  jpeg: { kind: 'image', mime: 'image/jpeg' },
  png: { kind: 'image', mime: 'image/png' },
  gif: { kind: 'image', mime: 'image/gif' },
  mp4: { kind: 'video', mime: 'video/mp4' }
}

const MB = 1024 * 1024

/**
 * What each account takes as an uploaded file, and how big. Facebook's own limit for a picture is
 * 10 MB. Videos on a Facebook Page need a permission the sign-in doesn't ask for, so they're left out.
 * Instagram isn't here at all: it only takes a picture that's already online.
 */
const LIMITS: Partial<Record<ConnectionId, Partial<Record<ApprovalMedia['kind'], number>>>> = {
  linkedin: { image: 10 * MB, video: 200 * MB },
  facebook: { image: 10 * MB }
}

/** What kind of file this is going by its name, or null when it isn't one that can be posted. */
export function mediaType(fileName: string): Pick<ApprovalMedia, 'kind' | 'mime'> | null {
  const ending = /\.([a-z0-9]+)$/i.exec(fileName.trim())?.[1].toLowerCase() ?? ''
  return TYPES[ending] ?? null
}

/** True when posts through this kind of account can carry an uploaded picture or video. */
export function takesMedia(target: ConnectionId | null | undefined): boolean {
  return !!target && !!LIMITS[target]
}

/** True when this kind of account can post a video as well as a picture. */
export function takesVideo(target: ConnectionId | null | undefined): boolean {
  return !!target && LIMITS[target]?.video !== undefined
}

/** The file endings the file picker offers for this kind of account. */
export function mediaEndings(target: ConnectionId | null | undefined): string[] {
  const limits = (target && LIMITS[target]) || {}
  return Object.entries(TYPES)
    .filter(([, t]) => limits[t.kind] !== undefined)
    .map(([ending]) => ending)
}

export function formatBytes(bytes: number): string {
  if (bytes >= MB) return `${(bytes / MB).toFixed(bytes >= 10 * MB ? 0 : 1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

const NAMES: Partial<Record<ConnectionId, string>> = { linkedin: 'LinkedIn', facebook: 'Facebook' }

/** Why this file can't go out through this kind of account, in words for the user, or null when it can. */
export function mediaProblem(target: ConnectionId | null | undefined, media: Pick<ApprovalMedia, 'kind' | 'size'>): string | null {
  const limits = target ? LIMITS[target] : undefined
  if (!target || !limits) return "A file can't be attached to this kind of post."
  const limit = limits[media.kind]
  const where = NAMES[target] ?? 'this account'
  if (limit === undefined) return `Agent Office can't post a ${media.kind === 'video' ? 'video' : 'picture'} to ${where} yet. Attach a picture instead.`
  if (media.size <= 0) return 'That file is empty.'
  if (media.size > limit) {
    return `That ${media.kind === 'video' ? 'video' : 'picture'} is ${formatBytes(media.size)}. The most that can go to ${where} from here is ${formatBytes(limit)}.`
  }
  return null
}
