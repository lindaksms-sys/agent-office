/**
 * Reading the user's GitHub, so agents can write about what the user has built. Strictly read-only: the app
 * only ever asks GitHub for the list of repos the user's token can see, a repo's description, README, list of
 * files and recent commit messages, and one file at a time when a task needs it. It never writes anything:
 * no commits, issues, comments or pull requests.
 *
 * Most of the user's repos are private, so agents are told to describe what a private repo does in their own
 * words and never quote its code in anything that goes out.
 */

/** What agents are told about one repo. */
export interface GithubRepo {
  /** owner/name, e.g. octo/booking-bot. Agents name a repo by it. */
  fullName: string
  name: string
  description: string
  private: boolean
  /** The main language GitHub found, e.g. TypeScript. Empty when it found none. */
  language: string
  topics: string[]
  defaultBranch: string
  /** When something was last pushed to it. */
  pushedAt: string
  url: string
  /** Its home page, when the repo has one set. */
  homepage: string
  archived: boolean
}

/** One commit as agents see it: the first line of its message and the day. Never who made it or their email. */
export interface GithubCommit {
  message: string
  date: string
}

export const GITHUB_LIMITS = {
  /** The most of a README passed on, in characters. */
  readme: 6000,
  /** The most file paths listed for one repo. */
  files: 300,
  commits: 10,
  /** The biggest file an agent may open, in bytes. */
  fileBytes: 200 * 1024,
  /** The most of a file passed on, in characters. */
  fileChars: 20000
} as const

/** Things that are certainly keys or tokens, wherever they turn up. They're hidden before anything is passed on. */
const TOKENS: RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|rk)_live_[A-Za-z0-9]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g
]

/** The text with anything that's certainly a key or token replaced by [hidden]. */
export function hideTokens(text: string): string {
  return TOKENS.reduce((t, pattern) => t.replace(pattern, '[hidden]'), text)
}

/** Files that hold keys and settings rather than anything worth writing about. Agents can't open them. */
const SECRET_FILES: RegExp[] = [
  /(^|\/)\.env(\..*)?$/i,
  /\.(pem|key|p12|pfx|keystore|jks|der|crt|cer|kdbx|ovpn)$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /(^|\/)\.(npmrc|pypirc|netrc|git-credentials|htpasswd)$/i,
  /(^|\/)(credentials|secrets?)(\.[a-z]+)?$/i,
  /(^|\/)\.aws\//i,
  /(^|\/)\.ssh\//i,
  /service[-_]?account.*\.json$/i
]

