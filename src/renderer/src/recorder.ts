import { create } from 'zustand'
import { AGENTS } from '@shared/agents'
import {
  addCaptions,
  CAPTION_MS,
  captionsAt,
  captionsBetween,
  CLEAN_FPS,
  FPS,
  layoutFor,
  openingCaptions,
  overlayRuns,
  SHAPES,
  SPED_CAPTION_MS,
  spedCaptions,
  spedFrameTimes,
  type Caption,
  type Layout,
  type MusicChoice,
  type Rect,
  type RecordShape
} from '@shared/recording'
import { CanvasRecorder, pickEncoder } from './canvas-recorder'
import { useOffice } from './store'

/**
 * Films the app's own window while the team works. Each frame, the office and the side panel are cut out
 * of the window's picture and laid out for the shape picked (tall, square or wide), with a small name and
 * clock and short labels saying what the agents are doing. Two videos are recorded as it goes: the full
 * length one with labels, and a clean one with fewer frames for the sped-up version, which gets its labels
 * when it's made so they stay up long enough to read.
 */

const BG_TOP = '#121520'
const BG_BOTTOM = '#0b0d12'

function rectOf(selector: string, sx: number, sy: number): Rect | null {
  const el = document.querySelector(selector)
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: r.left * sx, y: r.top * sy, w: r.width * sx, h: r.height * sy }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

/** Cuts `text` to fit `max` pixels, ending with an ellipsis. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let t = text
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

const FONT = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'

/** The background and the pieces of the window: the clean picture, before the name and labels go on. */
export function drawBase(ctx: CanvasRenderingContext2D, layout: Layout, source: CanvasImageSource): void {
  const g = ctx.createLinearGradient(0, 0, 0, layout.height)
  g.addColorStop(0, BG_TOP)
  g.addColorStop(1, BG_BOTTOM)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, layout.width, layout.height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  for (const p of layout.pieces) {
    if (p.from.w < 2 || p.from.h < 2) continue
    ctx.drawImage(source, p.from.x, p.from.y, p.from.w, p.from.h, p.to.x, p.to.y, p.to.w, p.to.h)
  }
  // A thin line between the office and the panel when they're stacked.
  if (layout.pieces.length > 1) {
    const y = layout.pieces[1].to.y
    ctx.fillStyle = 'rgba(255,255,255,0.12)'
    ctx.fillRect(0, y - 1, layout.width, 2)
  }
}

