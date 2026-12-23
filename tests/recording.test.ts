import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { describe, expect, it } from 'vitest'
import { AGENTS } from '../src/shared/agents'
import {
  addCaptions,
  captionsAt,
  captionsBetween,
  clock,
  coverCrop,
  fullLengthArgs,
  layoutFor,
  MUSIC,
  openingCaptions,
  progressSeconds,
  SHAPES,
  spedCaptions,
  spedFrameTimes,
  overlayList,
  overlayRuns,
  spedUpArgs,
  spedUpMakesSense,
  videoName,
  type Caption
} from '../src/shared/recording'
import type { AgentRuntimeState, AppSnapshot, Approval, Lead, Task } from '../src/shared/types'

function agent(id: string, patch: Partial<AgentRuntimeState> = {}): AgentRuntimeState {
  return { id, activity: 'idle', taskId: null, status: 'Resting', liveOutput: '', log: [], ...patch } as AgentRuntimeState
}

function task(id: string, title: string, status: Task['status'] = 'in-progress'): Task {
  return { id, title, brief: '', assignee: null, workedBy: null, tags: [], status, output: '', followUps: [], createdAt: 0, updatedAt: 0 }
}

function snap(patch: Partial<AppSnapshot>): AppSnapshot {
  return {
    agents: AGENTS.map((a) => agent(a.id)),
    tasks: [],
    routines: [],
    approvals: [],
    leads: [],
    notes: [],
    projects: [],
    folders: [],
    connections: [],
    sender: null,
    settings: {} as AppSnapshot['settings'],
    ...patch
  }
}

function withAgent(s: AppSnapshot, id: string, patch: Partial<AgentRuntimeState>): AppSnapshot {
  return { ...s, agents: s.agents.map((a) => (a.id === id ? { ...a, ...patch } : a)) }
}

const STAGE = { x: 0, y: 44, w: 1000, h: 856 }
const PANEL = { x: 1000, y: 44, w: 440, h: 856 }

describe('video layouts', () => {
  it('fills the whole frame for every shape', () => {
    for (const shape of ['tall', 'square', 'wide'] as const) {
      const l = layoutFor(shape, STAGE, PANEL)
      expect([l.width, l.height]).toEqual([SHAPES[shape].width, SHAPES[shape].height])
      for (const p of l.pieces) {
        expect(p.to.x).toBeGreaterThanOrEqual(0)
        expect(p.to.y).toBeGreaterThanOrEqual(0)
        expect(p.to.x + p.to.w).toBeLessThanOrEqual(l.width + 0.01)
        expect(p.to.y + p.to.h).toBeLessThanOrEqual(l.height + 0.01)
        // Never stretched: the piece taken has the same shape as where it goes.
        expect(p.from.w / p.from.h).toBeCloseTo(p.to.w / p.to.h, 3)
      }
    }
  })

  it('puts the office on top and the panel underneath in the tall video, without the recording bar', () => {
    const l = layoutFor('tall', STAGE, PANEL)
    expect(l.pieces).toHaveLength(2)
    const [office, panel] = l.pieces
    expect(office.to.y + office.to.h).toBe(panel.to.y)
    expect(panel.to.y + panel.to.h).toBe(1920)
    expect(office.from.x).toBeGreaterThanOrEqual(STAGE.x)
    expect(office.from.y).toBeGreaterThanOrEqual(STAGE.y)
    expect(office.from.x + office.from.w).toBeLessThanOrEqual(STAGE.x + STAGE.w)
    // The panel is cut from its top, where the tabs are.
    expect(panel.from.y).toBe(PANEL.y)
    expect(panel.from.x).toBe(PANEL.x)
    // Labels sit over the office, clear of where TikTok puts its own text at the bottom.
    expect(l.captions.bottom).toBeLessThan(1920 - 500)
  })

  it('leaves the buttons off the top of the office and starts the panel at its tabs in the tall video', () => {
    const [office, panel] = layoutFor('tall', STAGE, PANEL, { office: 200, panel: 90 }).pieces
    expect(office.from.y).toBeGreaterThan(200)
    expect(office.from.y + office.from.h).toBeLessThanOrEqual(STAGE.y + STAGE.h)
    expect(panel.from.y).toBe(90)
    // Odd values are kept inside the window.
    expect(layoutFor('tall', STAGE, PANEL, { office: -50, panel: 5000 }).pieces[1].from.y).toBe(PANEL.y + PANEL.h / 2)
  })

  it('shows the whole window, bar left out, in square and wide videos', () => {
    for (const shape of ['square', 'wide'] as const) {
      const l = layoutFor(shape, STAGE, PANEL)
      expect(l.pieces).toHaveLength(1)
      expect(l.pieces[0].from).toEqual({ x: 0, y: 44, w: 1440, h: 856 })
    }
  })

  it('crops from the middle, or from the top when asked', () => {
    expect(coverCrop({ x: 0, y: 0, w: 200, h: 100 }, { w: 100, h: 100 })).toEqual({ x: 50, y: 0, w: 100, h: 100 })
    expect(coverCrop({ x: 0, y: 0, w: 100, h: 300 }, { w: 100, h: 100 })).toEqual({ x: 0, y: 100, w: 100, h: 100 })
    expect(coverCrop({ x: 0, y: 0, w: 100, h: 300 }, { w: 100, h: 100 }, 'top')).toEqual({ x: 0, y: 0, w: 100, h: 100 })
  })
})

