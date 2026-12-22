import type { AgentDefinition, AppSnapshot } from './types'

/**
 * Recording the office for social media. The renderer films its own window (no screen permission needed),
 * lays it out for the shape the user picked and puts short labels on it saying what the team is doing.
 * The main process keeps the footage on disk and uses ffmpeg to make MP4 files with music.
 * Everything in here is plain logic so it can be tested without a window.
 */

export type RecordShape = 'tall' | 'square' | 'wide'

export const SHAPES: Record<RecordShape, { label: string; hint: string; width: number; height: number }> = {
  tall: { label: 'Tall', hint: 'TikTok, Reels and Stories (9:16)', width: 1080, height: 1920 },
  square: { label: 'Square', hint: 'LinkedIn and Instagram feed (1:1)', width: 1080, height: 1080 },
  wide: { label: 'Wide', hint: 'LinkedIn, YouTube and your website (16:9)', width: 1920, height: 1080 }
}

export const RECORD_SHAPES = Object.keys(SHAPES) as RecordShape[]

export function isRecordShape(v: unknown): v is RecordShape {
  return typeof v === 'string' && v in SHAPES
}

/** Frames a second in every video the app makes. */
export const FPS = 30

/** Music that comes with the app. All of it was made for Agent Office and is free to use anywhere (CC0). */
export const MUSIC = [
  { id: 'bright-start', title: 'Bright Start', mood: 'Upbeat and happy' },
  { id: 'lofi-desk', title: 'Lo-fi Desk', mood: 'Laid-back lo-fi beat' },
  { id: 'deep-focus', title: 'Deep Focus', mood: 'Calm and steady' },
  { id: 'momentum', title: 'Momentum', mood: 'Driving, good for sped-up' }
] as const

export type MusicId = (typeof MUSIC)[number]['id']

export function isMusicId(v: unknown): v is MusicId {
  return MUSIC.some((m) => m.id === v)
}

/** Lengths offered for the sped-up version, in seconds. */
export const SPED_LENGTHS = [30, 45, 60] as const
export const DEFAULT_SPED_LENGTH = 45

/** Music file endings the user can pick for their own track. */
export const OWN_MUSIC_ENDINGS = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac']

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** One piece of the filmed window and where it goes in the finished frame. */
export interface Piece {
  from: Rect
  to: Rect
}

export interface Layout {
  width: number
  height: number
  pieces: Piece[]
  /** Where the labels sit: their left edge, centre line or right edge depending on `align`, and their bottom. */
  captions: { x: number; bottom: number; maxWidth: number; align: 'left' | 'center'; scale: number }
  /** Where the small "Agent Office" name and the clock go. */
  stamp: { x: number; y: number; align: 'left' | 'right' | 'center'; scale: number }
}

/** The part of `src` with the same shape as `box`, taken from the middle (like CSS object-fit: cover). */
export function coverCrop(src: Rect, box: { w: number; h: number }, anchorY: 'top' | 'middle' = 'middle'): Rect {
  const want = box.w / box.h
  const have = src.w / src.h
  if (have > want) {
    const w = src.h * want
    return { x: src.x + (src.w - w) / 2, y: src.y, w, h: src.h }
  }
  const h = src.w / want
  return { x: src.x, y: anchorY === 'top' ? src.y : src.y + (src.h - h) / 2, w: src.w, h }
}

/** `src` shrunk or grown to fit inside `box` without cropping, in the middle of it. */
export function containFit(src: { w: number; h: number }, box: Rect): Rect {
  const s = Math.min(box.w / src.w, box.h / src.h)
  const w = src.w * s
  const h = src.h * s
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h }
}

/** How much closer the tall video comes in on the office. */
const OFFICE_ZOOM = 1.05

/** The middle part of `r`, `k` times smaller each way. */
export function zoom(r: Rect, k: number): Rect {
  const w = r.w / k
  const h = r.h / k
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }
}

/**
 * How the office (`stage`) and the side panel (`panel`) are arranged in the finished frame. Both rects are
 * in the filmed picture's pixels. `tops` are where the office's picture (below its buttons) and the panel's
 * tabs start, used by the tall video.
 * - Tall: the office as a square on top, the panel underneath, labels where TikTok's buttons don't cover them.
 * - Square: the whole window, with room above for the name and clock and below for labels.
 * - Wide: the whole window, labels over the bottom of the office.
 */
