/**
 * Records what's drawn on a canvas to a Matroska (MKV) file, written front to back as it goes.
 *
 * Frames go to the computer's own video encoder (WebCodecs): H.264 where it can make it, VP9 or VP8
 * otherwise. When the encoder can't keep up, the frame is skipped rather than queued, so a long recording
 * on a slow computer never fills its memory; the browser's own MediaRecorder queues instead, which is why
 * it isn't used. The file has no sizes written ahead (like a live stream), so whatever was recorded can be
 * read even if the app closes part-way. ffmpeg turns it into the MP4s afterwards.
 */

// ---- A small Matroska writer ------------------------------------------------------------------------------

function vint(n: number): number[] {
  // Sizes up to 2^56 - 2, in as few bytes as fit.
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const out: number[] = []
      let v = n
      for (let i = len - 1; i >= 0; i--) {
        out[i] = v % 256
        v = Math.floor(v / 256)
      }
      out[0] |= 1 << (8 - len)
      return out
    }
  }
  throw new Error('Too big for Matroska')
}

const UNKNOWN_SIZE = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]

function idBytes(id: number): number[] {
  const out: number[] = []
  let v = id
  while (v > 0) {
    out.unshift(v & 0xff)
    v = Math.floor(v / 256)
  }
  return out
}

function el(id: number, body: number[]): number[] {
  return [...idBytes(id), ...vint(body.length), ...body]
}

function uint(id: number, n: number): number[] {
  const b: number[] = []
  let v = Math.max(0, Math.floor(n))
  do {
    b.unshift(v & 0xff)
    v = Math.floor(v / 256)
  } while (v > 0)
  return el(id, b)
}

function str(id: number, s: string): number[] {
  return el(id, [...new TextEncoder().encode(s)])
}

export const MKV_CODEC: Record<string, string> = { avc: 'V_MPEG4/ISO/AVC', vp9: 'V_VP9', vp8: 'V_VP8' }

/** The start of the file: what it is, then the one video track. Timecodes are in milliseconds. */
export function mkvHeader(codec: keyof typeof MKV_CODEC, width: number, height: number, fps: number, codecPrivate?: Uint8Array): Uint8Array {
  const ebml = el(0x1a45dfa3, [
    ...uint(0x4286, 1),
    ...uint(0x42f7, 1),
    ...uint(0x42f2, 4),
    ...uint(0x42f3, 8),
    ...str(0x4282, 'matroska'),
    ...uint(0x4287, 4),
    ...uint(0x4285, 2)
  ])
  const info = el(0x1549a966, [...uint(0x2ad7b1, 1_000_000), ...str(0x4d80, 'Agent Office'), ...str(0x5741, 'Agent Office')])
  const track = el(0xae, [
    ...uint(0xd7, 1),
    ...uint(0x73c5, 1),
    ...uint(0x83, 1),
    ...uint(0x9c, 0),
    ...str(0x86, MKV_CODEC[codec]),
    ...(codecPrivate?.length ? el(0x63a2, [...codecPrivate]) : []),
    ...uint(0x23e383, Math.round(1e9 / fps)),
    ...el(0xe0, [...uint(0xb0, width), ...uint(0xba, height)])
  ])
  const tracks = el(0x1654ae6b, track)
  // The segment's size isn't known until the end, so it's written as "unknown", as live streams do.
  const segment = [0x18, 0x53, 0x80, 0x67, ...UNKNOWN_SIZE]
  return Uint8Array.from([...ebml, ...segment, ...info, ...tracks])
}

/** A cluster: a run of frames that share a starting time. Its size is "unknown" too. */
export function mkvCluster(timecodeMs: number): Uint8Array {
  return Uint8Array.from([0x1f, 0x43, 0xb6, 0x75, ...UNKNOWN_SIZE, ...uint(0xe7, timecodeMs)])
}

/** One frame, `relMs` after its cluster's start (-32768 to 32767). */
export function mkvBlock(relMs: number, key: boolean, data: Uint8Array): Uint8Array {
  const head = [0x81, (relMs >> 8) & 0xff, relMs & 0xff, key ? 0x80 : 0x00]
  const size = vint(head.length + data.length)
  const out = new Uint8Array(1 + size.length + head.length + data.length)
  out.set([0xa3, ...size, ...head], 0)
  out.set(data, 1 + size.length + head.length)
  return out
}