/** True for a file agents may not open, because it's where keys and passwords are kept. */
export function isSecretFile(path: string): boolean {
  return SECRET_FILES.some((pattern) => pattern.test(path))
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** A repo as GitHub sends it, boiled down to what agents may see. Null for anything that isn't one. */
export function summariseRepo(raw: unknown): GithubRepo | null {
  const r = (raw ?? {}) as Record<string, unknown>
  const fullName = str(r.full_name)
  const name = str(r.name)
  if (!fullName || !name || !fullName.includes('/')) return null
  return {
    fullName,
    name,
    description: hideTokens(str(r.description)).slice(0, 400),
    private: r.private === true,
    language: str(r.language),
    topics: Array.isArray(r.topics) ? r.topics.filter((t): t is string => typeof t === 'string').slice(0, 20) : [],
    defaultBranch: str(r.default_branch) || 'main',
    pushedAt: str(r.pushed_at),
    url: str(r.html_url),
    homepage: str(r.homepage),
    archived: r.archived === true
  }
}

/** The first line of a commit message as GitHub sends it, with the day. Null for anything else. */
export function summariseCommit(raw: unknown): GithubCommit | null {
  const c = ((raw ?? {}) as Record<string, unknown>).commit as Record<string, unknown> | undefined
  const message = hideTokens(str(c?.message).split('\n')[0]).slice(0, 200)
  if (!message) return null
  const date = str((c?.committer as Record<string, unknown> | undefined)?.date) || str((c?.author as Record<string, unknown> | undefined)?.date)
  return { message, date }
}

const day = (iso: string) => (iso ? iso.slice(0, 10) : 'unknown')

/** The list of repos as an agent reads it. */
export function reposList(repos: readonly GithubRepo[]): string {
  if (repos.length === 0) return 'The GitHub token the user gave can see no repos.'
  return repos
    .map(
      (r) =>
        `- ${r.fullName} (${r.private ? 'private' : 'public'}${r.archived ? ', archived' : ''}${r.language ? `, ${r.language}` : ''}, last pushed ${day(r.pushedAt)})` +
        (r.description ? `: ${r.description}` : '')
    )
    .join('\n')
}

/** The rule an agent follows about a repo's code, depending on whether the repo is private. */
export function codeRule(repo: GithubRepo): string {
  return repo.private
    ? 'This repo is PRIVATE. Describe what it does and how it helps in your own words, but never quote its code, file contents, ' +
        'file names or commit messages in anything that goes out (posts, emails, blog posts). You can quote them in notes to the user.'
    : 'This repo is public, so you may link to it and quote its README.'
}

/** One repo in full, as an agent reads it. */
export function repoText(repo: GithubRepo, readme: string | null, files: { paths: string[]; more: boolean } | null, commits: GithubCommit[] | null): string {
  const parts = [
    `GitHub repo ${repo.fullName} (${repo.private ? 'private' : 'public'}${repo.archived ? ', archived' : ''}), last pushed ${day(repo.pushedAt)}.`,
    codeRule(repo)
  ]
  if (repo.description) parts.push(`Description: ${repo.description}`)
  const facts = [repo.language && `main language ${repo.language}`, repo.topics.length > 0 && `topics ${repo.topics.join(', ')}`].filter(Boolean)
  if (facts.length > 0) parts.push(`${facts.join('; ')}.`)
  if (!repo.private) parts.push(`Link: ${repo.url}`)
  if (repo.homepage) parts.push(`Its home page: ${repo.homepage}`)
  if (readme === null) parts.push("The README couldn't be read just now.")
  else if (!readme.trim()) parts.push('It has no README.')
  else {
    const cut = readme.length > GITHUB_LIMITS.readme
    parts.push(`README${cut ? ' (the start of it)' : ''}:\n${hideTokens(readme.slice(0, GITHUB_LIMITS.readme))}`)
  }
  if (commits && commits.length > 0) {
    parts.push(`Most recent commits, newest first:\n${commits.map((c) => `- ${day(c.date)}: ${c.message}`).join('\n')}`)
  }
  if (files && files.paths.length > 0) {
    parts.push(
      `Files${files.more ? ` (the first ${files.paths.length})` : ''}:\n${files.paths.join('\n')}\n` +
        'Call read_github_file with one of these paths if you need to see what it says.'
    )
  }
  return parts.join('\n\n')
}

/** One file, as an agent reads it. */
export function fileText(repo: GithubRepo, path: string, content: string): string {
  const cut = content.length > GITHUB_LIMITS.fileChars
  return [
    `File ${path} in ${repo.fullName}${cut ? ` (the first ${GITHUB_LIMITS.fileChars} characters)` : ''}.`,
    codeRule(repo),
    '<file>',
    hideTokens(content.slice(0, GITHUB_LIMITS.fileChars)),
    '</file>'
  ].join('\n')
}

/** The repo an agent means: by owner/name first, then by name, then by part of the name. */
export function findRepo(repos: readonly GithubRepo[], ref: string): GithubRepo | null {
  const want = ref.trim().toLowerCase().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '')
  if (!want) return null
  return (
    repos.find((r) => r.fullName.toLowerCase() === want) ??
    repos.find((r) => r.name.toLowerCase() === want) ??
    repos.find((r) => r.fullName.toLowerCase().includes(want)) ??
    null
  )
}