export function layoutFor(shape: RecordShape, stage: Rect, panel: Rect, tops: { office?: number; panel?: number } = {}): Layout {
  const { width, height } = SHAPES[shape]
  if (shape === 'tall') {
    const top = 150
    const officeBox = { x: 0, y: top, w: width, h: 1100 }
    const panelBox = { x: 0, y: top + officeBox.h, w: width, h: height - top - officeBox.h }
    // In the tall video the office leaves out the buttons along its top and comes in a little closer, and
    // the panel starts at its tabs.
    const officeTop = Math.min(Math.max(tops.office ?? stage.y, stage.y), stage.y + stage.h / 2)
    const office = zoom({ x: stage.x, y: officeTop, w: stage.w, h: stage.y + stage.h - officeTop }, OFFICE_ZOOM)
    const panelTop = Math.min(Math.max(tops.panel ?? panel.y, panel.y), panel.y + panel.h / 2)
    const side = { x: panel.x, y: panelTop, w: panel.w, h: panel.y + panel.h - panelTop }
    return {
      width,
      height,
      pieces: [
        { from: coverCrop(office, officeBox), to: officeBox },
        { from: coverCrop(side, panelBox, 'top'), to: panelBox }
      ],
      captions: { x: width / 2, bottom: top + officeBox.h - 40, maxWidth: width - 120, align: 'center', scale: 1.25 },
      stamp: { x: width / 2, y: 92, align: 'center', scale: 1.3 }
    }
  }
  const whole: Rect = {
    x: Math.min(stage.x, panel.x),
    y: Math.min(stage.y, panel.y),
    w: Math.max(stage.x + stage.w, panel.x + panel.w) - Math.min(stage.x, panel.x),
    h: Math.max(stage.y + stage.h, panel.y + panel.h) - Math.min(stage.y, panel.y)
  }
  if (shape === 'square') {
    const band = 150
    const to = containFit(whole, { x: 0, y: band, w: width, h: height - band * 2 })
    return {
      width,
      height,
      pieces: [{ from: whole, to }],
      captions: { x: width / 2, bottom: height - 28, maxWidth: width - 80, align: 'center', scale: 0.95 },
      stamp: { x: width / 2, y: 92, align: 'center', scale: 1.1 }
    }
  }
  const to = containFit(whole, { x: 0, y: 0, w: width, h: height })
  const k = to.w / whole.w
  const stageRight = to.x + (stage.x + stage.w - whole.x) * k
  return {
    width,
    height,
    pieces: [{ from: whole, to }],
    captions: { x: to.x + 40, bottom: to.y + to.h - 40, maxWidth: stageRight - to.x - 80, align: 'left', scale: 1 },
    stamp: { x: stageRight - 32, y: to.y + to.h - 52, align: 'right', scale: 1 }
  }
}

/** A short label on the video, e.g. "Rae is searching the web" over the task's title. */
export interface Caption {
  /** Milliseconds into the recording when it happened. */
  at: number
  text: string
  sub?: string
  colour: string
}

/** How long a label stays up in the full-length video, in milliseconds. */
export const CAPTION_MS = 4500
/** In the sped-up version labels are timed by the finished video, not the real clock. */
export const SPED_CAPTION_MS = 2200
/** The same label isn't shown again for this long. */
const REPEAT_GAP_MS = 30_000

function lowerFirst(s: string): string {
  return s ? s[0].toLowerCase() + s.slice(1) : s
}

function shorten(s: string, max = 70): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/** "a LinkedIn post", "an email", "a blog post": lower case except for names. */
function channelWords(channel: string): string {
  const c = channel.trim() || 'something'
  const first = c.split(/\s+/)[0]
  // A word with capitals after its first letter (LinkedIn, TikTok) or a known name keeps its capital.
  const keep = /[A-Z]/.test(first.slice(1)) || /^(Facebook|Instagram|Gmail|Twitter|X|YouTube|Substack|Medium|Threads)$/.test(first)
  return keep ? c : lowerFirst(c)
}