describe('labels from what the team is really doing', () => {
  const t1 = task('t1', 'Find 10 fintech leads in London')
  const before = snap({ tasks: [t1] })

  it('says when an agent picks up a task', () => {
    const after = withAgent(before, 'research', { taskId: 't1', status: 'Reading the brief' })
    const c = captionsBetween(before, after, AGENTS, 5000)
    expect(c).toEqual([{ at: 5000, colour: '#4f8cff', text: 'Rae picked up a new task', sub: 'Find 10 fintech leads in London' }])
  })

  it('turns status changes into "Rae is searching the web"', () => {
    const working = withAgent(before, 'research', { taskId: 't1', status: 'Reading the brief' })
    const searching = withAgent(working, 'research', { status: 'Searching the web' })
    expect(captionsBetween(working, searching, AGENTS, 1)[0]).toMatchObject({ text: 'Rae is searching the web', sub: 'Find 10 fintech leads in London' })
  })

  it("skips statuses that don't read well after \"is\"", () => {
    const working = withAgent(before, 'research', { taskId: 't1', status: 'Reading the brief' })
    const other = withAgent(working, 'research', { status: "Picked the work back up from Anthropic's cloud" })
    expect(captionsBetween(working, other, AGENTS, 1)).toEqual([])
  })

  it('says when a task is finished', () => {
    const working = withAgent(before, 'research', { taskId: 't1', status: 'Writing' })
    const done = { ...withAgent(working, 'research', { taskId: null, status: 'Resting' }), tasks: [{ ...t1, status: 'done' as const }] }
    expect(captionsBetween(working, done, AGENTS, 1)[0].text).toBe('Rae finished a task')
  })

  it('mentions approvals waiting and approved, and new leads', () => {
    const ap: Approval = { id: 'a1', taskId: 't1', agentId: 'social', channel: 'LinkedIn post', destination: '', content: '', reason: '', status: 'pending', createdAt: 0 }
    const waiting = { ...before, approvals: [ap] }
    expect(captionsBetween(before, waiting, AGENTS, 1)[0].text).toBe('Sol has a LinkedIn post ready for your OK')
    const approved = { ...before, approvals: [{ ...ap, status: 'approved' as const, delivery: { state: 'sent' as const, detail: '', at: 0 } }] }
    expect(captionsBetween(waiting, approved, AGENTS, 1)[0]).toMatchObject({ text: "Approved: Sol's LinkedIn post", sub: 'Sent' })
    const email = { ...ap, id: 'a2', agentId: 'outreach', channel: 'Email' }
    expect(captionsBetween(before, { ...before, approvals: [email] }, AGENTS, 1)[0].text).toBe('Ola has an email ready for your OK')
    const lead = { id: 'l1', foundBy: 'leadgen' } as Lead
    expect(captionsBetween(before, { ...before, leads: [lead, { ...lead, id: 'l2' }] }, AGENTS, 1)[0].text).toBe('Leo found 2 new leads')
  })

  it('makes no labels on the first look, and none when nothing changed', () => {
    expect(captionsBetween(null, before, AGENTS, 1)).toEqual([])
    expect(captionsBetween(before, before, AGENTS, 1)).toEqual([])
  })

  it('opens with what each busy agent is doing, a moment apart', () => {
    let s = withAgent(before, 'research', { taskId: 't1', status: 'Searching the web' })
    s = withAgent(s, 'social', { taskId: 't1', status: 'Starting "x"' })
    const c = openingCaptions(s, AGENTS, 500)
    expect(c.map((x) => [x.at, x.text])).toEqual([
      [500, 'Rae is searching the web'],
      [2300, 'Sol is on a task']
    ])
  })

  it("doesn't repeat the same label within half a minute", () => {
    const a: Caption = { at: 0, text: 'Rae is writing', colour: '#fff' }
    let list = addCaptions([], [a])
    list = addCaptions(list, [{ ...a, at: 10_000 }])
    expect(list).toHaveLength(1)
    list = addCaptions(list, [{ ...a, at: 31_000 }])
    expect(list).toHaveLength(2)
  })

  it('shows at most two labels, fading in and out', () => {
    const list: Caption[] = [0, 500, 1000].map((at) => ({ at, text: String(at), colour: '#fff' }))
    const on = captionsAt(list, 1100, 4000)
    expect(on.map((x) => x.caption.text)).toEqual(['500', '1000'])
    expect(captionsAt(list, 1000, 4000)[1].alpha).toBe(0)
    expect(captionsAt(list, 2000, 4000)[0].alpha).toBe(1)
    expect(captionsAt(list, 10_000, 4000)).toEqual([])
  })
})