/** The name, clock and labels on top. `badge` is e.g. "12× speed" on the sped-up version. */
export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layout: Layout,
  time: string,
  captions: { caption: Caption; alpha: number }[],
  badge?: string
): void {
  // Name and clock.
  const s = layout.stamp.scale
  ctx.save()
  ctx.font = `700 ${Math.round(26 * s)}px ${FONT}`
  const name = 'AGENT OFFICE'
  const rest = `  ·  ${time}${badge ? `  ·  ${badge}` : ''}`
  ctx.textBaseline = 'middle'
  const nameW = ctx.measureText(name).width
  ctx.font = `500 ${Math.round(26 * s)}px ${FONT}`
  const restW = ctx.measureText(rest).width
  const dot = 12 * s
  const padX = 22 * s
  const w = dot + 12 * s + nameW + restW + padX * 2
  const h = 54 * s
  const x = layout.stamp.align === 'center' ? layout.stamp.x - w / 2 : layout.stamp.align === 'right' ? layout.stamp.x - w : layout.stamp.x
  const y = layout.stamp.y - h / 2
  ctx.fillStyle = 'rgba(10,12,18,0.72)'
  roundRect(ctx, x, y, w, h, h / 2)
  ctx.fill()
  ctx.fillStyle = '#d97757'
  ctx.beginPath()
  ctx.arc(x + padX + dot / 2, layout.stamp.y, dot / 2, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = `700 ${Math.round(26 * s)}px ${FONT}`
  ctx.fillText(name, x + padX + dot + 12 * s, layout.stamp.y)
  ctx.fillStyle = 'rgba(255,255,255,0.75)'
  ctx.font = `500 ${Math.round(26 * s)}px ${FONT}`
  ctx.fillText(rest, x + padX + dot + 12 * s + nameW, layout.stamp.y)
  ctx.restore()

  // Labels, newest at the bottom.
  const c = layout.captions
  const k = c.scale
  let bottom = c.bottom
  for (const { caption, alpha } of captions.slice().reverse()) {
    if (alpha <= 0) continue
    ctx.save()
    ctx.globalAlpha = alpha
    const padX = 28 * k
    const padY = 18 * k
    const dot = 16 * k
    const inner = c.maxWidth - padX * 2 - dot - 16 * k
    ctx.font = `700 ${Math.round(38 * k)}px ${FONT}`
    const main = fit(ctx, caption.text, inner)
    const mainW = ctx.measureText(main).width
    ctx.font = `500 ${Math.round(28 * k)}px ${FONT}`
    const sub = caption.sub ? fit(ctx, caption.sub, inner) : ''
    const subW = sub ? ctx.measureText(sub).width : 0
    const w = padX * 2 + dot + 16 * k + Math.max(mainW, subW)
    const h = padY * 2 + 46 * k + (sub ? 38 * k : 0)
    const x = c.align === 'center' ? c.x - w / 2 : c.x
    // Slides up a little as it fades in.
    const y = bottom - h + (1 - alpha) * 14 * k
    ctx.fillStyle = 'rgba(10,12,18,0.86)'
    roundRect(ctx, x, y, w, h, 22 * k)
    ctx.fill()
    ctx.fillStyle = caption.colour
    ctx.fillRect(x, y + 14 * k, 5 * k, h - 28 * k)
    ctx.beginPath()
    ctx.arc(x + padX + dot / 2, y + padY + 23 * k, dot / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#ffffff'
    ctx.font = `700 ${Math.round(38 * k)}px ${FONT}`
    ctx.fillText(main, x + padX + dot + 16 * k, y + padY + 23 * k)
    if (sub) {
      ctx.fillStyle = 'rgba(255,255,255,0.72)'
      ctx.font = `500 ${Math.round(28 * k)}px ${FONT}`
      ctx.fillText(sub, x + padX + dot + 16 * k, y + padY + 46 * k + 19 * k)
    }
    ctx.restore()
    bottom = y - 14 * k
  }
}

function timeOfDay(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export type RecPhase = 'idle' | 'choosing' | 'starting' | 'recording' | 'stopping' | 'finishing'

export interface Finished {
  id: string
  shape: RecordShape
  startedAt: number
  ms: number
  /** False when the clean footage for a sped-up version didn't record. */
  canSpeedUp: boolean
  captions: Caption[]
  layout: Layout
}

interface RecState {
  phase: RecPhase
  shape: RecordShape
  /** Milliseconds recorded so far. */
  elapsed: number
  error: string | null
  finished: Finished | null
  set(patch: Partial<Omit<RecState, 'set'>>): void
}

export const useRecorder = create<RecState>((set) => ({
  phase: 'idle',
  shape: 'tall',
  elapsed: 0,
  error: null,
  finished: null,
  set: (patch) => set(patch)
}))

interface Live {
  id: string
  startedAt: number
  shape: RecordShape
  stream: MediaStream
  video: HTMLVideoElement
  /** The clean picture, recorded for the sped-up version. */
  base: HTMLCanvasElement
  baseCtx: CanvasRenderingContext2D
  /** The clean picture with the name, clock and labels on top: the full-length video. */
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  recorder: CanvasRecorder
  cleanRecorder: CanvasRecorder
  ticks: number
  timer: number
  captions: Caption[]
  layout: Layout | null
  unsubscribe: () => void
}

let live: Live | null = null

/** Starts filming. The window is told to show its recording bar first, so it's never in the video. */
export async function startRecording(shape: RecordShape): Promise<void> {
  const st = useRecorder.getState()
  if (live || st.phase === 'starting' || st.phase === 'recording') return
  st.set({ phase: 'starting', shape, error: null, elapsed: 0, finished: null })
  let stream: MediaStream | null = null
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: FPS }, audio: false })
    const video = document.createElement('video')
    video.muted = true
    video.srcObject = stream
    await video.play()
    const { width, height } = SHAPES[shape]
    const makeCanvas = () => {
      const c = document.createElement('canvas')
      c.width = width
      c.height = height
      const x = c.getContext('2d', { alpha: false })
      if (!x) throw new Error("This computer couldn't set up the video.")
      return [c, x] as const
    }
    const [base, baseCtx] = makeCanvas()
    const [canvas, ctx] = makeCanvas()
    const full = await pickEncoder(width, height, 12_000_000, FPS)
    const cleanEnc = await pickEncoder(width, height, 8_000_000, CLEAN_FPS)
    const { id, startedAt } = await window.office.recordStart(shape)
    const write = (which: 'full' | 'clean') => (data: Uint8Array<ArrayBuffer>, position: number) =>
      window.office.recordChunk(id, which, data.buffer, position)
    const recorder = new CanvasRecorder(canvas, full.codec, full.config, FPS, write('full'))
    const cleanRecorder = new CanvasRecorder(base, cleanEnc.codec, cleanEnc.config, CLEAN_FPS, write('clean'))
    const rec: Live = {
      id,
      startedAt,
      shape,
      stream,
      video,
      base,
      baseCtx,
      canvas,
      ctx,
      recorder,
      cleanRecorder,
      ticks: 0,
      timer: 0,
      captions: openingCaptions(useOffice.getState().snap, AGENTS, 600),
      layout: null,
      unsubscribe: () => undefined
    }
    rec.unsubscribe = useOffice.subscribe((now, before) => {
      if (now.snap === before.snap || !now.snap) return
      rec.captions = addCaptions(rec.captions, captionsBetween(before.snap, now.snap, AGENTS, Date.now() - rec.startedAt))
    })
    // If the window's picture stops (it can't, short of the app closing), stop cleanly.
    stream.getVideoTracks()[0]?.addEventListener('ended', () => void stopRecording())
    live = rec
    rec.timer = window.setInterval(() => frame(rec), 1000 / FPS)
    useRecorder.getState().set({ phase: 'recording' })
  } catch (err) {
    stream?.getTracks().forEach((t) => t.stop())
    live = null
    useRecorder.getState().set({ phase: 'idle', error: err instanceof Error ? err.message : String(err) })
  }
}

