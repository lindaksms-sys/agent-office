/**
 * Where each agent is right now, updated every frame by the agent figures.
 * Doors, desks and the camera read it, so it lives outside React state to stay fast.
 */
export interface Presence {
  x: number
  z: number
  /** Sitting at their own desk (not walking, not in the break room). */
  atDesk: boolean
  /** Actively typing: sitting at the desk while writing or researching. */
  typing: boolean
}

export const presence = new Map<string, Presence>()

export function updatePresence(id: string, x: number, z: number, atDesk: boolean, typing: boolean): void {
  let p = presence.get(id)
  if (!p) {
    p = { x, z, atDesk, typing }
    presence.set(id, p)
    return
  }
  p.x = x
  p.z = z
  p.atDesk = atDesk
  p.typing = typing
}
