/**
 * The floor plan. Everything that has a position lives here so the 3D scene, the agents'
 * walking routes and the tests all agree on where walls, doors and seats are.
 *
 * Coordinates: x runs left to right, z runs from the window wall (negative) to the front (positive).
 */

export type Point = [x: number, z: number]

/** A straight wall on the floor, from one point to another. */
export interface Segment {
  from: Point
  to: Point
}

/** Somewhere an agent can sit. */
export interface Spot {
  seat: Point
  /** Which way the agent faces when seated (rotation around y). */
  facing: number
  /** Waypoints from the main aisle to just beside the seat. The first one is on the aisle. */
  approach: Point[]
}

export const ROOM = { width: 30, depth: 18, wallHeight: 3.2 }
const HALF_W = ROOM.width / 2
const HALF_D = ROOM.depth / 2

/** The main walkway between the cubicles and the glass rooms. */
export const AISLE_X = 0.5

// ---------------------------------------------------------------------------
// Work area: two rows of glass-topped cubicles
// ---------------------------------------------------------------------------

export const CUBICLE = { width: 4, back: 0.8, front: 1.5, height: 1.35 }

/** Desk centres. Agents sit on the +z side and face the window wall. First four are in use. */
export const DESKS: Point[] = [
  [-11.5, -3.5],
  [-7.5, -3.5],
  [-11.5, 2.5],
  [-7.5, 2.5],
  // Spare cubicles ready for future agents.
  [-3.5, -3.5],
  [-3.5, 2.5]
]

/** How far behind the desk the walkway for that row runs. */
const ROW_LANE = 2.1
/** Agents step into the cubicle beside the chair, not through its back. */
const SIDE_STEP = 0.95

export function deskSpot(desk: number): Spot {
  const [x, z] = DESKS[desk % DESKS.length]
  const seat: Point = [x, z + 0.85]
  return {
    seat,
    facing: Math.PI,
    approach: [
      [AISLE_X, z + ROW_LANE],
      [x + SIDE_STEP, z + ROW_LANE],
      [x + SIDE_STEP, seat[1]]
    ]
  }
}

/** Partition walls for one cubicle: a back panel and two sides, open towards the row's walkway. */
export function cubicleWalls(desk: number): Segment[] {
  const [x, z] = DESKS[desk]
  const l = x - CUBICLE.width / 2
  const r = x + CUBICLE.width / 2
  const back = z - CUBICLE.back
  const front = z + CUBICLE.front
  return [
    { from: [l, back], to: [r, back] },
    { from: [l, back], to: [l, front] },
    { from: [r, back], to: [r, front] }
  ]
}

// ---------------------------------------------------------------------------
// Glass rooms on the right: break room at the back, meeting room at the front
// ---------------------------------------------------------------------------

export const BREAK_ROOM = { left: 2.2, right: HALF_W, back: -HALF_D, front: 1.5, doorZ: -2, doorWidth: 2 }
export const MEETING_ROOM = { left: 5.5, right: HALF_W, back: 3.2, front: HALF_D, doorZ: 6, doorWidth: 1.8 }

/** Full-height glass walls. Gaps between segments are doorways. */
export const GLASS_WALLS: Segment[] = [
  // Break room, wall facing the aisle (with a doorway)
  { from: [BREAK_ROOM.left, BREAK_ROOM.back], to: [BREAK_ROOM.left, BREAK_ROOM.doorZ - BREAK_ROOM.doorWidth / 2] },
  { from: [BREAK_ROOM.left, BREAK_ROOM.doorZ + BREAK_ROOM.doorWidth / 2], to: [BREAK_ROOM.left, BREAK_ROOM.front] },
  // Break room, front wall
  { from: [BREAK_ROOM.left, BREAK_ROOM.front], to: [BREAK_ROOM.right, BREAK_ROOM.front] },
  // Meeting room, back wall
  { from: [MEETING_ROOM.left, MEETING_ROOM.back], to: [MEETING_ROOM.right, MEETING_ROOM.back] },
  // Meeting room, wall facing reception (with a doorway)
  { from: [MEETING_ROOM.left, MEETING_ROOM.back], to: [MEETING_ROOM.left, MEETING_ROOM.doorZ - MEETING_ROOM.doorWidth / 2] },
  { from: [MEETING_ROOM.left, MEETING_ROOM.doorZ + MEETING_ROOM.doorWidth / 2], to: [MEETING_ROOM.left, MEETING_ROOM.front] }
]