function frame(rec: Live): void {
  const { video, ctx } = rec
  if (!video.videoWidth) return
  const t = Date.now() - rec.startedAt
  const sx = video.videoWidth / window.innerWidth
  const sy = video.videoHeight / window.innerHeight
  const stage = rectOf('.stage', sx, sy)
  const panel = rectOf('.sidebar', sx, sy)
  if (!stage || !panel) return
  const hud = rectOf('.hud', sx, sy)
  const tabs = rectOf('.tabs', sx, sy)
  const layout = layoutFor(rec.shape, stage, panel, { office: hud ? hud.y + hud.h + 8 * sy : undefined, panel: tabs?.y })
  rec.layout = layout
  const failed = rec.recorder.error ?? rec.cleanRecorder.error
  if (failed) {
    void cancelRecording().then(() => useRecorder.getState().set({ error: `This computer's video encoder stopped: ${failed}` }))
    return
  }
  drawBase(rec.baseCtx, layout, video)
  // The clean footage only needs half the frames: the sped-up video uses a few of them.
  if (rec.ticks++ % Math.round(FPS / CLEAN_FPS) === 0) rec.cleanRecorder.add(t)
  ctx.drawImage(rec.base, 0, 0)
  drawOverlay(ctx, layout, timeOfDay(Date.now()), captionsAt(rec.captions, t, CAPTION_MS))
  rec.recorder.add(t)
  useRecorder.getState().set({ elapsed: t })
}

