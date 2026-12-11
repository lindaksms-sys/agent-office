import { describe, expect, it } from 'vitest'
import { AGENTS } from '../src/shared/agents'
import {
  AISLE_X,
  DESKS,
  DOORS,
  LOUNGE,
  LOUNGE_SPOTS,
  MEETING_ROOM,
  MEETING_SPOTS,
  PASSAGE_HALF_WIDTH,
  ROOM,
  allWalls,
  deskSpot,
  furnitureEdges,
  loungeSpot,
  meetingSpot,
  paceSpots,
  passesThrough,
  redirect,
  route,
  segmentsCross,
  startWalk,
  type Point,
  type Spot
} from '../src/renderer/src/scene/layout'
import { START_WAITING, paceSeconds, sitSeconds, waitingPlace, waitingStep } from '../src/renderer/src/scene/waiting'

/** Shortest distance from a point to a walked segment. */
function distanceToSegment(p: Point, a: Point, b: Point): number {
  const [px, pz] = p
  const [ax, az] = a
  const [bx, bz] = b
  const len2 = (bx - ax) ** 2 + (bz - az) ** 2
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (pz - az) * (bz - az)) / len2))
  return Math.hypot(px - (ax + t * (bx - ax)), pz - (az + t * (bz - az)))
}

const everyRoute = LOUNGE_SPOTS.flatMap((lounge, l) =>
  DESKS.map((_, d) => ({ name: `lounge ${l} to desk ${d}`, points: route(lounge, deskSpot(d)) }))
)

describe('floor plan', () => {
  it('has a desk and a break room seat for every agent', () => {
    expect(DESKS.length).toBeGreaterThanOrEqual(AGENTS.length)
    expect(LOUNGE_SPOTS.length).toBeGreaterThanOrEqual(AGENTS.length)
    for (const a of AGENTS) expect(a.desk).toBeLessThan(DESKS.length)
  })

  it('gives every agent a seat of their own, far enough from the next for both name tags to be read', () => {
    for (const seats of [LOUNGE_SPOTS.map((s) => s.seat), DESKS.map((_, d) => deskSpot(d).seat)]) {
      for (const [i, a] of seats.entries()) {
        for (const b of seats.slice(i + 1)) {
          expect(Math.hypot(a[0] - b[0], a[1] - b[1]), `${a} and ${b}`).toBeGreaterThan(1.5)
        }
      }
    }
  })

  it('starts and ends every route at the right seats', () => {
    const points = route(loungeSpot(0), deskSpot(0))
    expect(points[0]).toEqual(loungeSpot(0).seat)
    expect(points[points.length - 1]).toEqual(deskSpot(0).seat)
  })

  it('keeps every route inside the room', () => {
    for (const r of everyRoute) {
      for (const [x, z] of r.points) {
        expect(Math.abs(x), r.name).toBeLessThan(ROOM.width / 2)
        expect(Math.abs(z), r.name).toBeLessThan(ROOM.depth / 2)
      }
    }
  })

  it('never walks an agent through a glass wall or a cubicle partition', () => {
    const walls = allWalls()
    for (const r of everyRoute) {
      for (let i = 1; i < r.points.length; i++) {
        const step = { from: r.points[i - 1], to: r.points[i] }
        for (const wall of walls) {
          expect(segmentsCross(step, wall), `${r.name}, step ${i}`).toBe(false)
        }
      }
    }
  })

  it('takes every agent through the break room door and their own cubicle gate', () => {
    const breakRoom = DOORS.find((d) => d.id === 'break-room')!
    for (const [l, lounge] of LOUNGE_SPOTS.entries()) {
      for (const d of DESKS.keys()) {
        const points = route(lounge, deskSpot(d))
        const gate = DOORS.find((door) => door.desk === d)!
        const uses = (door: typeof gate) => points.slice(1).filter((p, i) => passesThrough(door, points[i], p)).length
        expect(uses(breakRoom), `lounge ${l} to desk ${d}, break room door`).toBe(1)
        expect(uses(gate), `lounge ${l} to desk ${d}, cubicle gate`).toBe(1)
      }
    }
  })

  it('has a door for every gap in a wall', () => {
    // Each cubicle front and each glass room leaves exactly one gap, and each gap has a door.
    expect(DOORS.filter((d) => d.kind === 'swing')).toHaveLength(DESKS.length)
    expect(DOORS.filter((d) => d.kind === 'slide')).toHaveLength(2)
    const walls = allWalls()
    for (const door of DOORS) {
      const half = door.width / 2
      const [x, z] = door.at
      const opening =
        door.along === 'x'
          ? { from: [x, z - 0.5] as Point, to: [x, z + 0.5] as Point }
          : { from: [x - 0.5, z] as Point, to: [x + 0.5, z] as Point }
      // Walking straight through the middle of the doorway hits no wall...
      for (const wall of walls) expect(segmentsCross(opening, wall), door.id).toBe(false)
      // ...but a step just past either edge of the door does.
      for (const side of [-1, 1]) {
        const off = side * (half + 0.1)
        const beside =
          door.along === 'x'
            ? { from: [x + off, z - 0.5] as Point, to: [x + off, z + 0.5] as Point }
            : { from: [x - 0.5, z + off] as Point, to: [x + 0.5, z + off] as Point }
        expect(walls.some((wall) => segmentsCross(beside, wall)), `${door.id} edge`).toBe(true)
      }
    }
  })

  it('keeps agents clear of the coffee table', () => {
    for (const r of everyRoute) {
      for (let i = 1; i < r.points.length; i++) {
        const gap = distanceToSegment(LOUNGE.table, r.points[i - 1], r.points[i])
        expect(gap, `${r.name}, step ${i}`).toBeGreaterThan(LOUNGE.tableRadius + 0.3)
      }
    }
  })

  it('detects crossing segments', () => {
    expect(segmentsCross({ from: [0, 0], to: [2, 2] }, { from: [0, 2], to: [2, 0] })).toBe(true)
    expect(segmentsCross({ from: [0, 0], to: [1, 0] }, { from: [0, 1], to: [1, 1] })).toBe(false)
  })
})