/** True for statuses that read well after "Rae is": "Searching the web", "Writing". Not ones that name a task. */
function readsAsDoing(status: string): boolean {
  const first = status.split(/\s+/)[0] ?? ''
  return /^[A-Z][a-z]+ing$/.test(first) && !/["“]/.test(status) && first !== 'Starting'
}

function article(words: string): string {
  return /^[aeiou]/i.test(words) ? 'an' : 'a'
}

/**
 * The labels worth showing when the office changes from `prev` to `next`: an agent starting or finishing
 * a task, what they're doing now ("Rae is searching the web"), something waiting for the user's OK, the
 * user approving it, and new leads. Only real changes in the app make labels.
 */
export function captionsBetween(prev: AppSnapshot | null, next: AppSnapshot, agents: AgentDefinition[], at: number): Caption[] {
  if (!prev) return []
  const out: Caption[] = []
  const agentOf = (id: string) => agents.find((a) => a.id === id)
  const taskTitle = (id: string | null) => (id ? next.tasks.find((t) => t.id === id)?.title ?? prev.tasks.find((t) => t.id === id)?.title : undefined)

  for (const now of next.agents) {
    const before = prev.agents.find((a) => a.id === now.id)
    const def = agentOf(now.id)
    if (!before || !def) continue
    if (now.taskId && now.taskId !== before.taskId) {
      const title = taskTitle(now.taskId)
      out.push({ at, colour: def.colour, text: `${def.name} picked up a new task`, sub: title && shorten(title) })
      continue
    }
    if (!now.taskId && before.taskId) {
      const task = next.tasks.find((t) => t.id === before.taskId)
      if (task && (task.status === 'done' || task.status === 'awaiting-approval')) {
        out.push({ at, colour: def.colour, text: `${def.name} finished a task`, sub: shorten(task.title) })
      }
      continue
    }
    if (now.taskId && now.status !== before.status) {
      // Only statuses that read as "is ...": "Searching the web", "Writing", "Adding a lead to the list".
      if (readsAsDoing(now.status)) {
        const title = taskTitle(now.taskId)
        out.push({ at, colour: def.colour, text: `${def.name} is ${lowerFirst(shorten(now.status, 48))}`, sub: title && shorten(title) })
      }
    }
  }

  /** Batches that already have their label: one for the lot, not one a post. */
  const batches = new Set<string>()
  for (const a of next.approvals) {
    const before = prev.approvals.find((p) => p.id === a.id)
    const def = agentOf(a.agentId)
    if (!def) continue
    const what = channelWords(a.channel)
    if (a.batch) {
      const ready = !before && a.status === 'pending'
      const approved = before?.status === 'pending' && a.status === 'approved'
      if ((!ready && !approved) || batches.has(a.batch.id)) continue
      batches.add(a.batch.id)
      const same = next.approvals.filter((o) => o.batch?.id === a.batch!.id && o.status === a.status)
      const kind = same.every((o) => o.channel === a.channel) ? what : 'post'
      const posts = `${same.length} ${kind}${same.length === 1 ? '' : 's'}`
      if (ready) out.push({ at, colour: def.colour, text: `${def.name} has ${posts} ready for your OK`, sub: 'Waiting in the meeting room' })
      else out.push({ at, colour: def.colour, text: `Approved: ${posts} by ${def.name}`, sub: 'Each goes out at its own time' })
      continue
    }
    if (!before && a.status === 'pending') {
      out.push({ at, colour: def.colour, text: `${def.name} has ${article(what)} ${what} ready for your OK`, sub: 'Waiting in the meeting room' })
    } else if (before?.status === 'pending' && a.status === 'approved') {
      out.push({ at, colour: def.colour, text: `Approved: ${def.name}'s ${what}`, sub: a.delivery?.state === 'sent' ? 'Sent' : undefined })
    }
  }

  const newLeads = next.leads.filter((l) => !prev.leads.some((p) => p.id === l.id))
  const byAgent = new Map<string, number>()
  for (const l of newLeads) byAgent.set(l.foundBy, (byAgent.get(l.foundBy) ?? 0) + 1)
  for (const [id, n] of byAgent) {
    const def = agentOf(id)
    if (def) out.push({ at, colour: def.colour, text: n === 1 ? `${def.name} found a new lead` : `${def.name} found ${n} new leads` })
  }
  return out
}

/** Adds labels to the list, leaving out any that would repeat one shown in the last half minute. */
export function addCaptions(list: Caption[], fresh: Caption[]): Caption[] {
  const out = list.slice()
  for (const c of fresh) {
    if (out.some((o) => o.text === c.text && o.sub === c.sub && c.at - o.at < REPEAT_GAP_MS)) continue
    out.push(c)
  }
  return out
}

/** The labels on screen at `t` (newest last, at most two), with how far each has faded in or out (0 to 1). */
export function captionsAt(list: Caption[], t: number, hold = CAPTION_MS): { caption: Caption; alpha: number }[] {
  const fade = Math.min(300, hold / 6)
  const live = list.filter((c) => t >= c.at && t < c.at + hold)
  return live.slice(-2).map((caption) => {
    const age = t - caption.at
    const alpha = Math.max(0, Math.min(1, age / fade, (hold - age) / fade))
    return { caption, alpha }
  })
}

/**
 * Times the labels for the sped-up video. `frameTimes` are the real times (ms into the recording) of the
 * frames used, in order. A label starts on the first frame at or after it happened. When several land close
 * together, each waits for the one before to have been up a while, so all of them can be read.
 */
export function spedCaptions(list: Caption[], frameTimes: number[], fps = FPS): Caption[] {
  if (!frameTimes.length) return []
  const end = frameTimes.length / fps * 1000
  const out: Caption[] = []
  let free = 0
  for (const c of list) {
    let i = frameTimes.findIndex((ft) => ft >= c.at)
    if (i < 0) {
      // Happened after the last frame was kept: only keep it if it was within a second of it.
      if (c.at - frameTimes[frameTimes.length - 1] > 1000) continue
      i = frameTimes.length - 1
    }
    const at = Math.max((i / fps) * 1000, free)
    if (at > end - 800) continue
    out.push({ ...c, at })
    free = at + SPED_CAPTION_MS * 0.55
  }
  return out
}

/** Frames a second of the clean footage kept for the sped-up version (no labels on it). */
export const CLEAN_FPS = 15

/**
 * The real times (ms into the recording) shown by each frame of a sped-up video `seconds` long, made from
 * a recording `recordedMs` long: evenly spread from start to end.
 */
export function spedFrameTimes(recordedMs: number, seconds: number, fps = FPS): number[] {
  const n = Math.max(0, Math.round(seconds * fps))
  return Array.from({ length: n }, (_, i) => (i * recordedMs) / n)
}

/** One look of the name, clock and labels on the sped-up video, and how long it stays, in seconds. */
export interface OverlayRun<T> {
  state: T
  seconds: number
}

/**
 * Groups the frames of the sped-up video into runs that look the same on top (same clock, same labels at
 * the same fade), so each look is drawn once. `key` says when two frames look the same.
 */
export function overlayRuns<T>(frames: number, fps: number, stateAt: (frame: number) => T, key: (state: T) => string): OverlayRun<T>[] {
  const runs: OverlayRun<T>[] = []
  let lastKey = ''
  for (let k = 0; k < frames; k++) {
    const state = stateAt(k)
    const kk = key(state)
    if (runs.length && kk === lastKey) runs[runs.length - 1].seconds += 1 / fps
    else runs.push({ state, seconds: 1 / fps })
    lastKey = kk
  }
  return runs
}

/** The list ffmpeg reads to show each overlay picture for its time. Names are relative to the list's folder. */
export function overlayList(files: string[], seconds: number[]): string {
  const lines = ['ffconcat version 1.0']
  files.forEach((f, i) => lines.push(`file '${f.replace(/'/g, "'\\''")}'`, `duration ${seconds[i].toFixed(4)}`))
  // The last picture is named again so its duration counts.
  if (files.length) lines.push(`file '${files[files.length - 1].replace(/'/g, "'\\''")}'`)
  return `${lines.join('\n')}\n`
}

/**
 * Makes the sped-up MP4 in one go: `count` frames spread evenly through the clean footage, played at 30 a
 * second, with the overlay pictures from `list` on top and the music looped and faded.
 */
export function spedUpArgs(clean: string, recordedSeconds: number, count: number, list: string, music: string | null, out: string): string[] {
  const seconds = count / FPS
  const rate = count / Math.max(0.1, recordedSeconds)
  return [
    '-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats',
    '-i', clean,
    '-f', 'concat', '-i', list,
    ...musicIn(music),
    '-filter_complex',
    `[0:v]fps=${rate.toFixed(6)},settb=1/${FPS},setpts=N,tpad=stop_mode=clone:stop_duration=3[v];[1:v]format=rgba[o];[v][o]overlay=eof_action=repeat:format=auto,format=yuv420p[out]`,
    '-map', '[out]',
    ...audioOut(music, seconds, 2),
    ...VIDEO_OUT,
    // The frame count sets the length; the looped music stops with the picture.
    '-frames:v', String(count),
    '-shortest',
    '-movflags', '+faststart',
    out
  ]
}

/** Whether a sped-up version is worth making: only when the recording is clearly longer than the result. */
export function spedUpMakesSense(recordedMs: number, seconds: number): boolean {
  return recordedMs > seconds * 1000 * 1.5
}

/** "2:05", or "1:02:05" past an hour. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export interface MusicChoice {
  /** One of MUSIC, "own" for a file the user picked, or none. */
  kind: 'track' | 'own' | 'none'
  file?: string
}

