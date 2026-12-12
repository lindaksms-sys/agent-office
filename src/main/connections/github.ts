import { GITHUB_LIMITS, isSecretFile, summariseCommit, summariseRepo, type GithubCommit, type GithubRepo } from '@shared/github'
import { readJson, type Fetch } from './meta'

/**
 * The user's own GitHub, read with a fine-grained token they made with read-only access to the repos they
 * chose. Only GET requests are ever made: the token's owner, the list of repos, a repo's README, its list of
 * files, its recent commits and one file at a time. Nothing on GitHub is ever changed.
 */

export interface GithubAccount {
  token: string
  /** The GitHub user name the token belongs to, shown on the card. */
  login: string
}

const API = 'https://api.github.com'
const PAGE = 100
/** The most repos read, so a huge account can't make an agent wait for ever. */
const MAX_REPOS = 300
/** Folders full of things nobody wrote by hand, left out of a repo's list of files. */
const NOISE = /(^|\/)(node_modules|vendor|dist|build|out|\.next|\.git|coverage|__pycache__|\.venv|venv)\//

type Accept = 'json' | 'raw'

async function get(fetchImpl: Fetch, account: { token: string }, path: string, accept: Accept = 'json', missingOk = false): Promise<Response | null> {
  let res: Response
  try {
    res = await fetchImpl(`${API}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${account.token}`,
        Accept: accept === 'raw' ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Agent-Office'
      },
      signal: AbortSignal.timeout(20_000)
    })
  } catch {
    throw new Error("Couldn't reach GitHub. Check your internet connection.")
  }
  if (res.status === 401) throw new Error("GitHub didn't accept the token. It may have run out or been deleted: make a new one and connect again.")
  if (res.status === 403 || res.status === 429) {
    if (res.headers.get('x-ratelimit-remaining') === '0') throw new Error('GitHub says too many requests were made. Try again in an hour.')
    throw new Error("The GitHub token isn't allowed to read that. Check the repo is one you chose for the token, with Contents set to Read-only.")
  }
  if (res.status === 404 || res.status === 409) {
    // 409 is an empty repo, which has no files or commits yet.
    if (missingOk) return null
    throw new Error("GitHub couldn't find that, or the token can't see it.")
  }
  if (!res.ok) throw new Error(`GitHub answered with an error (${res.status}). Try again in a minute.`)
  return res
}

/** Checks the token works and can't be a classic one, and gives back what to keep. Throws with words for the user. */
export async function connectGithub(token: string, fetchImpl: Fetch = fetch): Promise<GithubAccount> {
  const clean = token.trim()
  if (!clean) throw new Error('Paste the token you made on GitHub.')
  if (/^gh[pousr]_/.test(clean)) {
    throw new Error(
      "That's a classic GitHub token, which can't be limited to reading. Make a fine-grained token instead: the guide shows how. It starts with github_pat_."
    )
  }
  if (!clean.startsWith('github_pat_')) throw new Error("That doesn't look like a GitHub token. A fine-grained token starts with github_pat_.")
  const res = (await get(fetchImpl, { token: clean }, '/user'))!
  const body = await readJson(res)
  const login = typeof body.login === 'string' ? body.login : ''
  if (!login) throw new Error("GitHub answered, but didn't say whose token it is. Try again in a minute.")
  return { token: clean, login }
}

/** Every repo the token can see, most recently pushed first. */
export async function listRepos(account: GithubAccount, fetchImpl: Fetch = fetch): Promise<GithubRepo[]> {
  const found: GithubRepo[] = []
  for (let page = 1; found.length < MAX_REPOS; page++) {
    const res = (await get(fetchImpl, account, `/user/repos?per_page=${PAGE}&page=${page}&sort=pushed`))!
    const body = (await res.json().catch(() => [])) as unknown
    const rows = Array.isArray(body) ? body : []
    for (const raw of rows) {
      const repo = summariseRepo(raw)
      if (repo && !found.some((r) => r.fullName === repo.fullName)) found.push(repo)
    }
    if (rows.length < PAGE) break
  }
  return found.slice(0, MAX_REPOS).sort((a, b) => b.pushedAt.localeCompare(a.pushedAt))
}

