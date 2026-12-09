import { describe, expect, it } from 'vitest'
import { AGENTS } from '../src/shared/agents'
import {
  DESKS,
  LOUNGE,
  LOUNGE_SPOTS,
  ROOM,
  allWalls,
  deskSpot,
  loungeSpot,
  route,
  segmentsCross,
  type Point
} from '../src/renderer/src/scene/layout'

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
