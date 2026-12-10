import { app, safeStorage, shell } from 'electron'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deliveryRoute, deliveryTarget } from '@shared/delivery'
import { parseEmailDraft } from '@shared/email'
import type { Approval, ConnectionId, ConnectionStatus } from '@shared/types'
import { connectGmail, revokeGmail, sendGmail, type GmailAccount } from './gmail'
import { connectLinkedIn, LINKEDIN_EXPIRED, postToLinkedIn, type LinkedInAccount } from './linkedin'

/** Everything secret about connected accounts. Only ever on disk encrypted, and never sent to the window. */
interface Secrets {
  gmail?: GmailAccount
  linkedin?: LinkedInAccount
}

const file = () => join(app.getPath('userData'), 'connections.bin')

let secrets: Secrets = {}

/** Reads saved connections into memory. Call once, after the app is ready. */
export async function initConnections(): Promise<void> {
  secrets = {}
  try {
    if (!existsSync(file())) return
    const { result } = await safeStorage.decryptStringAsync(readFileSync(file()))
    secrets = JSON.parse(result) as Secrets
  } catch {
    // Unreadable (for example the file was copied from another computer). Start with nothing connected.
    secrets = {}
  }
}

async function save(): Promise<void> {
  if (Object.keys(secrets).length === 0) {
    rmSync(file(), { force: true })
    return
  }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error("This computer can't encrypt saved sign-ins, so the connection wasn't saved.")
  }
  const tmp = file() + '.tmp'
  writeFileSync(tmp, await safeStorage.encryptStringAsync(JSON.stringify(secrets)))
  renameSync(tmp, file())
}

export function connectionStatuses(): ConnectionStatus[] {
  return [
    { id: 'gmail', connected: !!secrets.gmail, account: secrets.gmail?.email ?? '' },
    {
      id: 'linkedin',
      connected: !!secrets.linkedin,
      account: secrets.linkedin?.name ?? '',
      ...(secrets.linkedin ? { expiresAt: secrets.linkedin.expiresAt } : {})
    }
  ]
}

const openInBrowser = (url: string) => shell.openExternal(url)

/** Signs in to one service with the user's own keys for it, and keeps the result (encrypted). */
export async function connectAccount(id: ConnectionId, clientId: string, clientSecret: string): Promise<void> {
  const keys = { clientId, clientSecret }
  if (id === 'gmail') secrets = { ...secrets, gmail: await connectGmail(keys, openInBrowser) }
  else if (id === 'linkedin') secrets = { ...secrets, linkedin: await connectLinkedIn(keys, openInBrowser) }
  else throw new Error("Agent Office doesn't know how to connect that yet.")
  await save()
}

/** Signs in again with the keys saved the first time, for sign-ins that run out. */
export async function reconnectAccount(id: ConnectionId): Promise<void> {
  const saved = secrets[id]
  if (!saved) throw new Error('Connect this account first.')
  await connectAccount(id, saved.clientId, saved.clientSecret)
}

export async function disconnect(id: ConnectionId): Promise<void> {
  const gmail = id === 'gmail' ? secrets.gmail : undefined
  if (!secrets[id]) return
  const { [id]: _gone, ...rest } = secrets
  secrets = rest
  await save()
  // LinkedIn has no way for an app like this to cancel a sign-in, so forgetting it is all there is to do.
  if (gmail) await revokeGmail(gmail)
}

/** True when an approved item can go straight out through a connected account. */
export function canDeliver(approval: Approval): boolean {
  return deliveryRoute(approval, connectionStatuses()) !== null
}

/**
 * Sends an item the user has approved. Only the orchestrator calls this, and only from the
 * user's own click on Approve. Resolves with a line saying where it went from.
 */
export async function deliver(approval: Approval, taskTitle: string): Promise<{ detail: string; link?: string }> {
  const route = deliveryRoute(approval, connectionStatuses())
  if (route?.id === 'gmail' && secrets.gmail) {
    await sendGmail(secrets.gmail, approval.destination, parseEmailDraft(approval.content, taskTitle))
    return { detail: `Sent from ${secrets.gmail.email}` }
  }
  if (route?.id === 'linkedin' && secrets.linkedin) {
    const link = await postToLinkedIn(secrets.linkedin, approval.content)
    return { detail: `Posted on LinkedIn as ${secrets.linkedin.name}`, ...(link ? { link } : {}) }
  }
  if (secrets.linkedin && deliveryTarget(approval) === 'linkedin') throw new Error(LINKEDIN_EXPIRED)
  throw new Error('The account this would go out through is no longer connected.')
}