// ---- The recorder ------------------------------------------------------------------------------------------

type Codec = 'avc' | 'vp9' | 'vp8'

const CODEC_STRINGS: [Codec, string][] = [
  ['avc', 'avc1.640028'],
  ['avc', 'avc1.4d0028'],
  ['vp9', 'vp09.00.40.08'],
  ['vp8', 'vp8']
]

/** The first codec this computer can encode at this size, and the settings for it. */
export async function pickEncoder(width: number, height: number, bitrate: number, fps: number): Promise<{ codec: Codec; config: VideoEncoderConfig }> {
  for (const [codec, name] of CODEC_STRINGS) {
    const config: VideoEncoderConfig = {
      codec: name,
      width,
      height,
      bitrate,
      framerate: fps,
      latencyMode: 'realtime',
      ...(codec === 'avc' ? { avc: { format: 'avc' as const } } : {})
    }
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return { codec, config }
    } catch {
      // Try the next one.
    }
  }
  throw new Error("This computer can't make video. Updating its graphics driver or the app may help.")
}

/** How many frames may wait for the encoder before new ones are skipped. */
const MAX_WAITING = 3
/** A keyframe (and a new cluster) at least this often, in ms. */
const KEY_EVERY_MS = 2000

export class CanvasRecorder {
  private encoder: VideoEncoder
  private writes: Promise<void> = Promise.resolve()
  private position = 0
  private header = false
  private clusterAt = -1
  private lastKeyAt = -Infinity
  added = 0
  dropped = 0
  /** Set when the encoder fails, which stops the recording. */
  error: string | null = null

  constructor(
    private canvas: HTMLCanvasElement,
    private codec: Codec,
    config: VideoEncoderConfig,
    private fps: number,
    private write: (data: Uint8Array<ArrayBuffer>, position: number) => Promise<void>
  ) {
    this.encoder = new VideoEncoder({
      output: (chunk, meta) => this.output(chunk, meta),
      error: (err) => (this.error ??= err.message || String(err))
    })
    this.encoder.configure(config)
  }

  private send(bytes: Uint8Array): void {
    const data = new Uint8Array(bytes) as Uint8Array<ArrayBuffer>
    const at = this.position
    this.position += data.length
    this.writes = this.writes.then(() => this.write(data, at)).catch((err: unknown) => {
      this.error ??= err instanceof Error ? err.message : String(err)
    })
  }

  private output(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata): void {
    if (!this.header) {
      const desc = meta?.decoderConfig?.description
      const priv = !desc ? undefined : ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength) : new Uint8Array(desc)
      this.send(mkvHeader(this.codec, this.canvas.width, this.canvas.height, this.fps, priv))
      this.header = true
    }
    const ms = Math.round(chunk.timestamp / 1000)
    const key = chunk.type === 'key'
    if (this.clusterAt < 0 || (key && ms - this.clusterAt >= KEY_EVERY_MS) || ms - this.clusterAt > 30_000) {
      this.clusterAt = ms
      this.send(mkvCluster(ms))
    }
    const data = new Uint8Array(chunk.byteLength)
    chunk.copyTo(data)
    this.send(mkvBlock(ms - this.clusterAt, key, data))
  }

  /** Adds what's on the canvas now, `ms` into the recording, unless the encoder is still busy. */
  add(ms: number): void {
    if (this.error || this.encoder.state !== 'configured') return
    if (this.encoder.encodeQueueSize >= MAX_WAITING) {
      this.dropped++
      return
    }
    const keyFrame = ms - this.lastKeyAt >= KEY_EVERY_MS
    if (keyFrame) this.lastKeyAt = ms
    const frame = new VideoFrame(this.canvas, { timestamp: Math.round(ms * 1000), duration: Math.round(1e6 / this.fps) })
    try {
      this.encoder.encode(frame, { keyFrame })
      this.added++
    } finally {
      frame.close()
    }
  }

  /** Waits for the last frames and closes the file. */
  async finish(): Promise<void> {
    if (this.encoder.state === 'configured') await this.encoder.flush().catch(() => undefined)
    if (this.encoder.state !== 'closed') this.encoder.close()
    await this.writes
  }

  cancel(): void {
    if (this.encoder.state !== 'closed') this.encoder.close()
  }
}
