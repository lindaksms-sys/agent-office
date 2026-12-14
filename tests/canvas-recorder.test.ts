import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { describe, expect, it } from 'vitest'
import { mkvBlock, mkvCluster, mkvHeader } from '../src/renderer/src/canvas-recorder'

const bin = ffmpeg as unknown as string | null
const canRun = !!bin && existsSync(bin) && spawnSync(bin, ['-version']).status === 0

describe('the Matroska writer for recordings', () => {
  it('writes blocks with their time and keyframe flag', () => {
    const b = mkvBlock(300, true, Uint8Array.from([9, 9]))
    expect([...b]).toEqual([0xa3, 0x86, 0x81, 0x01, 0x2c, 0x80, 9, 9])
    expect(mkvBlock(5, false, new Uint8Array(0))[5]).toBe(0)
  })

  it('starts clusters with their time', () => {
    expect([...mkvCluster(2000)].slice(0, 4)).toEqual([0x1f, 0x43, 0xb6, 0x75])
    expect([...mkvCluster(2000)].slice(-4)).toEqual([0xe7, 0x82, 0x07, 0xd0])
  })

  // Real VP8 frames from ffmpeg, wrapped by our writer, must read back as a proper video.
  it.skipIf(!canRun)('makes a file ffmpeg reads back with the right frames and timing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mkv-test-'))
    const ivf = join(dir, 'in.ivf')
    execFileSync(bin!, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10', '-t', '3', '-c:v', 'libvpx', '-g', '20', ivf])
    // IVF: 32-byte file header, then per frame a 12-byte header (4 bytes size, 8 bytes timestamp) and the frame.
    const buf = readFileSync(ivf)
    const parts: Uint8Array[] = [mkvHeader('vp8', 320, 240, 10)]
    let at = 32
    let clusterAt = -1
    let n = 0
    while (at + 12 <= buf.length) {
      const size = buf.readUInt32LE(at)
      const frame = buf.subarray(at + 12, at + 12 + size)
      const ms = n * 100
      const key = (frame[0] & 1) === 0
      if (clusterAt < 0 || (key && ms - clusterAt >= 2000)) {
        clusterAt = ms
        parts.push(mkvCluster(ms))
      }
      parts.push(mkvBlock(ms - clusterAt, key, frame))
      at += 12 + size
      n++
    }
    const mkv = join(dir, 'out.mkv')
    writeFileSync(mkv, Buffer.concat(parts))
    const probe = spawnSync(bin!, ['-hide_banner', '-i', mkv, '-f', 'null', '-'], { encoding: 'utf8' })
    expect(probe.status).toBe(0)
    expect(probe.stderr).toMatch(/Video: vp8.*320x240/)
    expect(probe.stderr).toMatch(/frame=\s*30\b/)
    expect(probe.stderr).not.toMatch(/error|invalid/i)
  }, 60_000)
})