describe('the sped-up version', () => {
  it('spreads the frames over the whole recording', () => {
    const t = spedFrameTimes(600_000, 30)
    expect(t).toHaveLength(900)
    expect(t[0]).toBe(0)
    expect(t[1]).toBeCloseTo(666.67, 1)
    expect(t[899]).toBeLessThan(600_000)
  })

  it('draws each look of the labels once, for as long as it lasts', () => {
    const looks = ['a', 'a', 'a', 'b', 'b', 'a']
    const runs = overlayRuns(6, 2, (k) => looks[k], (x) => x)
    expect(runs.map((r) => [r.state, r.seconds])).toEqual([
      ['a', 1.5],
      ['b', 1],
      ['a', 0.5]
    ])
  })

  it('lists the overlay pictures for ffmpeg, the last one twice', () => {
    expect(overlayList(['o1.png', "it's.png"], [1, 0.5])).toBe(
      "ffconcat version 1.0\nfile 'o1.png'\nduration 1.0000\nfile 'it'\\''s.png'\nduration 0.5000\nfile 'it'\\''s.png'\n"
    )
  })

  it('times labels by the shorter video and keeps them apart', () => {
    // A frame every 2 s of real time; 30 frames is one second of video.
    const times = Array.from({ length: 300 }, (_, i) => i * 2000)
    const list: Caption[] = [
      { at: 60_000, text: 'a', colour: '#fff' },
      { at: 61_000, text: 'b', colour: '#fff' },
      { at: 10_000_000, text: 'too late', colour: '#fff' }
    ]
    const sped = spedCaptions(list, times)
    expect(sped.map((c) => c.text)).toEqual(['a', 'b'])
    expect(sped[0].at).toBe(1000)
    // Without the gap they'd land on the same frame.
    expect(sped[1].at - sped[0].at).toBeGreaterThanOrEqual(1000)
  })

  it('is only offered when the recording is clearly longer than the result', () => {
    expect(spedUpMakesSense(40_000, 30)).toBe(false)
    expect(spedUpMakesSense(50_000, 30)).toBe(true)
  })
})

