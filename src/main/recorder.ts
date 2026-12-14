import { app, dialog, ipcMain, session, shell, type BrowserWindow } from 'electron'
import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, write, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import {
  fullLengthArgs,
  isMusicId,
  isRecordShape,
  OWN_MUSIC_ENDINGS,
  overlayList,
  progressSeconds,
  spedUpArgs,
  videoName,
  type MusicChoice,
  type RecordShape
} from '@shared/recording'

/**
 * Keeps a recording of the office on disk while it's made and turns it into MP4 files with ffmpeg.
 * The window films itself: Electron hands the page its own picture when it asks to share a screen, so no
 * screen recording permission is needed on Windows or Mac and nothing else on the screen is ever filmed.
 */

interface Session {
  id: string
  dir: string
  shape: RecordShape
  startedAt: number
  /** The full-length video, labels and all, and its open file. */
  footage: string
  fd: number
  /** The same picture without labels, fewer frames a second, for the sped-up version. */
  clean: string
  cleanFd: number
  stopped: boolean
  seconds: number
  ownMusic?: string
  /** Pictures to put over the sped-up video (name, clock, labels), in order, and how long each shows. */
  overlays: { file: string; seconds: number }[]
}

const sessions = new Map<string, Session>()

/** Where ffmpeg is. In the installed app it's outside the app's archive, since programs can't run from inside one. */
export function ffmpegPath(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const p = require('ffmpeg-static') as string | null
    return p ? p.replace(`app.asar${process.platform === 'win32' ? '\\' : '/'}`, `app.asar.unpacked${process.platform === 'win32' ? '\\' : '/'}`) : null
  } catch {
    return null
  }
}

/** The folder with the music that comes with the app. */
export function musicDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'music') : join(app.getAppPath(), 'resources', 'music')
}

/** True when ffmpeg runs and the music is there. The installers' start-up check calls this. */
export function recorderReady(): { recorder: boolean; recorderWhy?: string } {
  const bin = ffmpegPath()
  if (!bin || !existsSync(bin)) return { recorder: false, recorderWhy: `ffmpeg wasn't found (${bin ?? 'no path'}).` }
  const run = spawnSync(bin, ['-hide_banner', '-version'], { encoding: 'utf8', timeout: 20_000 })
  if (run.status !== 0 || !/ffmpeg version/.test(run.stdout)) return { recorder: false, recorderWhy: `ffmpeg didn't run: ${run.error?.message ?? run.stderr}` }
  const tracks = existsSync(musicDir()) ? readdirSync(musicDir()).filter((f) => f.endsWith('.m4a')) : []
  if (tracks.length < 4) return { recorder: false, recorderWhy: `Only ${tracks.length} music tracks were found in ${musicDir()}.` }
  return { recorder: true }
}

function videosFolder(): string {
  let base: string
  try {
    base = app.getPath('videos')
  } catch {
    base = app.getPath('documents')
  }
  const dir = join(base, 'Agent Office')
  mkdirSync(dir, { recursive: true })
  return dir
}

function musicFile(choice: MusicChoice, s: Session): string | null {
  if (choice.kind === 'none') return null
  if (choice.kind === 'own') return s.ownMusic && existsSync(s.ownMusic) ? s.ownMusic : null
  if (!isMusicId(choice.file)) return null
  const f = join(musicDir(), `${choice.file}.m4a`)
  return existsSync(f) ? f : null
}

/** Leftovers from recordings the app closed in the middle of. */
function clearOld(): void {
  try {
    for (const name of readdirSync(tmpdir())) {
      if (name.startsWith('agent-office-rec-')) rmSync(join(tmpdir(), name), { recursive: true, force: true })
    }
  } catch {
    // Nothing to tidy.
  }
}

function closeFiles(s: Session): void {
  // Each file is closed once: a number that's been closed can be handed to another file straight away.
  for (const key of ['fd', 'cleanFd'] as const) {
    if (s[key] < 0) continue
    try {
      closeSync(s[key])
    } catch {
      // Already closed.
    }
    s[key] = -1
  }
}

function ending(s: Session): void {
  closeFiles(s)
  rmSync(s.dir, { recursive: true, force: true })
  sessions.delete(s.id)
}

function runFfmpeg(args: string[], seconds: number, onProgress: (share: number) => void): Promise<void> {
  const bin = ffmpegPath()
  if (!bin) return Promise.reject(new Error("The video maker (ffmpeg) is missing from this copy of the app. Reinstalling it should put it back."))
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true })
    let error = ''
    proc.stdout.on('data', (d: Buffer) => {
      const s = progressSeconds(d.toString())
      if (s !== null && seconds > 0) onProgress(Math.min(1, s / seconds))
    })
    proc.stderr.on('data', (d: Buffer) => (error = (error + d.toString()).slice(-2000)))
    proc.on('error', (err) => reject(err))
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Making the video didn't work: ${error.trim() || `ffmpeg stopped (${code})`}`))))
  })
}

