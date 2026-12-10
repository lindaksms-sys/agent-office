import { isEmailAddress } from './email'
import type { Approval, ConnectionId, ConnectionStatus } from './types'

type Item = Pick<Approval, 'channel' | 'destination'>

/**
 * Which kind of account an approved item would go out through, going by what the agent called it.
 * Deliberately narrow: anything this doesn't recognise for certain is copied for the user to paste,
 * never sent. A LinkedIn message, comment or Page post must not end up as a public post on the
 * user's own profile.
 */
export function deliveryTarget(approval: Item): ConnectionId | null {
  const channel = approval.channel.toLowerCase()
  if (/\be-?mail\b/.test(channel) && isEmailAddress(approval.destination)) return 'gmail'
  if (
    /\blinkedin\b/.test(channel) &&
    /\bpost\b/.test(channel) &&
    !/\b(message|dm|inmail|comment|reply|article|newsletter|page|group|company)\b/.test(channel) &&
    !/\b(page|group|company)\b/i.test(approval.destination)
  ) {
    return 'linkedin'
  }
  return null
}

/** True when a sign-in has run out and the user needs to sign in again. */
export function hasExpired(connection: ConnectionStatus, now: number): boolean {
  return connection.expiresAt !== undefined && connection.expiresAt <= now
}

/** The connected account an approved item would go out through, or null when it can only be copied. */
export function deliveryRoute(approval: Item, connections: ConnectionStatus[], now = Date.now()): ConnectionStatus | null {
  const target = deliveryTarget(approval)
  const connection = connections.find((c) => c.id === target && c.connected)
  return connection && !hasExpired(connection, now) ? connection : null
}

/** A connected account this item would have gone out through if its sign-in hadn't run out. */
export function lapsedRoute(approval: Item, connections: ConnectionStatus[], now = Date.now()): ConnectionStatus | null {
  const target = deliveryTarget(approval)
  const connection = connections.find((c) => c.id === target && c.connected)
  return connection && hasExpired(connection, now) ? connection : null
}

/** What the Approve button says when approving sends the item straight out. */
export function approveLabel(route: ConnectionStatus): { label: string; hint: string } {
  if (route.id === 'linkedin') {
    return {
      label: `Approve and post to LinkedIn as ${route.account}`,
      hint: 'Posts it on your LinkedIn profile straight away, where anyone can see it'
    }
  }
  return { label: `Approve and send from ${route.account}`, hint: `Sends it from ${route.account} straight away` }
}