/** Everywhere each agent goes, as the 3D figures use them. */
function placesFor(index: number): Record<string, Spot> {
  const [near, far] = paceSpots(index)
  return {
    lounge: loungeSpot(index),
    desk: deskSpot(AGENTS[index].desk),
    meeting: meetingSpot(index),
    'pace near': near,
    'pace far': far
  }
}

const solid = [...allWalls(), ...furnitureEdges()]

function expectClear(points: Point[], name: string): void {
  for (let i = 1; i < points.length; i++) {
    const step = { from: points[i - 1], to: points[i] }
    for (const [x, z] of [step.from, step.to]) {
      expect(Math.abs(x), name).toBeLessThan(ROOM.width / 2)
      expect(Math.abs(z), name).toBeLessThan(ROOM.depth / 2)
    }
    for (const edge of solid) expect(segmentsCross(step, edge), `${name}, step ${i}`).toBe(false)
  }
}

function doorUses(id: string, points: Point[]): number {
  const door = DOORS.find((d) => d.id === id)!
  return points.slice(1).filter((p, i) => passesThrough(door, points[i], p)).length
}

describe('waiting for the OK', () => {
  it('has a meeting room chair for every agent, far enough apart for the name tags', () => {
    expect(MEETING_SPOTS.length).toBeGreaterThanOrEqual(AGENTS.length)
    for (const [i, a] of MEETING_SPOTS.entries()) {
      expect(a.seat[0]).toBeGreaterThan(MEETING_ROOM.left)
      expect(a.seat[1]).toBeGreaterThan(MEETING_ROOM.back)
      for (const b of MEETING_SPOTS.slice(i + 1)) {
        expect(Math.hypot(a.seat[0] - b.seat[0], a.seat[1] - b.seat[1])).toBeGreaterThan(1.5)
      }
    }
  })

  it('paces in the passage, on clear floor', () => {
    for (const i of AGENTS.keys()) {
      const [near, far] = paceSpots(i)
      for (const spot of [near, far]) expect(Math.abs(spot.seat[0] - AISLE_X)).toBeLessThanOrEqual(PASSAGE_HALF_WIDTH)
      expect(Math.abs(near.seat[1] - far.seat[1])).toBeGreaterThan(3)
      expectClear(route(near, far), `agent ${i} pacing`)
    }
  })

  it('never walks through a wall, the meeting table or the front desk, whichever way an agent goes', () => {
    for (const i of AGENTS.keys()) {
      const places = placesFor(i)
      for (const [from, a] of Object.entries(places)) {
        for (const [to, b] of Object.entries(places)) {
          if (from !== to) expectClear(route(a, b), `agent ${i}, ${from} to ${to}`)
        }
      }
    }
  })

  it('goes in and out of the meeting room through its door, and out of the cubicle through its gate', () => {
    for (const i of AGENTS.keys()) {
      const places = placesFor(i)
      const toMeeting = route(places.desk, places.meeting)
      expect(doorUses('meeting-room', toMeeting), `agent ${i}`).toBe(1)
      expect(doorUses(`cubicle-${AGENTS[i].desk}`, toMeeting), `agent ${i}`).toBe(1)
      expect(doorUses('break-room', toMeeting), `agent ${i}`).toBe(0)
      expect(doorUses('meeting-room', route(places.meeting, places['pace near'])), `agent ${i}`).toBe(1)
      expect(doorUses('meeting-room', route(places['pace far'], places.meeting)), `agent ${i}`).toBe(1)
      const toLounge = route(places.meeting, places.lounge)
      expect(doorUses('meeting-room', toLounge), `agent ${i}`).toBe(1)
      expect(doorUses('break-room', toLounge), `agent ${i}`).toBe(1)
    }
  })

  it('still keeps to the doors when an agent is sent somewhere else part-way through a walk', () => {
    for (const i of AGENTS.keys()) {
      const places = placesFor(i)
      for (const [from, a] of Object.entries(places)) {
        for (const [to, b] of Object.entries(places)) {
          if (from === to) continue
          const walk = startWalk(a, b)
          for (let next = 1; next < walk.points.length; next++) {
            const [p, q] = [walk.points[next - 1], walk.points[next]]
            const here: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
            for (const [elsewhere, c] of Object.entries(places)) {
              if (elsewhere === to) continue
              const changed = redirect({ ...walk, next }, here, c)
              expect(changed.points[0]).toEqual(here)
              expect(changed.points[changed.points.length - 1]).toEqual(c.seat)
              expectClear(changed.points, `agent ${i}, ${from} to ${to} then ${elsewhere}, leg ${next}`)
            }
          }
        }
      }
    }
    // Every walk, from every point along it, to every other place: a lot of checking. A slow build machine
    // needs longer than the usual five seconds for it.
  }, 60_000)

  it('turns straight round when an agent is sent back to where they set off from', () => {
    const places = placesFor(0)
    const walk = { ...startWalk(places.lounge, places.desk), next: 2 }
    const here: Point = [(walk.points[1][0] + walk.points[2][0]) / 2, (walk.points[1][1] + walk.points[2][1]) / 2]
    expect(redirect(walk, here, places.lounge).points).toEqual([here, walk.points[1], walk.points[0]])
  })

  it('sits in the meeting room, then paces the passage, then goes back in, until the user decides', () => {
    let w = START_WAITING
    expect(waitingPlace(w)).toBe('meeting')
    // Nothing happens while they're still on their way.
    expect(waitingStep(w, null, 100, 0)).toBe(w)
    // The sitting time starts when they reach the chair.
    w = waitingStep(w, 'meeting', 100, 0)
    expect(w.until).toBe(100 + sitSeconds(0))
    expect(waitingStep(w, 'meeting', 101, 0)).toBe(w)
    // Time's up: out to the passage.
    w = waitingStep(w, 'meeting', w.until, 0)
    expect(waitingPlace(w)).toBe('pace-0')
    const backIn = w.until
    expect(backIn - 100 - sitSeconds(0)).toBe(paceSeconds(0))
    // Up and down between the two ends.
    w = waitingStep(w, 'pace-0', backIn - 10, 0)
    expect(waitingPlace(w)).toBe('pace-1')
    expect(waitingStep(w, 'pace-0', backIn - 9, 0)).toBe(w)
    w = waitingStep(w, 'pace-1', backIn - 5, 0)
    expect(waitingPlace(w)).toBe('pace-0')
    // Paced for long enough: back to the chair, and round again.
    w = waitingStep(w, 'pace-0', backIn, 0)
    expect(w).toEqual(START_WAITING)
  })

  it("doesn't have everyone get up at the same moment", () => {
    expect(new Set([0, 1, 2, 3].map(sitSeconds)).size).toBe(4)
  })
})

