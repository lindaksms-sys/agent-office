import { deliveryTarget } from './delivery'
import type { Approval } from './types'

/**
 * The sender: a small program the app puts in the user's own Cloudflare account. It holds posts the user has
 * already approved and sends each at its time, so the computer doesn't have to be on. This file is what the app
 * and the sender agree on. The sender itself is in src/sender and the app's side of it in src/main/sender.ts.
 */

/** Goes up whenever the sender changes, so the app can tell that the one in the user's account is an old one. */
export const SENDER_VERSION = 1

/** The biggest picture or video the sender holds. A bigger one waits on the computer. */
export const SENDER_MEDIA_MAX = 25 * 1024 * 1024

/** The parts of an approved post the sender needs. */
export type HeldApproval = Pick<Approval, 'channel' | 'destination' | 'content' | 'imageUrl' | 'threads' | 'sendAs' | 'media'> & { sendAt: number }

/** An approved post as it's handed over. */
export interface HeldPost {
  id: string
  /** Goes up with every change, so an old copy that arrives late never replaces a newer one. */
  rev: number
  approval: HeldApproval
  /** The task's title and what the user wrote about it, which a website's blog may ask for. */
  title: string
  notes: string
}

/** How a held post is getting on, as the sender reports it. */
export interface HeldRecord {
  id: string
  state: 'waiting' | 'sending' | 'sent' | 'failed'
  at: number
  detail: string
  link?: string
  note?: string
  /** True when it failed only because it couldn't go out within an hour of its time. */
  late?: boolean
}

/** What the sender says about itself. */
export interface SenderReport {
  version: number
  posts: HeldRecord[]
  /** The platforms it has a sign-in for. */
  signIns: string[]
}

/** The sender as the app's window sees it. Never includes its key. */
export interface SenderStatus {
  /** The sender's address, so the user can recognise it in their Cloudflare account. */
  address: string
  /** Why the app couldn't talk to it last time, or an empty string when it could. */
  problem: string
  /** True when the one in the user's account is older than this app. */
  old: boolean
  /** True when it needs its own sign-in to the user's website before it can send blog posts. */
  needsWebsite: boolean
}

/** Why a timed post has to wait on the user's computer instead of the sender, or an empty string when it doesn't. */
export function staysHere(post: Pick<Approval, 'channel' | 'destination' | 'media'>, sender: SenderStatus): string {
  if (deliveryTarget(post) === 'website' && sender.needsWebsite) return 'The sender needs its own sign-in to your website first. See Settings.'
  if ((post.media?.size ?? 0) > SENDER_MEDIA_MAX) return `Its ${post.media?.kind === 'video' ? 'video' : 'picture'} is too big for the sender.`
  return ''
}