export function setUpRecorder(getWin: () => BrowserWindow | null): void {
  clearOld()
  app.on('will-quit', () => {
    for (const s of sessions.values()) ending(s)
  })

  // When the page asks to share a screen, give it its own window and nothing else.
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const win = getWin()
    const main = win?.webContents.mainFrame
    const own = !!request.frame && !!main && request.frame.processId === main.processId && request.frame.routingId === main.routingId
    if (!win || !own || !request.frame) return callback({})
    callback({ video: request.frame })
  })

  ipcMain.handle('office:record-start', (_e, shape: unknown) => {
    if (!isRecordShape(shape)) throw new Error('Unknown video shape.')
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const dir = join(tmpdir(), `agent-office-rec-${id}`)
    mkdirSync(dir, { recursive: true })
    const footage = join(dir, 'footage.mkv')
    const clean = join(dir, 'clean.mkv')
    const s: Session = {
      id,
      dir,
      shape,
      startedAt: Date.now(),
      footage,
      fd: openSync(footage, 'w'),
      clean,
      cleanFd: openSync(clean, 'w'),
      stopped: false,
      seconds: 0,
      overlays: []
    }
    sessions.set(id, s)
    // Keep filming while the window is behind another one.
    getWin()?.webContents.setBackgroundThrottling(false)
    return { id, startedAt: s.startedAt }
  })

  // The page sends each piece of the recording with where it goes in its file.
  ipcMain.handle('office:record-chunk', (_e, id: string, which: 'full' | 'clean', data: ArrayBuffer, position: number) => {
    const s = sessions.get(id)
    if (!s || s.stopped) return
    const fd = which === 'clean' ? s.cleanFd : s.fd
    if (fd < 0) return
    const buf = Buffer.from(data)
    return new Promise<void>((resolve, reject) => write(fd, buf, 0, buf.length, Math.max(0, Number(position) || 0), (err) => (err ? reject(err) : resolve())))
  })

  ipcMain.handle('office:record-stop', async (_e, id: string, seconds: number) => {
    const s = sessions.get(id)
    getWin()?.webContents.setBackgroundThrottling(true)
    if (!s) return { ok: false }
    s.stopped = true
    s.seconds = Math.max(0, Number(seconds) || 0)
    closeFiles(s)
    const size = (f: string) => (existsSync(f) ? statSync(f).size : 0)
    return { ok: size(s.footage) > 0, clean: size(s.clean) > 0 }
  })

  ipcMain.handle('office:record-discard', (_e, id: string) => {
    const s = sessions.get(id)
    getWin()?.webContents.setBackgroundThrottling(true)
    if (s) ending(s)
  })

  ipcMain.handle('office:record-pick-music', async (_e, id: string) => {
    const s = sessions.get(id)
    const win = getWin()
    if (!s || !win) return null
    const pick = await dialog.showOpenDialog(win, {
      title: 'Pick your music',
      properties: ['openFile'],
      filters: [{ name: 'Music', extensions: OWN_MUSIC_ENDINGS }]
    })
    const file = pick.filePaths[0]
    if (pick.canceled || !file || !OWN_MUSIC_ENDINGS.includes(extname(file).slice(1).toLowerCase())) return null
    s.ownMusic = file
    return basename(file)
  })

  // The music as a data address, so it can be played in the app before choosing it.
  ipcMain.handle('office:music-preview', (_e, music: unknown) => {
    if (!isMusicId(music)) return null
    const f = join(musicDir(), `${music}.m4a`)
    return existsSync(f) ? `data:audio/mp4;base64,${readFileSync(f).toString('base64')}` : null
  })

  ipcMain.handle('office:make-full-video', async (e, id: string, choice: MusicChoice) => {
    const s = sessions.get(id)
    if (!s || !s.stopped) throw new Error('That recording has gone. Record again.')
    const out = join(videosFolder(), videoName(s.startedAt, s.shape, false))
    await runFfmpeg(fullLengthArgs(s.footage, musicFile(choice, s), s.seconds, out), s.seconds, (share) =>
      e.sender.send('office:video-progress', id, 'full', share)
    )
    return out
  })

  // The sped-up video. The page draws each look of the name, clock and labels once, as a see-through
  // picture; ffmpeg then takes evenly spread frames from the clean footage and puts the pictures on top.
  ipcMain.handle('office:sped-overlays-clear', (_e, id: string) => {
    const s = sessions.get(id)
    if (!s) return
    rmSync(join(s.dir, 'overlays'), { recursive: true, force: true })
    mkdirSync(join(s.dir, 'overlays'), { recursive: true })
    s.overlays = []
  })

  ipcMain.handle('office:sped-overlay', (_e, id: string, png: ArrayBuffer, seconds: number) => {
    const s = sessions.get(id)
    if (!s) throw new Error('That recording has gone. Record again.')
    const file = `o${String(s.overlays.length).padStart(5, '0')}.png`
    writeFileSync(join(s.dir, 'overlays', file), Buffer.from(png))
    s.overlays.push({ file, seconds: Math.max(0.001, Number(seconds) || 0) })
  })

  ipcMain.handle('office:make-sped-video', async (e, id: string, choice: MusicChoice, count: number) => {
    const s = sessions.get(id)
    if (!s || !s.stopped) throw new Error('That recording has gone. Record again.')
    if (!s.overlays.length) throw new Error("The labels for the sped-up video weren't made. Try again.")
    const list = join(s.dir, 'overlays', 'list.txt')
    writeFileSync(list, overlayList(s.overlays.map((o) => o.file), s.overlays.map((o) => o.seconds)), 'utf8')
    const out = join(videosFolder(), videoName(s.startedAt, s.shape, true))
    const n = Math.max(1, Math.round(count))
    await runFfmpeg(spedUpArgs(s.clean, s.seconds, n, list, musicFile(choice, s), out), n / 30, (share) =>
      e.sender.send('office:video-progress', id, 'sped', share)
    )
    return out
  })

  ipcMain.handle('office:show-video', (_e, file: string) => {
    // Only files the app made, in its own videos folder.
    if (typeof file === 'string' && file.startsWith(videosFolder()) && existsSync(file)) shell.showItemInFolder(file)
  })
}
