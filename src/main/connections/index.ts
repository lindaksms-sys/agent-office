import { app, safeStorage, shell } from 'electron'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deliveryRoute } from '@shared/delivery'
import { parseEmailDraft } from '@shared/email'
import type { Approval, ConnectionId, ConnectionStatus } from '@shared/types'
import { connectGmail, revokeGmail, sendGmail, type GmailAccount } from './gmail'

/** Everything secret about connected accounts. Only ever on disk encrypted, and never sent to the window. */
interface Secrets {
  gmail?: GmailAccount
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
  return [{ id: 'gmail', connected: !!secrets.gmail, account: secrets.gmail?.email ?? '' }]
}

export async function connectGmailAccount(clientId: string, clientSecret: string): Promise<string> {
  const account = await connectGmail({ clientId, clientSecret }, (url) => shell.openExternal(url))
  secrets = { ...secrets, gmail: account }
  await save()
  return account.email
}

export async function disconnect(id: ConnectionId): Promise<void> {
  if (id === 'gmail' && secrets.gmail) {
    const account = secrets.gmail
    const { gmail: _gone, ...rest } = secrets
    secrets = rest
    await save()
    await revokeGmail(account)
  }
}

/** True when an approved item can go straight out through a connected account. */
export function canDeliver(approval: Approval): boolean {
  return deliveryRoute(approval, connectionStatuses()) !== null
}

/**
 * Sends an item the user has approved. Only the orchestrator calls this, and only from the
 * user's own click on Approve. Resolves with a line saying where it went from.
 */
export async function deliver(approval: Approval, taskTitle: string): Promise<string> {
  const route = deliveryRoute(approval, connectionStatuses())
  if (route?.id === 'gmail' && secrets.gmail) {
    await sendGmail(secrets.gmail, approval.destination, parseEmailDraft(approval.content, taskTitle))
    return `Sent from ${secrets.gmail.email}`
  }
  throw new Error('The account this would go out through is no longer connected.')
}
