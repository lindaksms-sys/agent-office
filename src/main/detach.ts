/**
 * Work on Anthropic's cloud carries on when the app closes. Stopping a run with this as the reason means
 * "stop watching", not "stop working": the task keeps its place and is picked back up next time.
 */
export const DETACH = 'detach'

/** Thrown by a run that was told to stop watching. Not a failure. */
export class Detached extends Error {
  constructor() {
    super('Still working on Anthropic\'s cloud.')
    this.name = 'Detached'
  }
}
