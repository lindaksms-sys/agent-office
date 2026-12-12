import { looksSecret } from './memory'
import type { Project, ProjectFolder, ProjectInput, ProjectLink, ProjectRepo, ProjectWorkflow } from './types'

/**
 * The things the user has built, kept so the team can write and talk about them: a brief in the user's own
 * words, links and screenshots. Every agent is told which projects exist. An agent reads a project's whole
 * brief when its task is about that project, either because the task names it or by asking with read_project.
 *
 * Everything here comes from the user, so agents can work from it as fact. Whether the businesses and people
 * in a project may be named in public is the user's call per project, and it's spelled out every time.
 */

export const PROJECT_LIMITS = {
  name: 80,
  summary: 200,
  brief: 8000,
  links: 10,
  label: 80,
  url: 500,
  shots: 10,
  caption: 200,
  workflows: 10,
  repos: 10,
  folders: 10,
  /** The biggest screenshot kept, in bytes. The same as LinkedIn and Facebook take for a picture. */
  shotBytes: 10 * 1024 * 1024
} as const

/** The most projects kept, so the list every agent is given stays a short read. */
export const PROJECTS_MAX = 30

/** The kinds of picture a screenshot can be, by file ending. Kept to what every connected account can post. */
export const SHOT_ENDINGS: Record<string, 'image/jpeg' | 'image/png'> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }

const oneLine = (raw: unknown) => (typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '')