const repoPath = (repo: GithubRepo) => `/repos/${repo.fullName.split('/').map(encodeURIComponent).join('/')}`

/** The README as plain text, empty when there's none. */
export async function readReadme(account: GithubAccount, repo: GithubRepo, fetchImpl: Fetch = fetch): Promise<string> {
  const res = await get(fetchImpl, account, `${repoPath(repo)}/readme`, 'raw', true)
  return res ? await res.text() : ''
}

/** The paths of the repo's files on its main branch, leaving out generated folders and key files. */
export async function listFiles(account: GithubAccount, repo: GithubRepo, fetchImpl: Fetch = fetch): Promise<{ paths: string[]; more: boolean }> {
  const res = await get(fetchImpl, account, `${repoPath(repo)}/git/trees/${encodeURIComponent(repo.defaultBranch)}?recursive=1`, 'json', true)
  if (!res) return { paths: [], more: false }
  const body = await readJson(res)
  const tree = Array.isArray(body.tree) ? (body.tree as Record<string, unknown>[]) : []
  const paths = tree
    .filter((t) => t?.type === 'blob' && typeof t.path === 'string')
    .map((t) => t.path as string)
    .filter((p) => !NOISE.test(p) && !isSecretFile(p))
  return { paths: paths.slice(0, GITHUB_LIMITS.files), more: paths.length > GITHUB_LIMITS.files || body.truncated === true }
}

/** The latest commits on the main branch: first line of each message and the day only. */
export async function recentCommits(account: GithubAccount, repo: GithubRepo, fetchImpl: Fetch = fetch): Promise<GithubCommit[]> {
  const res = await get(fetchImpl, account, `${repoPath(repo)}/commits?per_page=${GITHUB_LIMITS.commits}`, 'json', true)
  if (!res) return []
  const body = (await res.json().catch(() => [])) as unknown
  return (Array.isArray(body) ? body : []).map(summariseCommit).filter((c): c is GithubCommit => !!c)
}

/** One text file from the repo's main branch. Throws with words for the agent when it can't or mustn't be read. */
export async function readFile(account: GithubAccount, repo: GithubRepo, path: string, fetchImpl: Fetch = fetch): Promise<string> {
  const clean = path.trim().replace(/^\/+/, '')
  if (!clean || clean.split('/').some((part) => part === '..' || part === '')) throw new Error('Give the file\'s path as read_github_repo lists it.')
  if (isSecretFile(clean)) throw new Error("That file is where keys and settings are kept, so it isn't shared.")
  const at = `${repoPath(repo)}/contents/${clean.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(repo.defaultBranch)}`
  const res = await get(fetchImpl, account, at, 'json', true)
  if (!res) throw new Error(`There's no file ${clean} in ${repo.fullName}. Call read_github_repo to see its files.`)
  const body = (await res.json().catch(() => ({}))) as unknown
  if (Array.isArray(body)) throw new Error(`${clean} is a folder. Call read_github_repo to see the files in it.`)
  const file = body as Record<string, unknown>
  if (file.type !== 'file') throw new Error(`${clean} isn't a file that can be read.`)
  if (typeof file.size === 'number' && file.size > GITHUB_LIMITS.fileBytes) {
    throw new Error(`${clean} is too big to read (over ${GITHUB_LIMITS.fileBytes / 1024} KB).`)
  }
  if (file.encoding !== 'base64' || typeof file.content !== 'string') throw new Error(`${clean} couldn't be read as text.`)
  const text = Buffer.from(file.content, 'base64').toString('utf8')
  if (text.includes('\u0000')) throw new Error(`${clean} isn't a text file, so there's nothing to read in it.`)
  return text
}
