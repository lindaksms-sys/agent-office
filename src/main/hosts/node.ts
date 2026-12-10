import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { chmodSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Host } from '../host'

/**
 * A computer with no screen: a rented server, or a spare machine left switched on. There's no system
 * keychain to lean on, so secrets are encrypted with a key made from a passphrase the owner chooses.
 * The passphrase is given when the office starts and is never written to disk.
 */

const MAGIC = Buffer.from('AOS1')
const SALT = 16
const IV = 12
const TAG = 16

/** Shortest passphrase accepted. Anything shorter is too easy to guess if the files are ever copied. */
export const PASSPHRASE_MIN = 16

function keyFrom(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((done, fail) =>
    scrypt(passphrase.normalize('NFKC'), salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (err, key) =>
      err ? fail(err) : done(key)
    )
  )
}

/** Layout: "AOS1", salt, iv, tag, then the encrypted text. A fresh salt and iv every time. */
export async function seal(text: string, passphrase: string): Promise<Buffer> {
  const salt = randomBytes(SALT)
  const iv = randomBytes(IV)
  const cipher = createCipheriv('aes-256-gcm', await keyFrom(passphrase, salt), iv)
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body])
}

/** Throws when the passphrase is wrong or the bytes have been changed. */
export async function unseal(data: Buffer, passphrase: string): Promise<string> {
  if (data.length < MAGIC.length + SALT + IV + TAG || !data.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error("This file wasn't saved by an office running without a window.")
  }
  let at = MAGIC.length
  const salt = data.subarray(at, (at += SALT))
  const iv = data.subarray(at, (at += IV))
  const tag = data.subarray(at, (at += TAG))
  const decipher = createDecipheriv('aes-256-gcm', await keyFrom(passphrase, salt), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data.subarray(at)), decipher.final()]).toString('utf8')
}

export function nodeHost(options: { dataDir: string; passphrase: string }): Host {
  const { passphrase } = options
  if (passphrase.length < PASSPHRASE_MIN) {
    throw new Error(`The passphrase that protects saved keys must be at least ${PASSPHRASE_MIN} characters long.`)
  }
  const dir = resolve(options.dataDir)
  // Only the account the office runs under may look inside. (Windows keeps its own rules and ignores this.)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    chmodSync(dir, 0o700)
  } catch {
    // Not ours to change. The files inside that matter are encrypted either way.
  }
  return {
    dataDir: () => dir,
    canEncrypt: async () => true,
    encrypt: (text) => seal(text, passphrase),
    decrypt: async (data) => ({ text: await unseal(data, passphrase), stale: false }),
    openInBrowser: async () => {
      throw new Error("This office has no screen, so it can't open a sign-in page. Connect the account from the desktop app.")
    }
  }
}
