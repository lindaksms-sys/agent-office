import { isEmailAddress } from './email'
import type { Approval, ConnectionStatus } from './types'

/** The connected account an approved item would go out through, or null when it can only be copied. */
export function deliveryRoute(
  approval: Pick<Approval, 'channel' | 'destination'>,
  connections: ConnectionStatus[]
): ConnectionStatus | null {
  const channel = approval.channel.toLowerCase()
  if (/\be-?mail\b/.test(channel) && isEmailAddress(approval.destination)) {
    return connections.find((c) => c.id === 'gmail' && c.connected) ?? null
  }
  return null
}
