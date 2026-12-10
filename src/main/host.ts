/**
 * The few things the office needs from whatever it's running on. Inside the desktop app that's Electron.
 * On a computer with no screen it's plain Node. Nothing else in the office's brain knows which one it is.
 */
export interface Host {
  /** The folder the office keeps its state in. */
  dataDir(): string
  /** True when secrets can be encrypted before they're written to disk. */
  canEncrypt(): Promise<boolean>
  encrypt(text: string): Promise<Buffer>
  /** `stale` means the text should be encrypted and saved again, because the host has a newer key. */
  decrypt(data: Buffer): Promise<{ text: string; stale: boolean }>
  /** Opens a sign-in page for the user. Rejects where there's no browser to open it in. */
  openInBrowser(url: string): Promise<void>
}

let current: Host | null = null

/** Call once, before anything is loaded or saved. */
export function setHost(host: Host): void {
  current = host
}

export function host(): Host {
  if (!current) throw new Error('The office was started without saying what it runs on.')
  return current
}
