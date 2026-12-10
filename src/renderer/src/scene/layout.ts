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
/**
 * How far either side of the aisle's centre line the passage is clear floor for the whole depth of
 * the office. Any straight step between two points this close to the centre line hits nothing.
 */
export const PASSAGE_HALF_WIDTH = 0.7

// ---------------------------------------------------------------------------
// Work area: two rows of glass-topped cubicles
// ---------------------------------------------------------------------------

export const CUBICLE = { width: 3.2, back: 0.8, front: 1.5, height: 1.35 }

/** Where each column of cubicles is centred, left to right. */
const DESK_COLUMNS = [-12, -8.8, -5.6, -2.4]
const BACK_ROW = -3.5
const FRONT_ROW = 2.5

/**
 * Desk centres. Agents sit on the +z side and face the window wall. The numbers are the ones
 * agents use for their desk, so new desks go on the end.
 */
export const DESKS: Point[] = [
  [DESK_COLUMNS[0], BACK_ROW],
  [DESK_COLUMNS[1], BACK_ROW],
  [DESK_COLUMNS[0], FRONT_ROW],
  [DESK_COLUMNS[1], FRONT_ROW],
  [DESK_COLUMNS[2], BACK_ROW],
  [DESK_COLUMNS[3], BACK_ROW],
  [DESK_COLUMNS[2], FRONT_ROW],
  [DESK_COLUMNS[3], FRONT_ROW]
]

/** How far behind the desk the walkway for that row runs. */
const ROW_LANE = 2.1
/** Where the cubicle door sits, measured from the desk centre. Agents step in beside the chair. */
const SIDE_STEP = 0.85
export const CUBICLE_DOOR_WIDTH = 1.1
/** How far behind the desk centre the agent sits, close enough to reach the keyboard. */
export const SEAT_OFFSET = 0.78