/** ffmpeg settings shared by both videos: H.264 in MP4 at 30 frames a second, which LinkedIn and TikTok take. */
const VIDEO_OUT = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-profile:v', 'high', '-level', '4.1']

function musicIn(music: string | null): string[] {
  return music ? ['-stream_loop', '-1', '-i', music] : []
}

/** Sound settings: the music is input number `input`, faded in at the start and out at the end. */
function audioOut(music: string | null, seconds: number, input = 1): string[] {
  if (!music) return ['-an']
  const fadeOut = Math.max(0, seconds - 2.5)
  return [
    '-map', `${input}:a:0`,
    '-af', `afade=t=in:st=0:d=1,afade=t=out:st=${fadeOut.toFixed(2)}:d=2.5`,
    '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-ac', '2'
  ]
}

/** Makes the full-length MP4 from the recorded footage, with the music looped and faded at both ends. */
export function fullLengthArgs(footage: string, music: string | null, seconds: number, out: string): string[] {
  return [
    '-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats',
    '-i', footage,
    ...musicIn(music),
    '-map', '0:v:0',
    ...audioOut(music, seconds),
    ...VIDEO_OUT,
    '-t', seconds.toFixed(2),
    '-movflags', '+faststart',
    out
  ]
}

/** "Agent Office 2026-12-14 09.30 tall.mp4", in local time. */
export function videoName(startedAt: number, shape: RecordShape, sped: boolean): string {
  const d = new Date(startedAt)
  const p = (n: number) => String(n).padStart(2, '0')
  const when = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`
  return `Agent Office ${when} ${shape}${sped ? ' sped-up' : ''}.mp4`
}

/** Seconds of video so far, read from ffmpeg's -progress output. Null when the text has no time in it. */
export function progressSeconds(text: string): number | null {
  const m = [...text.matchAll(/out_time_(?:us|ms)=(\d+)/g)].pop()
  return m ? Number(m[1]) / 1e6 : null
}

/**
 * Labels for the start of a recording: what each agent already at work is doing, a moment apart so they
 * can be read one by one. Agents with nothing to do aren't mentioned.
 */
export function openingCaptions(snap: AppSnapshot | null, agents: AgentDefinition[], at: number): Caption[] {
  if (!snap) return []
  const out: Caption[] = []
  for (const st of snap.agents) {
    const def = agents.find((a) => a.id === st.id)
    if (!def || !st.taskId) continue
    const title = snap.tasks.find((t) => t.id === st.taskId)?.title
    const text = readsAsDoing(st.status) ? `${def.name} is ${lowerFirst(shorten(st.status, 48))}` : `${def.name} is on a task`
    out.push({ at: at + out.length * 1800, colour: def.colour, text, sub: title && shorten(title) })
  }
  return out
}
