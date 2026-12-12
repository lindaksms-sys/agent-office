import { describe, expect, it } from 'vitest'
import { getAgent } from '../src/shared/agents'
import { answerTool, systemFor, toolSpecs } from '../src/main/agent-tools'
import { connectGithub, listFiles, listRepos, readFile, readReadme, recentCommits } from '../src/main/connections/github'
import type { RunCallbacks } from '../src/main/runner'
import { fileText, findRepo, hideTokens, isSecretFile, repoText, summariseCommit, summariseRepo, type GithubRepo } from '../src/shared/github'
import { cleanProject, projectText } from '../src/shared/projects'
import type { Project } from '../src/shared/types'

const TOKEN = 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz'
const account = { token: TOKEN, login: 'octo' }

const rawRepo = (over: Record<string, unknown> = {}) => ({
  full_name: 'octo/booking-bot',
  name: 'booking-bot',
  description: 'Books salon appointments over WhatsApp',
  private: true,
  language: 'TypeScript',
  topics: ['whatsapp', 'n8n'],
  default_branch: 'main',
  pushed_at: '2026-12-10T08:00:00Z',
  html_url: 'https://github.com/octo/booking-bot',
  homepage: '',
  archived: false,
  owner: { login: 'octo', email: 'never@example.com' },
  ...over
})

const repo = (over: Record<string, unknown> = {}): GithubRepo => summariseRepo(rawRepo(over))!

/** A stand-in GitHub that records every request and answers by path. */
function fakeGithub(routes: Record<string, { status?: number; body: unknown; raw?: boolean }>) {
  const asked: { method: string; url: URL; auth: string; accept: string }[] = []
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const headers = (init?.headers ?? {}) as Record<string, string>
    asked.push({ method: init?.method ?? 'GET', url, auth: headers.Authorization, accept: headers.Accept })
    const route = routes[url.pathname]
    if (!route) return new Response('{"message":"Not Found"}', { status: 404 })
    const body = typeof route.body === 'string' ? route.body : JSON.stringify(route.body)
    return new Response(body, { status: route.status ?? 200 })
  }) as typeof fetch
  return { fetchImpl, asked }
}

describe('what agents see of a repo', () => {
  it('keeps the useful parts and nothing about people', () => {
    const r = repo()
    expect(r).toMatchObject({ fullName: 'octo/booking-bot', private: true, language: 'TypeScript', defaultBranch: 'main' })
    expect(JSON.stringify(r)).not.toContain('never@example.com')
    expect(summariseRepo({ name: 'x' })).toBeNull()
  })

  it('takes only the first line of a commit message and its day, never who made it', () => {
    const c = summariseCommit({ commit: { message: 'Add reminders\n\nLonger story', author: { name: 'Octo', email: 'o@example.com', date: '2026-12-01T00:00:00Z' } } })
    expect(c).toEqual({ message: 'Add reminders', date: '2026-12-01T00:00:00Z' })
    expect(JSON.stringify(c)).not.toContain('o@example.com')
  })

  it('hides anything that is certainly a key or token', () => {
    expect(hideTokens(`token ${TOKEN} here`)).toBe('token [hidden] here')
    expect(hideTokens('key AKIAABCDEFGHIJKLMNOP done')).toBe('key [hidden] done')
    expect(hideTokens('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----')).toBe('[hidden]')
    expect(hideTokens('Set your API key in the settings')).toBe('Set your API key in the settings')
  })

  it("won't open files where keys and settings are kept", () => {
    for (const p of ['.env', 'app/.env.local', 'certs/server.pem', '.ssh/id_rsa', 'config/credentials.json', '.npmrc', 'gcp-service-account.json']) {
      expect(isSecretFile(p)).toBe(true)
    }
    for (const p of ['README.md', 'src/env.ts', 'docs/secrets-handling.md']) expect(isSecretFile(p)).toBe(false)
  })

  it('tells agents never to quote a private repo, and leaves its link out', () => {
    const text = repoText(repo(), '# Booking bot\nIt books.', { paths: ['src/index.ts'], more: false }, [{ message: 'Add reminders', date: '2026-12-01T00:00:00Z' }])
    expect(text).toContain('PRIVATE')
    expect(text).toContain('never quote its code')
    expect(text).not.toContain('https://github.com/octo/booking-bot')
    expect(text).toContain('2026-12-01: Add reminders')
    expect(text).toContain('src/index.ts')
    const open = repoText(repo({ private: false }), '', null, null)
    expect(open).toContain('https://github.com/octo/booking-bot')
    expect(open).toContain('has no README')
    expect(fileText(repo(), 'src/a.ts', `const k = "${TOKEN}"`)).not.toContain(TOKEN)
  })

  it('finds a repo by owner/name, name, link or part of the name', () => {
    const repos = [repo(), repo({ full_name: 'octo/site', name: 'site' })]
    expect(findRepo(repos, 'octo/site')?.name).toBe('site')
    expect(findRepo(repos, 'Booking-Bot')?.name).toBe('booking-bot')
    expect(findRepo(repos, 'https://github.com/octo/site.git')?.name).toBe('site')
    expect(findRepo(repos, 'booking')?.name).toBe('booking-bot')
    expect(findRepo(repos, 'nothing')).toBeNull()
  })
})