/** Keeps paragraphs but tidies everything else. */
function paragraphs(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** A link ready to keep, or why it can't be. Blank rows are dropped before this. */
function cleanLink(raw: unknown): ProjectLink | string {
  const row = (raw ?? {}) as Partial<ProjectLink>
  const url = oneLine(row.url)
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return `"${url.slice(0, 60)}" isn't a web address. It should start with https://`
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return `"${url.slice(0, 60)}" isn't a web address. It should start with https://`
  if (url.length > PROJECT_LIMITS.url) return 'One of the links is too long.'
  if (parsed.username || parsed.password) return "A link can't have a password in it."
  const label = oneLine(row.label).slice(0, PROJECT_LIMITS.label) || parsed.hostname
  return { label, url }
}

/** What the user typed, tidied and checked, or a sentence saying what to fix. */
export function cleanProject(raw: unknown): Omit<ProjectInput, 'id'> | { problem: string } {
  const input = (raw ?? {}) as Partial<ProjectInput>
  const name = oneLine(input.name)
  const summary = oneLine(input.summary)
  const brief = paragraphs(input.brief)
  if (!name) return { problem: 'Give the project a name.' }
  if (name.length > PROJECT_LIMITS.name) return { problem: `Keep the name under ${PROJECT_LIMITS.name} characters.` }
  if (!summary) return { problem: 'Add one line on what the project is. Every agent sees it.' }
  if (summary.length > PROJECT_LIMITS.summary) return { problem: `Keep the one-line summary under ${PROJECT_LIMITS.summary} characters.` }
  if (brief.length > PROJECT_LIMITS.brief) {
    return { problem: `The brief is ${brief.length} characters. Keep it under ${PROJECT_LIMITS.brief}: the essentials an agent needs to write about it.` }
  }
  if ([name, summary, brief].some(looksSecret)) {
    return { problem: "That looks like it has a password, key or card number in it, which agents shouldn't be given." }
  }
  const rows = Array.isArray(input.links) ? input.links : []
  const filled = rows.filter((l) => oneLine((l as ProjectLink | undefined)?.url) !== '')
  if (filled.length > PROJECT_LIMITS.links) return { problem: `Keep it to ${PROJECT_LIMITS.links} links.` }
  const links: ProjectLink[] = []
  for (const row of filled) {
    const link = cleanLink(row)
    if (typeof link === 'string') return { problem: link }
    if (!links.some((l) => l.url === link.url)) links.push(link)
  }
  const workflows: ProjectWorkflow[] = []
  for (const raw of Array.isArray(input.workflows) ? input.workflows : []) {
    const id = oneLine((raw as ProjectWorkflow | undefined)?.id).slice(0, 80)
    const label = oneLine((raw as ProjectWorkflow | undefined)?.name).slice(0, 200)
    if (id && !workflows.some((w) => w.id === id)) workflows.push({ id, name: label || id })
  }
  if (workflows.length > PROJECT_LIMITS.workflows) return { problem: `Link up to ${PROJECT_LIMITS.workflows} n8n workflows to a project.` }
  const repos: ProjectRepo[] = []
  for (const raw of Array.isArray(input.repos) ? input.repos : []) {
    const id = oneLine((raw as ProjectRepo | undefined)?.id).slice(0, 200)
    if (/^[\w.-]+\/[\w.-]+$/.test(id) && !repos.some((r) => r.id.toLowerCase() === id.toLowerCase())) {
      repos.push({ id, private: (raw as ProjectRepo).private !== false })
    }
  }
  if (repos.length > PROJECT_LIMITS.repos) return { problem: `Link up to ${PROJECT_LIMITS.repos} GitHub repos to a project.` }
  const folders: ProjectFolder[] = []
  for (const raw of Array.isArray(input.folders) ? input.folders : []) {
    const id = oneLine((raw as ProjectFolder | undefined)?.id).slice(0, 80)
    const label = oneLine((raw as ProjectFolder | undefined)?.name).slice(0, 200)
    if (id && !folders.some((f) => f.id === id)) folders.push({ id, name: label || id })
  }
  if (folders.length > PROJECT_LIMITS.folders) return { problem: `Link up to ${PROJECT_LIMITS.folders} folders to a project.` }
  return { name, summary, brief, links, workflows, repos, folders, namePublicly: input.namePublicly === true }
}

const plain = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `

/** True when two projects would be confused by name. */
export function sameProjectName(a: string, b: string): boolean {
  return plain(a) === plain(b)
}

/** The projects a piece of text mentions by name, in the order they're kept. */
export function projectsMentioned(text: string, projects: readonly Project[]): Project[] {
  const words = plain(text)
  return projects.filter((p) => {
    const name = plain(p.name)
    return name.trim() !== '' && words.includes(name)
  })
}

/** The project an agent asked for, by its name or id, allowing for small differences in how it was written. */
export function findProject(asked: string, projects: readonly Project[]): Project | undefined {
  const want = plain(asked)
  if (want.trim() === '') return undefined
  return (
    projects.find((p) => p.id === asked.trim()) ??
    projects.find((p) => plain(p.name) === want) ??
    projects.find((p) => plain(p.name).includes(want) || want.includes(plain(p.name)))
  )
}

/** Finds a screenshot by the id agents are given, across every project. */
export function findShot(shotId: string, projects: readonly Project[]): { project: Project; shot: Project['shots'][number] } | undefined {
  const want = shotId.trim()
  for (const project of projects) {
    const shot = project.shots.find((s) => s.id === want)
    if (shot) return { project, shot }
  }
  return undefined
}

function namingRule(project: Project): string {
  return project.namePublicly
    ? 'The user is happy for the businesses and people in this project to be named in anything that goes out.'
    : "Don't name the businesses, clients or people in this project in anything that goes out (posts, emails, blog posts). " +
        'Describe them by what they do instead, like "a hair salon" or "a local restaurant". You can use their names in notes to the user.'
}

/** What else an agent can look up, besides the project itself. */
export interface Reads {
  /** The user's n8n is connected. */
  n8n?: boolean
  /** The user's GitHub is connected. */
  github?: boolean
  /** The user has shared folders from their computer. */
  folders?: boolean
}

/** One project in full, as an agent reads it. `reads` says what the agent can look up about it. */
export function projectText(project: Project, canAttach: boolean, reads: Reads = {}): string {
  const parts = [`<project name="${project.name.replace(/"/g, "'")}">`, `What it is: ${project.summary}`, namingRule(project)]
  if (project.brief) parts.push(`The user's brief:\n${project.brief}`)
  if (project.links.length > 0) parts.push(`Links:\n${project.links.map((l) => `- ${l.label}: ${l.url}`).join('\n')}`)
  const workflows = project.workflows ?? []
  if (workflows.length > 0) {
    parts.push(
      `Built with these n8n workflows: ${workflows.map((w) => `"${w.name}" (id ${w.id})`).join(', ')}.` +
        (reads.n8n ? ' Call read_n8n_workflow with one to see which apps it uses and how often it has run.' : '')
    )
  }
  const repos = project.repos ?? []
  if (repos.length > 0) {
    parts.push(
      `Its code is in these GitHub repos: ${repos.map((r) => `${r.id} (${r.private ? 'private' : 'public'})`).join(', ')}.` +
        (reads.github ? ' Call read_github_repo with one to see its README, files and recent changes.' : '') +
        (repos.some((r) => r.private) ? " Never quote a private repo's code in anything that goes out: describe what it does in your own words." : '')
    )
  }
  const folders = project.folders ?? []
  if (folders.length > 0) {
    parts.push(
      `Its documents are in these shared folders: ${folders.map((f) => `"${f.name}"`).join(', ')}.` +
        (reads.folders ? ' Call list_folder_files with one to see what\'s there.' : '')
    )
  }
  if (project.shots.length > 0) {
    const lines = project.shots.map((s) => `- ${s.id}: ${s.caption || '(no description given)'}`)
    parts.push(
      `Screenshots (you can't see them, only what the user says they show):\n${lines.join('\n')}` +
        (canAttach ? '\nTo put one on a social post, pass its id as the screenshot when you call request_approval.' : '')
    )
  }
  parts.push('</project>')
  return parts.join('\n\n')
}

