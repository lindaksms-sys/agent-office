import { app, safeStorage, shell } from 'electron'
import type { Host } from '../host'

/**
 * The desktop app. Secrets are encrypted with the operating system's keychain (Keychain on macOS,
 * DPAPI on Windows), so they only open on this computer for this user.
 */
export const electronHost: Host = {
  dataDir: () => app.getPath('userData'),
  canEncrypt: () => safeStorage.isAsyncEncryptionAvailable(),
  encrypt: (text) => safeStorage.encryptStringAsync(text),
  decrypt: async (data) => {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(data)
    return { text: result, stale: shouldReEncrypt }
  },
  openInBrowser: (url) => shell.openExternal(url)
}