describe('talking to GitHub', () => {
  it('only takes a fine-grained token, and checks it', async () => {
    const gh = fakeGithub({ '/user': { body: { login: 'octo' } } })
    expect(await connectGithub(` ${TOKEN} `, gh.fetchImpl)).toEqual(account)
    expect(gh.asked[0].auth).toBe(`Bearer ${TOKEN}`)
    await expect(connectGithub('ghp_abcdefghijklmnopqrstuvwxyz0123456789', gh.fetchImpl)).rejects.toThrow(/classic/)
    await expect(connectGithub('hello', gh.fetchImpl)).rejects.toThrow(/github_pat_/)
    await expect(connectGithub('', gh.fetchImpl)).rejects.toThrow(/Paste/)
    await expect(connectGithub(TOKEN, fakeGithub({ '/user': { status: 401, body: {} } }).fetchImpl)).rejects.toThrow(/didn't accept/)
  })

  it('lists every repo the token can see, page by page, newest push first', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => rawRepo({ full_name: `octo/r${i}`, name: `r${i}`, pushed_at: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}Z` }))
    let call = 0
    const fetchImpl = (async (input: string | URL) => {
      call++
      const page = new URL(String(input)).searchParams.get('page')
      return new Response(JSON.stringify(page === '1' ? page1 : [rawRepo()]), { status: 200 })
    }) as typeof fetch
    const repos = await listRepos(account, fetchImpl)
    expect(repos).toHaveLength(101)
    expect(call).toBe(2)
    expect(repos[0].fullName).toBe('octo/booking-bot')
  })

  it('reads the README, files and commits, and only ever with GET', async () => {
    const r = repo()
    const gh = fakeGithub({
      '/repos/octo/booking-bot/readme': { body: '# Booking bot' },
      '/repos/octo/booking-bot/git/trees/main': {
        body: {
          tree: [
            { path: 'src/index.ts', type: 'blob' },
            { path: 'src', type: 'tree' },
            { path: 'node_modules/x/index.js', type: 'blob' },
            { path: '.env', type: 'blob' }
          ],
          truncated: false
        }
      },
      '/repos/octo/booking-bot/commits': { body: [{ commit: { message: 'First', committer: { date: '2026-12-01T00:00:00Z' } } }] }
    })
    expect(await readReadme(account, r, gh.fetchImpl)).toBe('# Booking bot')
    expect(await listFiles(account, r, gh.fetchImpl)).toEqual({ paths: ['src/index.ts'], more: false })
    expect(await recentCommits(account, r, gh.fetchImpl)).toEqual([{ message: 'First', date: '2026-12-01T00:00:00Z' }])
    expect(gh.asked.every((a) => a.method === 'GET' && a.url.host === 'api.github.com')).toBe(true)
    expect(gh.asked[0].accept).toBe('application/vnd.github.raw+json')
  })

  it('treats a missing README or an empty repo as nothing to read', async () => {
    const gh = fakeGithub({ '/repos/octo/booking-bot/commits': { status: 409, body: {} } })
    expect(await readReadme(account, repo(), gh.fetchImpl)).toBe('')
    expect(await recentCommits(account, repo(), gh.fetchImpl)).toEqual([])
  })

  it('opens one text file, and refuses key files, folders, big files and binary', async () => {
    const file = (text: string, size = text.length) => ({ type: 'file', size, encoding: 'base64', content: Buffer.from(text).toString('base64') })
    const gh = fakeGithub({
      '/repos/octo/booking-bot/contents/src/index.ts': { body: file('export const hi = 1') },
      '/repos/octo/booking-bot/contents/src': { body: [{ path: 'src/index.ts' }] },
      '/repos/octo/booking-bot/contents/big.json': { body: file('{}', 500_000) },
      '/repos/octo/booking-bot/contents/logo.png': { body: file('\u0000PNG') }
    })
    const r = repo()
    expect(await readFile(account, r, 'src/index.ts', gh.fetchImpl)).toBe('export const hi = 1')
    expect(gh.asked[0].url.searchParams.get('ref')).toBe('main')
    await expect(readFile(account, r, '.env', gh.fetchImpl)).rejects.toThrow(/keys/)
    await expect(readFile(account, r, '../other/x', gh.fetchImpl)).rejects.toThrow(/path/)
    await expect(readFile(account, r, 'src', gh.fetchImpl)).rejects.toThrow(/folder/)
    await expect(readFile(account, r, 'big.json', gh.fetchImpl)).rejects.toThrow(/too big/)
    await expect(readFile(account, r, 'logo.png', gh.fetchImpl)).rejects.toThrow(/text/)
    await expect(readFile(account, r, 'missing.ts', gh.fetchImpl)).rejects.toThrow(/no file/)
    expect(gh.asked.every((a) => a.method === 'GET')).toBe(true)
  })
})

describe('agents and GitHub', () => {
  const social = getAgent('social')!

  it('only offers the GitHub tools when GitHub is connected', () => {
    expect(toolSpecs(social, false).map((t) => t.name)).not.toContain('list_github_repos')
    expect(toolSpecs(social, false, [], { github: true }).map((t) => t.name)).toEqual(
      expect.arrayContaining(['list_github_repos', 'read_github_repo', 'read_github_file'])
    )
    expect(systemFor(social, { searchLimit: 5, github: true }, false)).toContain('never quote its code')
    expect(systemFor(social, { searchLimit: 5 }, false)).not.toContain('GitHub')
  })

  it('answers the GitHub tools, and turns trouble into a message for the agent', async () => {
    const cb: RunCallbacks = {
      onStatus: () => {},
      onText: () => {},
      onApprovalRequest: () => 'a1',
      onSaveLead: () => ({ saved: true, total: 1 }),
      getLeads: () => [],
      github: {
        list: async () => '- octo/booking-bot',
        read: async (ref) => `repo ${ref}`,
        file: async (ref, path) => {
          if (path === '.env') throw new Error('not shared')
          return `${ref}:${path}`
        }
      }
    }
    expect(await answerTool(social, 'list_github_repos', {}, cb)).toEqual({ content: '- octo/booking-bot' })
    expect(await answerTool(social, 'read_github_repo', { repo: 'octo/booking-bot' }, cb)).toEqual({ content: 'repo octo/booking-bot' })
    expect(await answerTool(social, 'read_github_file', { repo: 'octo/booking-bot', path: 'a.ts' }, cb)).toEqual({ content: 'octo/booking-bot:a.ts' })
    expect(await answerTool(social, 'read_github_file', { repo: 'octo/booking-bot', path: '.env' }, cb)).toEqual({ isError: true, content: 'not shared' })
    expect((await answerTool(social, 'list_github_repos', {}, { ...cb, github: undefined })).isError).toBe(true)
  })

  it('links repos to a project and points agents at them', () => {
    const cleaned = cleanProject({ name: 'Bot', summary: 'A bot', brief: '', links: [], repos: [{ id: 'octo/booking-bot', private: true }, { id: 'not a repo' }] })
    expect('problem' in cleaned ? null : cleaned.repos).toEqual([{ id: 'octo/booking-bot', private: true }])
    const project: Project = {
      id: 'p1',
      name: 'Bot',
      summary: 'A bot',
      brief: '',
      links: [],
      shots: [],
      repos: [{ id: 'octo/booking-bot', private: true }],
      namePublicly: false,
      createdAt: 1,
      updatedAt: 1
    }
    expect(projectText(project, false, { github: true })).toContain('octo/booking-bot (private). Call read_github_repo')
    expect(projectText(project, false, {})).toContain("Never quote a private repo's code")
    expect(projectText(project, false, {})).not.toContain('read_github_repo')
  })
})