// ---------------------------------------------------------------------------
// Break room furniture and seats
// ---------------------------------------------------------------------------

export const LOUNGE = {
  table: [8.5, -5.2] as Point,
  tableRadius: 0.9,
  sofa: [8.5, -7.6] as Point,
  armchairLeft: [5.6, -5.2] as Point,
  armchairRight: [11.4, -5.2] as Point,
  beanBags: [
    [6.5, 0.2],
    [9.2, 0.3]
  ] as Point[],
  /** The clear walkway that runs from the door across the room. */
  laneZ: BREAK_ROOM.doorZ
}

const DOOR_INSIDE: Point = [BREAK_ROOM.left + 1.2, LOUNGE.laneZ]
const LEFT_COLUMN = 6.9
const RIGHT_COLUMN = 10.1
const SOFA_FRONT = -6.5

function loungeApproach(...points: Point[]): Point[] {
  return [[AISLE_X, LOUNGE.laneZ], DOOR_INSIDE, ...points]
}

/** Where idle agents relax. Extra agents get the bean bags. */
export const LOUNGE_SPOTS: Spot[] = [
  {
    seat: [LOUNGE.sofa[0] - 0.8, LOUNGE.sofa[1] + 0.4],
    facing: 0,
    approach: loungeApproach([LEFT_COLUMN, LOUNGE.laneZ], [LEFT_COLUMN, SOFA_FRONT], [LOUNGE.sofa[0] - 0.8, SOFA_FRONT])
  },
  {
    seat: [LOUNGE.sofa[0] + 0.8, LOUNGE.sofa[1] + 0.4],
    facing: 0,
    approach: loungeApproach([RIGHT_COLUMN, LOUNGE.laneZ], [RIGHT_COLUMN, SOFA_FRONT], [LOUNGE.sofa[0] + 0.8, SOFA_FRONT])
  },
  {
    seat: [LOUNGE.armchairRight[0] - 0.4, LOUNGE.armchairRight[1]],
    facing: -Math.PI / 2,
    approach: loungeApproach([RIGHT_COLUMN, LOUNGE.laneZ], [RIGHT_COLUMN, LOUNGE.armchairRight[1]])
  },
  {
    seat: [LOUNGE.armchairLeft[0] + 0.4, LOUNGE.armchairLeft[1]],
    facing: Math.PI / 2,
    approach: loungeApproach([LEFT_COLUMN, LOUNGE.laneZ], [LEFT_COLUMN, LOUNGE.armchairLeft[1]])
  },
  {
    seat: [LOUNGE.beanBags[0][0], LOUNGE.beanBags[0][1] - 0.2],
    facing: Math.PI,
    approach: loungeApproach([LOUNGE.beanBags[0][0], LOUNGE.laneZ])
  },
  {
    seat: [LOUNGE.beanBags[1][0], LOUNGE.beanBags[1][1] - 0.2],
    facing: Math.PI,
    approach: loungeApproach([LOUNGE.beanBags[1][0], LOUNGE.laneZ])
  }
]

export function loungeSpot(index: number): Spot {
  return LOUNGE_SPOTS[index % LOUNGE_SPOTS.length]
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

function same(a: Point, b: Point): boolean {
  return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6
}

/**
 * Every point an agent walks through to get from one seat to another, starting at the
 * first seat and ending at the second. Goes out to the aisle, along it and back in.
 */
export function route(from: Spot, to: Spot): Point[] {
  const points: Point[] = [from.seat, ...[...from.approach].reverse(), ...to.approach, to.seat]
  return points.filter((p, i) => i === 0 || !same(p, points[i - 1]))
}

/** True when two floor segments cross. Used by the tests to prove nobody walks through a wall. */
export function segmentsCross(a: Segment, b: Segment): boolean {
  const d = (p: Point, q: Point, r: Point) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  const d1 = d(a.from, a.to, b.from)
  const d2 = d(a.from, a.to, b.to)
  const d3 = d(b.from, b.to, a.from)
  const d4 = d(b.from, b.to, a.to)
  return d1 * d2 < 0 && d3 * d4 < 0
}

/** Every wall an agent must not walk through. */
export function allWalls(): Segment[] {
  return [...GLASS_WALLS, ...DESKS.flatMap((_, i) => cubicleWalls(i))]
}
