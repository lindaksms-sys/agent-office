import type { Vector3Tuple } from 'three'

/** Room is 26 wide (x) by 16 deep (z). Work area on the left, lounge on the right. */
export const ROOM = { width: 26, depth: 16, wallHeight: 3.2 }

/** Desk centres. Agents sit on the +z side, facing -z towards their monitor. */
export const DESKS: Vector3Tuple[] = [
  [-10, 0, -3],
  [-6, 0, -3],
  [-10, 0, 3],
  [-6, 0, 3],
  // Spare desks ready for future agents.
  [-2, 0, -3],
  [-2, 0, 3]
]

export function seatFor(desk: number): Vector3Tuple {
  const [x, , z] = DESKS[desk % DESKS.length]
  return [x, 0, z + 0.85]
}

/** Where idle agents relax in the lounge. Extra agents get spots around the coffee table. */
export const LOUNGE_SPOTS: Vector3Tuple[] = [
  [7.6, 0, -5.2],
  [9.4, 0, -5.2],
  [11.6, 0, -2.2],
  [5.4, 0, -2.2],
  [8.5, 0, 1.2],
  [10.5, 0, 1.4]
]

/** Facing angle (y rotation) at each lounge spot, so they face the coffee table. */
export const LOUNGE_FACING: number[] = [0, 0, -Math.PI / 2, Math.PI / 2, Math.PI, Math.PI]

/** Agents walk through this aisle when crossing between the work area and the lounge. */
export const AISLE_X = 1.5