export function deskSpot(desk: number): Spot {
  const [x, z] = DESKS[desk % DESKS.length]
  const seat: Point = [x, z + SEAT_OFFSET]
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

/** Partition walls for one cubicle: a back panel, two sides and a front with a gap for the door. */
export function cubicleWalls(desk: number): Segment[] {
  const [x, z] = DESKS[desk]
  const l = x - CUBICLE.width / 2
  const r = x + CUBICLE.width / 2
  const back = z - CUBICLE.back
  const front = z + CUBICLE.front
  return [
    { from: [l, back], to: [r, back] },
    { from: [l, back], to: [l, front] },
    { from: [r, back], to: [r, front] },
    { from: [l, front], to: [x + SIDE_STEP - CUBICLE_DOOR_WIDTH / 2, front] },
    { from: [x + SIDE_STEP + CUBICLE_DOOR_WIDTH / 2, front], to: [r, front] }
  ]
}

// ---------------------------------------------------------------------------
// Glass rooms on the right: break room at the back, meeting room at the front
// ---------------------------------------------------------------------------

export const BREAK_ROOM = { left: 2.2, right: HALF_W, back: -HALF_D, front: 1.5, doorZ: -2, doorWidth: 2 }
export const MEETING_ROOM = { left: 5.5, right: HALF_W, back: 3.2, front: HALF_D, doorZ: 6, doorWidth: 1.8 }

/** The big screen on the meeting room's side wall. It shows the task board and faces into the room. */
export const MEETING_BOARD = { x: HALF_W - 0.2, y: 1.75, z: 6.1, width: 4.6, height: 2.1 }

/** The meeting table, with four chairs down each long side. Agents wait here for the user's OK. */
export const MEETING_TABLE = {
  centre: [(MEETING_ROOM.left + MEETING_ROOM.right) / 2, MEETING_BOARD.z] as Point,
  length: 5.6,
  width: 1.5,
  /** Where the chairs sit along the table, measured from its middle. */
  chairs: [-2.325, -0.775, 0.775, 2.325],
  /** How far each row of chairs is from the middle of the table. */
  chairRow: 1.1
}

/** The front desk and the logo wall behind it. The way to the meeting room runs between the two. */
export const RECEPTION = {
  desk: { centre: [3.8, 7.15] as Point, width: 2.5, depth: 0.8 },
  wall: { from: [2.3, 5.3], to: [5.3, 5.3] } as Segment
}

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
// Doors: every gap in a wall has one, and agents only ever pass through these
// ---------------------------------------------------------------------------

export interface Door {
  id: string
  /** Sliding glass doors for rooms, a swinging gate for cubicles. */
  kind: 'slide' | 'swing'
  /** Centre of the doorway. */
  at: Point
  /** Which way the wall runs. */
  along: 'x' | 'z'
  width: number
  height: number
  /** For cubicle gates: the desk it belongs to. It opens only for that desk's agent. */
  desk?: number
}

export const DOORS: Door[] = [
  {
    id: 'break-room',
    kind: 'slide',
    at: [BREAK_ROOM.left, BREAK_ROOM.doorZ],
    along: 'z',
    width: BREAK_ROOM.doorWidth,
    height: 2.5
  },
  {
    id: 'meeting-room',
    kind: 'slide',
    at: [MEETING_ROOM.left, MEETING_ROOM.doorZ],
    along: 'z',
    width: MEETING_ROOM.doorWidth,
    height: 2.5
  },
  ...DESKS.map(
    ([x, z], desk): Door => ({
      id: `cubicle-${desk}`,
      kind: 'swing',
      at: [x + SIDE_STEP, z + CUBICLE.front],
      along: 'x',
      width: CUBICLE_DOOR_WIDTH,
      height: 1.05,
      desk
    })
  )
]

/** True when a walked step passes through this doorway (rather than a wall beside it). */
export function passesThrough(door: Door, from: Point, to: Point): boolean {
  const axis = door.along === 'x' ? 1 : 0 // the coordinate that changes when crossing the wall
  const side = door.along === 'x' ? 0 : 1 // the coordinate that runs along the wall
  const a = from[axis] - door.at[axis]
  const b = to[axis] - door.at[axis]
  if (a * b >= 0) return false
  const t = a / (a - b)
  const hit = from[side] + t * (to[side] - from[side])
  return Math.abs(hit - door.at[side]) < door.width / 2
}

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
    [9.2, 0.3],
    [11.8, 0.2],
    [13.3, -1.2]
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

/** How far the two sofa seats are from its middle. */
const SOFA_SEAT = 0.9

function beanBagSpot(bag: Point): Spot {
  return { seat: [bag[0], bag[1] - 0.2], facing: Math.PI, approach: loungeApproach([bag[0], LOUNGE.laneZ]) }
}

/**
 * Where idle agents relax, one seat each. The order matters: an agent's place in the team list
 * picks their seat, so new seats go on the end.
 */
export const LOUNGE_SPOTS: Spot[] = [
  {
    seat: [LOUNGE.sofa[0] - SOFA_SEAT, LOUNGE.sofa[1] + 0.4],
    facing: 0,
    approach: loungeApproach([LEFT_COLUMN, LOUNGE.laneZ], [LEFT_COLUMN, SOFA_FRONT], [LOUNGE.sofa[0] - SOFA_SEAT, SOFA_FRONT])
  },
  {
    seat: [LOUNGE.sofa[0] + SOFA_SEAT, LOUNGE.sofa[1] + 0.4],
    facing: 0,
    approach: loungeApproach([RIGHT_COLUMN, LOUNGE.laneZ], [RIGHT_COLUMN, SOFA_FRONT], [LOUNGE.sofa[0] + SOFA_SEAT, SOFA_FRONT])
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
  // Seats are kept well apart so no two name tags sit on top of each other from across the office.
  ...LOUNGE.beanBags.map(beanBagSpot)
]

export function loungeSpot(index: number): Spot {
  return LOUNGE_SPOTS[index % LOUNGE_SPOTS.length]
}

// ---------------------------------------------------------------------------
// Waiting for the user's OK: a chair in the meeting room, and a stretch of passage to pace
// ---------------------------------------------------------------------------

/** Just inside the meeting room door, clear of the end of the table. */
const MEETING_DOOR_INSIDE: Point = [MEETING_ROOM.left + 1.3, MEETING_ROOM.doorZ]
/** How far behind a row of chairs its walkway runs. */
const CHAIR_LANE = 0.85
/** Agents step in beside their chair, on this side of it. */
const CHAIR_SIDE_STEP = -0.62

function meetingChairSpot(along: number, side: -1 | 1): Spot {
  const [cx, cz] = MEETING_TABLE.centre
  const seat: Point = [cx + along, cz + side * MEETING_TABLE.chairRow]
  const lane = seat[1] + side * CHAIR_LANE
  const beside = seat[0] + CHAIR_SIDE_STEP
  return {
    seat,
    // Facing the table.
    facing: side < 0 ? 0 : Math.PI,
    approach: [[AISLE_X, MEETING_ROOM.doorZ], MEETING_DOOR_INSIDE, [MEETING_DOOR_INSIDE[0], lane], [beside, lane], [beside, seat[1]]]
  }
}

/**
 * Where agents sit while something of theirs is waiting for the user's OK, one chair each.
 * As with the break room, an agent's place in the team list picks their chair.
 */
export const MEETING_SPOTS: Spot[] = ([-1, 1] as const).flatMap((side) =>
  MEETING_TABLE.chairs.map((along) => meetingChairSpot(along, side))
)

export function meetingSpot(index: number): Spot {
  return MEETING_SPOTS[index % MEETING_SPOTS.length]
}

/** Lanes across the passage, so agents pacing at the same time aren't on top of each other. */
const PACE_LANES = [0, -0.6, 0.6]
const PACE_NEAR = 2.2
const PACE_FAR = 7.4

/**
 * The two ends of the stretch of passage an agent paces up and down while they wait.
 * Each agent gets a lane and slightly different turning points, so they don't march in step.
 */
export function paceSpots(index: number): [Spot, Spot] {
  const x = AISLE_X + PACE_LANES[index % PACE_LANES.length]
  const near: Point = [x, PACE_NEAR + (index % 2) * 0.5]
  const far: Point = [x, PACE_FAR - (Math.floor(index / 2) % 2) * 0.5]
  return [
    { seat: near, facing: 0, approach: [near] },
    { seat: far, facing: Math.PI, approach: [far] }
  ]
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

/** A walk in progress: the points of the route, and which one the agent is heading for. */
export interface Walk {
  points: Point[]
  next: number
}

export function startWalk(from: Spot, to: Spot): Walk {
  return { points: route(from, to), next: 1 }
}

function inPassage(p: Point): boolean {
  return Math.abs(p[0] - AISLE_X) <= PASSAGE_HALF_WIDTH + 1e-6
}

/**
 * A new walk for an agent who is part-way along one and has been sent somewhere else. They carry on
 * (or turn back) along the route they're on until they reach the passage, then head to the new place,
 * so they still leave through the door they came in by.
 */
export function redirect(walk: Walk, position: Point, to: Spot): Walk {
  const { points, next } = walk
  // Sent back to where they set off from: just turn round.
  if (same(points[0], to.seat)) return { points: [position, ...points.slice(0, next).reverse()], next: 1 }
  const first = points.findIndex(inPassage)
  let last = points.length - 1
  while (last >= 0 && !inPassage(points[last])) last--
  let out: Point[] = []
  if (first >= 0 && next <= first) out = points.slice(next, first + 1)
  else if (last >= 0 && next - 1 >= last) out = points.slice(last, next).reverse()
  const all: Point[] = [position, ...out, ...to.approach, to.seat]
  return { points: all.filter((p, i) => i === 0 || !same(p, all[i - 1])), next: 1 }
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

function outline([x, z]: Point, width: number, depth: number): Segment[] {
  const l = x - width / 2
  const r = x + width / 2
  const b = z - depth / 2
  const f = z + depth / 2
  return [
    { from: [l, b], to: [r, b] },
    { from: [r, b], to: [r, f] },
    { from: [r, f], to: [l, f] },
    { from: [l, f], to: [l, b] }
  ]
}

/** The edges of the big furniture near the meeting room, which agents walk round. */
export function furnitureEdges(): Segment[] {
  return [
    ...outline(MEETING_TABLE.centre, MEETING_TABLE.length, MEETING_TABLE.width),
    ...outline(RECEPTION.desk.centre, RECEPTION.desk.width, RECEPTION.desk.depth),
    RECEPTION.wall
  ]
}