describe('making the files', () => {
  it('names files by when they were recorded', () => {
    const at = new Date(2026, 11, 14, 9, 5).getTime()
    expect(videoName(at, 'tall', false)).toBe('Agent Office 2026-12-14 09.05 tall.mp4')
    expect(videoName(at, 'wide', true)).toBe('Agent Office 2026-12-14 09.05 wide sped-up.mp4')
  })

  it('reads progress from ffmpeg and formats times', () => {
    expect(progressSeconds('frame=10\nout_time_us=2500000\nout_time_ms=3000000\n')).toBe(3)
    expect(progressSeconds('nothing')).toBeNull()
    expect(clock(65_000)).toBe('1:05')
    expect(clock(3_725_000)).toBe('1:02:05')
  })

  it('leaves the sound out when there is no music', () => {
    expect(fullLengthArgs('in.webm', null, 10, 'out.mp4')).toContain('-an')
    expect(spedUpArgs('c.webm', 300, 900, 'list.txt', null, 'out.mp4')).toContain('-an')
    const withMusic = spedUpArgs('c.webm', 300, 900, 'list.txt', 'm.m4a', 'out.mp4')
    expect(withMusic).toContain('-stream_loop')
    expect(withMusic[withMusic.indexOf('-map', withMusic.indexOf('[out]')) + 1]).toBe('2:a:0')
  })

  it('has every music track it lists', () => {
    for (const m of MUSIC) expect(existsSync(join(__dirname, '..', 'resources', 'music', `${m.id}.m4a`))).toBe(true)
  })

  // These run the real ffmpeg that ships with the app.
  const bin = ffmpeg as unknown as string | null
  const canRun = !!bin && existsSync(bin) && spawnSync(bin, ['-version']).status === 0

  it.skipIf(!canRun)('makes an MP4 with H.264 and AAC music that social apps take', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rec-test-'))
    const footage = join(dir, 'footage.webm')
    execFileSync(bin!, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=540x960:rate=30', '-t', '4', '-c:v', 'libvpx', footage])
    const out = join(dir, 'out.mp4')
    const music = join(__dirname, '..', 'resources', 'music', 'momentum.m4a')
    execFileSync(bin!, fullLengthArgs(footage, music, 3, out))
    expect(statSync(out).size).toBeGreaterThan(1000)
    const info = spawnSync(bin!, ['-hide_banner', '-i', out], { encoding: 'utf8' }).stderr
    expect(info).toMatch(/Video: h264 .*yuv420p/)
    expect(info).toMatch(/Audio: aac/)
    expect(info).toMatch(/Duration: 00:00:0[23]\./)
  }, 120_000)

  it.skipIf(!canRun)('makes the sped-up MP4 from the clean footage with the label pictures on top', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rec-test-'))
    const clean = join(dir, 'clean.webm')
    execFileSync(bin!, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=540x960:rate=15', '-t', '20', '-c:v', 'libvpx', clean])
    // Two see-through pictures standing in for the labels.
    for (const [name, colour] of [['o0.png', 'red@0.5'], ['o1.png', 'blue@0.5']]) {
      execFileSync(bin!, ['-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${colour}:s=540x960,format=rgba`, '-frames:v', '1', join(dir, name)])
    }
    const list = join(dir, 'list.txt')
    writeFileSync(list, overlayList(['o0.png', 'o1.png'], [1, 1]))
    const out = join(dir, 'sped.mp4')
    execFileSync(bin!, spedUpArgs(clean, 20, 60, list, join(__dirname, '..', 'resources', 'music', 'lofi-desk.m4a'), out))
    const info = spawnSync(bin!, ['-hide_banner', '-i', out], { encoding: 'utf8' }).stderr
    expect(info).toMatch(/Video: h264/)
    expect(info).toMatch(/30 fps/)
    expect(info).toMatch(/Audio: aac/)
    expect(info).toMatch(/Duration: 00:00:02\.0/)
    // The first second has the red picture on top, the second the blue one.
    const px = (t: number) => execFileSync(bin!, ['-loglevel', 'error', '-ss', String(t), '-i', out, '-frames:v', '1', '-vf', 'crop=2:2:4:4,format=rgb24', '-f', 'rawvideo', '-'])
    const [r1, , b1] = px(0.5)
    const [r2, , b2] = px(1.5)
    expect(r1).toBeGreaterThan(b1)
    expect(b2).toBeGreaterThan(r2)
  }, 120_000)
})
