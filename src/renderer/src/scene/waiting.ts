/**
 * What an agent does while something of theirs is waiting for the user's OK: sit in the meeting
 * room for a bit, get restless and pace the passage outside, then go back in. Round and round
 * until the user decides.
 */
export interface Waiting {
  phase: 'sit' | 'pace'
  /** When this phase ends, in seconds. Zero until the agent has reached their chair. */
  until: number
  /** Which end of their stretch of passage they're walking to. */
  end: 0 | 1
}

export type WaitingPlace = 'meeting' | 'pace-0' | 'pace-1'

export const START_WAITING: Waiting = { phase: 'sit', until: 0, end: 0 }

/** How long an agent sits before getting up, and how long they pace. Different for each so they don't move as one. */
export function sitSeconds(index: number): number {
  return 12 + (index % 4) * 3
}

export function paceSeconds(index: number): number {
  return 16 + (index % 3) * 4
}

export function waitingPlace(w: Waiting): WaitingPlace {
  return w.phase === 'sit' ? 'meeting' : `pace-${w.end}`
}

/**
 * Moves the waiting on. `arrived` is where the agent has just stopped, or null while they're still walking.
 * Returns the same object when nothing changes.
 */
export function waitingStep(w: Waiting, arrived: WaitingPlace | null, now: number, index: number): Waiting {
  if (arrived !== waitingPlace(w)) return w
  if (w.phase === 'sit') {
    if (w.until === 0) return { ...w, until: now + sitSeconds(index) }
    if (now < w.until) return w
    return { phase: 'pace', until: now + paceSeconds(index), end: 0 }
  }
  // At one end of the passage: turn round, or head back in once they've paced for long enough.
  if (now >= w.until) return START_WAITING
  return { ...w, end: w.end === 0 ? 1 : 0 }
}
