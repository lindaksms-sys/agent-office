import { describe, expect, it, vi } from 'vitest'
import { latestVersion, UpdateWatch } from '../src/main/updates'
import { isNewer, parseVersion } from '../src/shared/version'

const PAGE = 'https://github.com/lindaksms-sys/agent-office/releases'
const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }))

describe('version numbers', () => {
  it('reads plain versions with or without a v', () => {
    expect(parseVersion('v1.2.3')).toEqual([1, 2, 3])
    expect(parseVersion(' 0.10.0 ')).toEqual([0, 10, 0])
  })

  it("doesn't read anything else", () => {
    for (const odd of ['', 'latest', '1.2', '1.2.3.4', '1.2.3-beta.1', 'v1.2.x', '1.2.3\nv9.9.9']) expect(parseVersion(odd)).toBeNull()
  })

  it('compares number by number, not letter by letter', () => {
    expect(isNewer('0.10.0', '0.9.9')).toBe(true)
    expect(isNewer('v1.0.0', '0.99.99')).toBe(true)
    expect(isNewer('0.1.1', '0.1.0')).toBe(true)
    expect(isNewer('0.1.0', '0.1.0')).toBe(false)
    expect(isNewer('0.1.0', '0.2.0')).toBe(false)
    expect(isNewer('nonsense', '0.1.0')).toBe(false)
    expect(isNewer('0.2.0', 'nonsense')).toBe(false)
  })
})

describe('looking for a newer version', () => {
  it('finds one and points at its page', async () => {
    const fetcher = answer({ tag_name: 'v0.2.0', html_url: `${PAGE}/tag/v0.2.0` })
    expect(await latestVersion('0.1.0', fetcher)).toEqual({ version: '0.2.0', url: `${PAGE}/tag/v0.2.0` })
  })

  it('asks GitHub the same thing for everyone, with nothing about the user', async () => {
    const fetcher = answer({ tag_name: 'v0.2.0', html_url: `${PAGE}/tag/v0.2.0` })
    await latestVersion('0.1.0', fetcher)
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, { headers: Record<string, string> }]
    expect(url).toBe('https://api.github.com/repos/lindaksms-sys/agent-office/releases/latest')
    expect(Object.keys(init.headers).sort()).toEqual(['Accept', 'User-Agent'])
    expect(init.headers['User-Agent']).toBe('agent-office')
  })

  it('says nothing when this is already the newest, or newer', async () => {
    expect(await latestVersion('0.2.0', answer({ tag_name: 'v0.2.0', html_url: `${PAGE}/tag/v0.2.0` }))).toBeNull()
    expect(await latestVersion('0.3.0', answer({ tag_name: 'v0.2.0', html_url: `${PAGE}/tag/v0.2.0` }))).toBeNull()
  })

  it("doesn't offer drafts or test versions", async () => {
    expect(await latestVersion('0.1.0', answer({ tag_name: 'v0.2.0', draft: true }))).toBeNull()
    expect(await latestVersion('0.1.0', answer({ tag_name: 'v0.2.0', prerelease: true }))).toBeNull()
    expect(await latestVersion('0.1.0', answer({ tag_name: 'v0.2.0-beta.1' }))).toBeNull()
  })

  it("never sends anyone anywhere but this project's releases page", async () => {
    for (const elsewhere of ['https://example.com/get', 'https://github.com/someone-else/agent-office/releases/tag/v9', `${PAGE}-fake/x`, 'file:///etc/passwd', 42, undefined]) {
      expect((await latestVersion('0.1.0', answer({ tag_name: 'v0.2.0', html_url: elsewhere })))?.url).toBe(PAGE)
    }
  })

  it('treats any trouble as nothing new', async () => {
    expect(await latestVersion('0.1.0', answer({ message: 'Not Found' }, false))).toBeNull()
    expect(await latestVersion('0.1.0', answer(null))).toBeNull()
    expect(await latestVersion('0.1.0', answer('<html>'))).toBeNull()
    expect(await latestVersion('0.1.0', vi.fn(async () => { throw new Error('offline') }))).toBeNull()
  })
})

describe('how often it looks', () => {
  const found = { tag_name: 'v0.2.0', html_url: `${PAGE}/tag/v0.2.0` }

  it("doesn't ask again for a few hours unless the user asks", async () => {
    let now = 0
    const fetcher = answer(found)
    const watch = new UpdateWatch('0.1.0', fetcher, () => now)
    expect((await watch.check())?.version).toBe('0.2.0')
    expect((await watch.check())?.version).toBe('0.2.0')
    expect(fetcher).toHaveBeenCalledTimes(1)

    await watch.check(true)
    expect(fetcher).toHaveBeenCalledTimes(2)

    now += 7 * 60 * 60_000
    await watch.check()
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('asks once when two parts of the window ask at the same moment', async () => {
    const fetcher = answer(found)
    const watch = new UpdateWatch('0.1.0', fetcher, () => 0)
    await Promise.all([watch.check(), watch.check(true), watch.check()])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
