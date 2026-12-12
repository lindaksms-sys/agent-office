import { describe, expect, it } from 'vitest'
import { SelfUpdate, type Updater } from '../src/main/self-update'
import type { UpdateNews } from '../src/shared/types'

function fake() {
  const listeners: Record<string, ((arg: never) => void)[]> = {}
  const calls: string[] = []
  const updater: Updater & { emit(event: string, arg: unknown): void } = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowPrerelease: true,
    on(event: string, listener: (arg: never) => void) {
      ;(listeners[event] ??= []).push(listener)
      return this
    },
    async checkForUpdates() {
      calls.push('check')
      return null
    },
    quitAndInstall(silent?: boolean, run?: boolean) {
      calls.push(`install ${silent} ${run}`)
    },
    emit(event, arg) {
      for (const l of listeners[event] ?? []) l(arg as never)
    }
  }
  return { updater, calls }
}

describe('SelfUpdate', () => {
  it('downloads quietly, installs on close and never offers test versions', () => {
    const { updater } = fake()
    new SelfUpdate(updater, () => {}, () => true)
    expect(updater).toMatchObject({ autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: false })
  })

  it('says when a version is downloading and when it is ready', async () => {
    const { updater, calls } = fake()
    const seen: (UpdateNews | null)[] = []
    const self = new SelfUpdate(updater, (n) => seen.push(n), () => true)
    await self.look()
    expect(calls).toEqual(['check'])
    expect(self.restart()).toBe(false)
    updater.emit('update-available', { version: '0.1.2' })
    expect(self.current()).toMatchObject({ version: '0.1.2', stage: 'downloading' })
    updater.emit('update-downloaded', { version: '0.1.2' })
    expect(seen.map((n) => n?.stage)).toEqual(['downloading', 'ready'])
    expect(self.current()?.url).toBe('https://github.com/lindaksms-sys/agent-office/releases/tag/v0.1.2')
    await self.look()
    expect(calls).toEqual(['check'])
    expect(self.restart()).toBe(true)
    expect(calls).toContain('install true true')
  })

  it('falls back to the plain link when the download goes wrong', () => {
    const { updater } = fake()
    const self = new SelfUpdate(updater, () => {}, () => true)
    updater.emit('update-available', { version: '0.1.2' })
    updater.emit('error', new Error('cut off'))
    expect(self.current()).toEqual({ version: '0.1.2', url: 'https://github.com/lindaksms-sys/agent-office/releases/tag/v0.1.2' })
    expect(self.restart()).toBe(false)
  })

  it("doesn't look while the user has turned looking off", async () => {
    const { updater, calls } = fake()
    const self = new SelfUpdate(updater, () => {}, () => false)
    await self.look()
    expect(calls).toEqual([])
  })
})