export async function stopRecording(): Promise<void> {
  const rec = live
  if (!rec) return
  live = null
  useRecorder.getState().set({ phase: 'stopping' })
  window.clearInterval(rec.timer)
  rec.unsubscribe()
  const ms = Date.now() - rec.startedAt
  rec.stream.getTracks().forEach((t) => t.stop())
  try {
    await Promise.all([rec.recorder.finish(), rec.cleanRecorder.finish()])
    const done = await window.office.recordStop(rec.id, ms / 1000)
    if (!done.ok || !rec.layout) throw new Error('Nothing was recorded. Try again, and keep the app open while it records.')
    useRecorder.getState().set({
      phase: 'finishing',
      elapsed: ms,
      finished: { id: rec.id, shape: rec.shape, startedAt: rec.startedAt, ms, canSpeedUp: !!done.clean, captions: rec.captions, layout: rec.layout }
    })
  } catch (err) {
    void window.office.recordDiscard(rec.id)
    useRecorder.getState().set({ phase: 'idle', error: err instanceof Error ? err.message : String(err) })
  }
}

/** Stops filming and throws it away. */
export async function cancelRecording(): Promise<void> {
  const rec = live
  if (!rec) return
  live = null
  window.clearInterval(rec.timer)
  rec.unsubscribe()
  rec.stream.getTracks().forEach((t) => t.stop())
  rec.recorder.cancel()
  rec.cleanRecorder.cancel()
  await window.office.recordDiscard(rec.id)
  useRecorder.getState().set({ phase: 'idle', elapsed: 0 })
}

/**
 * Makes the sped-up MP4. Each look of the name, clock and labels (timed for the shorter video) is drawn
 * once as a see-through picture; ffmpeg takes frames spread evenly over the clean recording and puts the
 * pictures on top. `onProgress` gets 0 to 1.
 */
export async function makeSpedUp(f: Finished, music: MusicChoice, seconds: number, onProgress: (share: number) => void): Promise<string> {
  const times = spedFrameTimes(f.ms, seconds)
  if (!times.length || !f.canSpeedUp) throw new Error('There is nothing to make a sped-up video from. Record for a bit longer.')
  const captions = spedCaptions(f.captions, times)
  const speed = Math.max(1, Math.round(f.ms / 1000 / seconds))
  const runs = overlayRuns(
    times.length,
    FPS,
    (k) => ({
      time: timeOfDay(f.startedAt + times[k]),
      // Fades in four steps: enough to look smooth at this speed without a picture for every frame.
      on: captionsAt(captions, (k / FPS) * 1000, SPED_CAPTION_MS).map((c) => ({ ...c, alpha: Math.round(c.alpha * 4) / 4 }))
    }),
    (st) => `${st.time}|${st.on.map((c) => `${c.caption.at}:${c.alpha}`).join(',')}`
  )
  const canvas = document.createElement('canvas')
  canvas.width = f.layout.width
  canvas.height = f.layout.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error("This computer couldn't set up the video.")
  await window.office.spedOverlaysClear(f.id)
  for (let i = 0; i < runs.length; i++) {
    const { state, seconds: showFor } = runs[i]
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    drawOverlay(ctx, f.layout, state.time, state.on, `${speed}× speed`)
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!png) throw new Error("The labels for the sped-up video couldn't be drawn.")
    await window.office.spedOverlay(f.id, await png.arrayBuffer(), showFor)
    // Drawing the labels is the first fifth of the work; ffmpeg's progress comes through on its own.
    if (i % 5 === 0) onProgress((i / runs.length) * 0.2)
  }
  return window.office.makeSpedVideo(f.id, music, times.length)
}
