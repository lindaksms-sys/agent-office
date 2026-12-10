import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectAccount, connectionStatuses, initConnections } from '../src/main/connections'
import { requestAuthCode } from '../src/main/connections/oauth'
import { host, setHost } from '../src/main/host'
import { nodeHost, seal, unseal } from '../src/main/hosts/node'
import { startOffice } from '../src/main/office'
import { clearApiKey, initApiKey, loadApiKey, loadState, saveApiKey } from '../src/main/store'

const PASSPHRASE = 'correct horse battery staple'
const OTHER = 'a different passphrase entirely'

const made: string[] = []
function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'office-'))
  made.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  delete process.env.ANTHROPIC_API_KEY
})

describe('secrets kept under a passphrase', () => {
  it('come back with the same passphrase', async () => {
    const sealed = await seal('sk-ant-secret ✓', PASSPHRASE)
    expect(await unseal(sealed, PASSPHRASE)).toBe('sk-ant-secret ✓')
  })

  it("don't show the secret and never look the same twice", async () => {
    const one = await seal('sk-ant-secret', PASSPHRASE)
    const two = await seal('sk-ant-secret', PASSPHRASE)
    expect(one.includes(Buffer.from('sk-ant-secret'))).toBe(false)
    expect(one.equals(two)).toBe(false)
  })

  it("don't open with another passphrase", async () => {
    await expect(unseal(await seal('sk-ant-secret', PASSPHRASE), OTHER)).rejects.toThrow()
  })

  it("don't open once a single byte has changed", async () => {
    const sealed = await seal('sk-ant-secret', PASSPHRASE)
    for (const at of [4, 20, 32, sealed.length - 1]) {
      const changed = Buffer.from(sealed)
      changed[at] ^= 1
      await expect(unseal(changed, PASSPHRASE)).rejects.toThrow()
    }
  })

  it('turn away a file saved some other way', async () => {
    await expect(unseal(Buffer.from('not one of ours, but long enough to look at properly'), PASSPHRASE)).rejects.toThrow(/without a window/)
    await expect(unseal(Buffer.alloc(3), PASSPHRASE)).rejects.toThrow(/without a window/)
  })
})

describe('an office with no window', () => {
  it('needs a passphrase nobody could guess quickly', () => {
    expect(() => nodeHost({ dataDir: folder(), passphrase: 'too short' })).toThrow(/at least 16 characters/)
    expect(() => nodeHost({ dataDir: folder(), passphrase: '' })).toThrow(/at least 16 characters/)
  })

  it('makes its folder and keeps it to itself', () => {
    const dir = join(folder(), 'deeper', 'office')
    expect(nodeHost({ dataDir: dir, passphrase: PASSPHRASE }).dataDir()).toBe(dir)
    if (process.platform !== 'win32') expect(statSync(dir).mode & 0o777).toBe(0o700)
  })

  it("won't start before it's told what it runs on", async () => {
    // A fresh copy of the module, as it is before anything has called setHost.
    vi.resetModules()
    const fresh = await import('../src/main/host')
    expect(() => fresh.host()).toThrow(/without saying what it runs on/)
  })

  it('keeps the API key encrypted and reads it back after a restart', async () => {
    const dir = folder()
    setHost(nodeHost({ dataDir: dir, passphrase: PASSPHRASE }))
    await saveApiKey('sk-ant-api03-abcdef')
    expect(readFileSync(join(dir, 'anthropic-key.bin')).includes(Buffer.from('sk-ant-api03'))).toBe(false)

    // A restart: nothing in memory, same folder, same passphrase.
    setHost(nodeHost({ dataDir: dir, passphrase: PASSPHRASE }))
    await initApiKey()
    expect(loadApiKey()).toBe('sk-ant-api03-abcdef')

    clearApiKey()
    expect(loadApiKey()).toBeNull()
    expect(readdirSync(dir)).not.toContain('anthropic-key.bin')
  })

  it('treats a key saved under another passphrase as no key', async () => {
    const dir = folder()
    setHost(nodeHost({ dataDir: dir, passphrase: PASSPHRASE }))
    await saveApiKey('sk-ant-api03-abcdef')
    setHost(nodeHost({ dataDir: dir, passphrase: OTHER }))
    await initApiKey()
    expect(loadApiKey()).toBeNull()
  })

  it('starts with nothing connected, also when the saved sign-ins are unreadable', async () => {
    const dir = folder()
    setHost(nodeHost({ dataDir: dir, passphrase: PASSPHRASE }))
    await initConnections()
    expect(connectionStatuses().every((c) => !c.connected)).toBe(true)

    writeFileSync(join(dir, 'connections.bin'), await seal(JSON.stringify({ gmail: { email: 'me@example.com' } }), OTHER))
    await initConnections()
    expect(connectionStatuses().every((c) => !c.connected)).toBe(true)

    // The same file under the right passphrase is read.
    writeFileSync(join(dir, 'connections.bin'), await host().encrypt(JSON.stringify({ gmail: { email: 'me@example.com' } })))
    await initConnections()
    expect(connectionStatuses().find((c) => c.id === 'gmail')).toMatchObject({ connected: true, account: 'me@example.com' })
  })

  it("says a sign-in needs the desktop app, and saves nothing", async () => {
    const dir = folder()
    setHost(nodeHost({ dataDir: dir, passphrase: PASSPHRASE }))
    await initConnections()
    await expect(connectAccount('gmail', '123-abc.apps.googleusercontent.com', 'shh')).rejects.toThrow(/no screen/)
    expect(connectionStatuses().every((c) => !c.connected)).toBe(true)
    expect(readdirSync(dir)).not.toContain('connections.bin')
  })

  it('picks up saved work, the key and the team with no window at all', async () => {
    const dir = folder()
    writeFileSync(
      join(dir, 'office.json'),
      JSON.stringify({
        tasks: [{ id: 't1', title: 'Post about launch week', brief: 'Write it.', assignee: 'social', tags: [], status: 'backlog', createdAt: 1, updatedAt: 1, output: '', followUps: [] }],
        approvals: [],
        leads: [],
        settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: false, searchLimit: 20, blogRules: '' }
      })
    )
    setHost(nodeHost({ dataDir: dir, passphrase: PASSPHRASE }))
    await saveApiKey('sk-ant-api03-abcdef')

    setHost(nodeHost({ dataDir: dir, passphrase: PASSPHRASE }))
    const office = await startOffice({ demo: false, onChange: () => {} })
    const snap = office.snapshot()
    expect(snap.tasks.map((t) => t.title)).toEqual(['Post about launch week'])
    expect(snap.agents).toHaveLength(8)
    expect(snap.settings.hasApiKey).toBe(true)
    expect(snap.notes).toEqual([])
    expect(JSON.stringify(snap)).not.toContain('sk-ant-api03')
    expect(loadState().tasks).toHaveLength(1)
  })
})

describe('a sign-in whose page never opens', () => {
  it('fails straight away and leaves nothing waiting', async () => {
    const started = Date.now()
    await expect(
      requestAuthCode({
        authUrl: 'https://accounts.example.com/auth',
        clientId: 'abc',
        scopes: ['openid'],
        open: async () => {
          throw new Error('No browser here.')
        },
        // If the wait for the code were left running, the test run would hang on it and then fail unheard.
        timeoutMs: 400
      })
    ).rejects.toThrow('No browser here.')
    expect(Date.now() - started).toBeLessThan(300)
    await new Promise((done) => setTimeout(done, 600))
  })
})
