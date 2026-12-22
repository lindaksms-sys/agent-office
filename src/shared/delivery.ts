import { isEmailAddress } from './email'
import type { Approval, ConnectionId, ConnectionStatus } from './types'

type Item = Pick<Approval, 'channel' | 'destination'>

/** True for a web address Instagram could fetch a picture from. */
export function isPictureLink(url: string | undefined): boolean {
  if (!url || url.length > 2000) return false
  try {
    return new URL(url.trim()).protocol === 'https:'
  } catch {
    return false
  }
}

/** True when everything needed to send this through `route` is there. Instagram can't post without a picture. */
export function readyToDeliver(approval: Pick<Approval, 'imageUrl'>, route: ConnectionStatus | null): boolean {
  if (!route) return false
  return route.id !== 'instagram' || isPictureLink(approval.imageUrl)
}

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
  // Apps can only post to Facebook Pages, never to a personal profile, a group or Messenger.
  if (
    /\bfacebook\b/.test(channel) &&
    /\bpost\b/.test(channel) &&
    !/\b(message|messenger|dm|comment|reply|group|story|reel|ad|advert|event|profile|marketplace)\b/.test(channel) &&
    !/\b(group|profile|messenger|marketplace)\b/i.test(approval.destination)
  ) {
    return 'facebook'
  }
  // A picture with a caption on the user's own grid. Stories, reels and messages work differently.
  if (
    /\binstagram\b/.test(channel) &&
    /\bpost\b/.test(channel) &&
    !/\b(message|dm|comment|reply|story|stories|reel|reels|ad|advert|live|video|carousel)\b/.test(channel)
  ) {
    return 'instagram'
  }
  // A post on the user's own Threads profile. Replies and messages are for the user to send.
  if (/\bthreads\b/.test(channel) && /\bpost\b/.test(channel) && !/\b(message|dm|comment|reply|story|ad|advert|video|carousel)\b/.test(channel)) {
    return 'threads'
  }
  // A finished article for the user's own site. Not a comment, an outline or a piece for someone else's site.
  if (
    /\bblog\b/.test(channel) &&
    /\b(post|article)\b/.test(channel) &&
    !/\b(comment|reply|guest|outline|idea|ideas|pitch|brief|plan|linkedin|facebook|instagram|medium|substack)\b/.test(channel) &&
    !/\b(medium|substack|linkedin|facebook|instagram|wordpress\.com|blogger|guest|newsletter)\b/i.test(approval.destination)
  ) {
    return 'website'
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
  if (route.id === 'instagram') {
    return {
      label: `Approve and post to @${route.account} on Instagram`,
      hint: `Posts the picture and this caption on @${route.account} straight away`
    }
  }
  if (route.id === 'threads') {
    return {
      label: `Approve and post to Threads as @${route.account}`,
      hint: `Posts it on @${route.account} straight away, where anyone can see it`
    }
  }
  if (route.id === 'website') {
    return {
      label: `Approve and publish on ${route.account}`,
      hint: `Publishes it on ${route.account} if it passes your site's own checks. If it doesn't, it's kept there as a draft`
    }
  }
  if (route.id === 'facebook') {
    return {
      label: `Approve and post to ${route.account} on Facebook`,
      hint: `Posts it on your Facebook Page ${route.account} straight away`
    }
  }
  return { label: `Approve and send from ${route.account}`, hint: `Sends it from ${route.account} straight away` }
}