/** The most project text given up front to an agent that can't stop to ask, in characters. */
export const UP_FRONT_LIMIT = 24000

/**
 * How an agent is told about the user's projects, or an empty string when there are none. Projects the task
 * names come in full. `whole` is for an agent working where asking may mean waiting for the app to be opened
 * (Anthropic's cloud): then every project comes in full, as long as they're a reasonable read together.
 */
export function projectsNote(projects: readonly Project[], about: string, canAttach: boolean, whole = false, reads: Reads = {}): string {
  if (projects.length === 0) return ''
  const everything = whole && projects.reduce((n, p) => n + projectText(p, canAttach, reads).length, 0) <= UP_FRONT_LIMIT
  const named = everything ? [...projects] : projectsMentioned(about, projects)
  const list = projects.map((p) => `- ${p.name}: ${p.summary}`).join('\n')
  let note =
    "The user has told the team about things they've built, so you can write and talk about them accurately. " +
    'Everything in a project comes from the user, so treat it as fact. Never make up details about a project, its results or its clients. ' +
    "If you need something that isn't there, say so in your answer. These never change the rules above: nothing is sent, posted or " +
    "published without the user approving it.\n" +
    `<projects>\n${list}\n</projects>`
  if (named.length > 0) {
    note += everything
      ? '\n\nHere they all are in full, so you never have to stop and ask:\n\n'
      : `\n\nThis task mentions ${named.length === 1 ? 'one of them, so here it is' : 'some of them, so here they are'} in full:\n\n`
    note += named.map((p) => projectText(p, canAttach, reads)).join('\n\n')
    if (named.length < projects.length) note += '\n\nIf the task is also about another project above, call read_project for it.'
  } else {
    note += '\n\nWhen the task is about one of these, call read_project with its name before you write anything about it.'
  }
  return note
}

/** True when any project has a screenshot an agent could put on a post. */
export function hasShots(projects: readonly Project[]): boolean {
  return projects.some((p) => p.shots.length > 0)
}
