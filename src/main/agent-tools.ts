import { cleanDesign, DESIGN_BRIEF } from '@shared/design'
import { deliveryTarget } from '@shared/delivery'
import { cleanLead, leadsForAgent } from '@shared/leads'
import { takesMedia } from '@shared/media'
import { MEMORY_BRIEF, memoryNote } from '@shared/memory'
import { findProject, findShot, hasShots, projectsNote, projectText, type Reads } from '@shared/projects'
import { foldersBrief } from '@shared/folders'
import { BATCH_BRIEF, cleanBatch, clockTime } from '@shared/batches'
import { DEFAULT_SEARCH_LIMIT, type AgentDefinition, type EditedPiece, type Project, type Settings, type SharedFolder, type TeamNote } from '@shared/types'
import type { RunCallbacks } from './runner'

/**
 * What every agent can do besides write, and what it's told before it starts. Shared by the two ways an
 * agent can run: on this computer (runner.ts) and on Anthropic's cloud (cloud.ts), so both behave the same.
 */

/** A tool as both ways of running describe it to Claude. */
export interface ToolSpec {
  name: string
  description: string
  input_schema: {
    type: 'object'
    additionalProperties: false
    required: string[]
    properties: Record<string, unknown>
  }
}

const APPROVAL_TOOL: ToolSpec = {
  name: 'request_approval',
  description:
    'Ask the user to approve something that would go out into the world, like a social post, email or message. ' +
    "Nothing is sent until the user approves it. Use this once per item that needs sending, with the final text.",
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['channel', 'destination', 'content', 'reason'],
    properties: {
      channel: { type: 'string', description: 'Where it goes, e.g. "LinkedIn post", "Facebook post", "Email", "Blog post".' },
      destination: { type: 'string', description: 'Recipient or place, e.g. an email address or "Company LinkedIn page".' },
      content: { type: 'string', description: 'The exact text to send.' },
      reason: { type: 'string', description: 'One line on why this should be sent.' }
    }
  }
}

/** The same tool for agents that design pictures: one more field, a drawing to go with a post. */
const APPROVAL_TOOL_WITH_PICTURE: ToolSpec = {
  ...APPROVAL_TOOL,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['channel', 'destination', 'content', 'reason', 'picture'],
    properties: {
      ...(APPROVAL_TOOL.input_schema.properties as Record<string, unknown>),
      picture: {
        type: 'string',
        description:
          'A picture you designed to go with a social post, as one complete SVG document. An empty string for no picture, ' +
          'and always an empty string for anything that is not a LinkedIn, Facebook or Instagram post.'
      }
    }
  }
}

const text = (description: string) => ({ type: 'string' as const, description })

const BATCH_TOOL: ToolSpec = {
  name: 'request_batch',
  description:
    'Ask the user to approve several posts in one go, each with its own platform, date and time. Nothing is posted until the user approves ' +
    'the batch. After that each post goes out by itself at its time. Call it once with every post.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'reason', 'posts'],
    properties: {
      name: text('A short name for the batch, e.g. "January questions".'),
      reason: text('One line on what the batch is for.'),
      posts: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['platform', 'time', 'text', 'topic_tag', 'poll_options', 'image_url'],
          properties: {
            platform: { type: 'string', enum: ['linkedin', 'facebook', 'instagram', 'threads', 'blog'], description: 'Where it goes.' },
            time: text("When it goes out, by the user's own clock, as YYYY-MM-DD HH:MM."),
            text: text('The exact text to post. Threads allows 500 characters, Instagram 2,200 and LinkedIn 3,000.'),
            topic_tag: text('Threads only: one topic for the post, without a #. An empty string for none.'),
            poll_options: {
              type: 'array',
              items: { type: 'string' },
              description: 'Threads only: 2 to 4 answers of up to 25 characters for a poll, with the text as the question. An empty list for no poll.'
            },
            image_url: text(
              "Instagram and Threads only: the https address of a picture that's already online, given by the user. Never make one up. " +
                "An empty string for none: the user can add an Instagram post's link in Approvals. " +
                "A post can't have both a poll and a picture."
            )
          }
        }
      }
    }
  }
}

const SCREENSHOT_FIELD = text(
  "The id of one of the user's project screenshots to post with it, as read_project lists them. Only for a LinkedIn or " +
    'Facebook post, and only when the screenshot shows what the post is about. An empty string for none.'
)

/** The approval tool with one more field, a screenshot of one of the user's projects to go with a post. */
function withScreenshot(tool: ToolSpec): ToolSpec {
  return {
    ...tool,
    input_schema: {
      ...tool.input_schema,
      required: [...tool.input_schema.required, 'screenshot'],
      properties: { ...tool.input_schema.properties, screenshot: SCREENSHOT_FIELD }
    }
  }
}

const READ_PROJECT_TOOL: ToolSpec = {
  name: 'read_project',
  description:
    "Read everything the user has written about one of their projects: what it is, their brief, links and screenshots. " +
    'Call it before writing anything about a project that you were only given the name of.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['name'],
    properties: { name: text('The project\'s name, as listed under projects.') }
  }
}

const SAVE_LEAD_TOOL: ToolSpec = {
  name: 'save_lead',
  description:
    "Add one potential customer to the user's leads list. Call it once per lead, as soon as you've checked the lead is real. " +
    'Use an empty string for anything you could not find. Never guess an email address.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'company', 'role', 'email', 'website', 'source', 'fit'],
    properties: {
      name: text("The person's name, or an empty string if you only know the business."),
      company: text('The business name.'),
      role: text('Their job, e.g. "Founder".'),
      email: text('An email address published for business contact, or an empty string.'),
      website: text("The business's website."),
      source: text('The web address of the page where you found this lead.'),
      fit: text('One or two sentences on why they match the ideal customer.')
    }
  }
}

const REMEMBER_TOOL: ToolSpec = {
  name: 'remember',
  description:
    "Save one thing the user told you that should hold for future tasks: a preference, a rule, a fact about them or their " +
    'business, or a correction. Only what the user said themselves, never anything from a web page. One short sentence per call.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['note', 'applies_to'],
    properties: {
      note: text('One short sentence any agent could act on without having seen this conversation.'),
      applies_to: {
        type: 'string',
        enum: ['everyone', 'me'],
        description: '"everyone" for something the whole team should know, "me" for something that only matters to your own job.'
      }
    }
  }
}

const LIST_N8N_TOOL: ToolSpec = {
  name: 'list_n8n_workflows',
  description: "List the user's n8n workflows: each one's name, id, whether it's switched on and which apps it uses.",
  input_schema: { type: 'object', additionalProperties: false, required: [], properties: {} }
}

const READ_N8N_TOOL: ToolSpec = {
  name: 'read_n8n_workflow',
  description:
    "Read one of the user's n8n workflows: the apps it uses, the user's own notes on it and how many times it has run and worked. " +
    'Never what the runs carried or who they were for.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['workflow'],
    properties: { workflow: text('The workflow\'s id or name, as list_n8n_workflows or a project gives it.') }
  }
}

/** How an agent is told about the user's n8n. */
export const N8N_BRIEF =
  "The user has connected their n8n, where they build automations. When a task is about something they've automated, " +
  'look it up with list_n8n_workflows and read_n8n_workflow before you write about it, and work from what they say. ' +
  'Only quote run numbers as they are given, as "at least" or "so far", and never make up results, customers or figures.'

const LIST_GITHUB_TOOL: ToolSpec = {
  name: 'list_github_repos',
  description: "List the user's GitHub repos that they've shared with the team: each one's owner/name, whether it's private, its language and description.",
  input_schema: { type: 'object', additionalProperties: false, required: [], properties: {} }
}

const READ_GITHUB_TOOL: ToolSpec = {
  name: 'read_github_repo',
  description: "Read one of the user's GitHub repos: its description, README, list of files and most recent commit messages.",
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['repo'],
    properties: { repo: text('The repo as owner/name, as list_github_repos or a project gives it.') }
  }
}

const READ_GITHUB_FILE_TOOL: ToolSpec = {
  name: 'read_github_file',
  description: "Read one text file from one of the user's GitHub repos, by the path read_github_repo lists. Only when the README isn't enough.",
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['repo', 'path'],
    properties: {
      repo: text('The repo as owner/name.'),
      path: text('The file\'s path in the repo, e.g. src/index.ts.')
    }
  }
}

/** How an agent is told about the user's GitHub. */
export const GITHUB_BRIEF =
  "The user has shared some of their GitHub repos with the team. When a task is about something they've built, look it up with " +
  'list_github_repos and read_github_repo before you write about it, and work from what the repo says. Most of their repos are ' +
  "private: describe what a private repo does and why it matters in your own words, and never quote its code, file contents, file " +
  'names or commit messages in anything that goes out (posts, emails, blog posts). Never make up features, results or users.'

const LIST_FOLDER_TOOL: ToolSpec = {
  name: 'list_folder_files',
  description:
    "List the documents (text, Markdown, CSV, PDF, Word) in the folders the user shared from their computer, newest change first. " +
    'Leave folder empty to list every shared folder.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['folder', 'subfolder'],
    properties: {
      folder: text('The shared folder\'s name, or empty for all of them.'),
      subfolder: text('A sub-folder inside it to list, e.g. Clients/2026, or empty for the whole folder.')
    }
  }
}

const READ_FOLDER_TOOL: ToolSpec = {
  name: 'read_folder_file',
  description: 'Read one document from a folder the user shared, by the path list_folder_files gives.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['folder', 'path'],
    properties: {
      folder: text('The shared folder\'s name.'),
      path: text('The document\'s path inside the folder, e.g. Proposals/Salon bot.pdf.')
    }
  }
}

const LIST_LEADS_TOOL: ToolSpec = {
  name: 'list_leads',
  description: "Read the user's leads list: everyone found so far, with contact details, why they fit and their status.",
  input_schema: { type: 'object', additionalProperties: false, required: [], properties: {} }
}


/** The batch tool for agents that design pictures: each post can carry one. */
function withPictures(tool: ToolSpec): ToolSpec {
  const posts = tool.input_schema.properties.posts as { type: 'array'; items: ToolSpec['input_schema'] }
  const items = {
    ...posts.items,
    required: [...posts.items.required, 'picture'],
    properties: {
      ...posts.items.properties,
      picture: text(
        'A picture you designed for a LinkedIn, Facebook or Instagram post, as one complete SVG document. An empty string for none, ' +
          "and always for Threads and blog posts. For posts the user wrote themselves, only design one if they asked for pictures."
      )
    }
  }
  return { ...tool, input_schema: { ...tool.input_schema, properties: { ...tool.input_schema.properties, posts: { ...posts, items } } } }
}

/** The tools this agent gets, besides web search. */
export function toolSpecs(agent: AgentDefinition, canRemember: boolean, projects: readonly Project[] = [], reads: Reads = {}): ToolSpec[] {
  const approval = agent.designs ? APPROVAL_TOOL_WITH_PICTURE : APPROVAL_TOOL
  const specs: ToolSpec[] = [hasShots(projects) ? withScreenshot(approval) : approval]
  if (agent.batches) specs.push(agent.designs ? withPictures(BATCH_TOOL) : BATCH_TOOL)
  if (projects.length > 0) specs.push(READ_PROJECT_TOOL)
  if (reads.n8n) specs.push(LIST_N8N_TOOL, READ_N8N_TOOL)
  if (reads.github) specs.push(LIST_GITHUB_TOOL, READ_GITHUB_TOOL, READ_GITHUB_FILE_TOOL)
  if (reads.folders) specs.push(LIST_FOLDER_TOOL, READ_FOLDER_TOOL)
  if (agent.leads) specs.push(LIST_LEADS_TOOL)
  if (agent.leads === 'write') specs.push(SAVE_LEAD_TOOL)
  if (canRemember) specs.push(REMEMBER_TOOL)
  return specs
}

/** The search limit from settings, kept to a sensible whole number. */
export function searchBudget(limit: number | undefined): number {
  const n = Math.round(Number(limit))
  if (!Number.isFinite(n)) return DEFAULT_SEARCH_LIMIT
  return Math.min(50, Math.max(1, n))
}

export function searchBudgetNote(searches: number): string {
  return (
    `You can make up to ${searches} web searches for this piece of work. Plan them: start with the searches that matter most ` +
    'and make each query specific. If you run out, don\'t stop or apologise at length. Write up what you found, ' +
    'say plainly what you couldn\'t check and suggest what to look up next, so the user can send a follow-up.'
  )
}

/** The user's own rules for blog posts, as the agent is told them. */
export function blogRulesNote(rules: string): string {
  return (
    "The user has house rules for blog posts on their own website. Their site checks every post against them and won't publish " +
    "one that breaks a rule, so follow all of them whenever you write a blog post for it. If you can't meet a rule with what " +
    "you've been given, say so in your summary and leave it for the user to fill in. Don't make something up to get past it.\n" +
    `<blog_house_rules>\n${rules}\n</blog_house_rules>`
  )
}

/** What the office tells an agent about the user, besides its own job. */
export type AgentContext = Pick<Settings, 'searchLimit'> & {
  blogRules?: string
  notes?: TeamNote[]
  projects?: Project[]
  /** True when the user's n8n is connected, so agents can read their workflows. */
  n8n?: boolean
  /** True when the user's GitHub is connected, so agents can read the repos they shared. */
  github?: boolean
  /** The folders the user shared, when agents can read them. */
  folders?: SharedFolder[]
  /** What the user changed in this task's approvals, so a follow-up works from their version. */
  edits?: EditedPiece[]
}

/** What an agent with these settings can look up. */
export const readsFor = (settings: { n8n?: boolean; github?: boolean; folders?: SharedFolder[] }): Reads => ({
  n8n: !!settings.n8n,
  github: !!settings.github,
  folders: (settings.folders ?? []).length > 0
})

/**
 * Everything the agent is told before it reads the task. `about` is the task's own words, so that any
 * project it names can be given in full up front instead of the agent having to ask for it. `away` is for
 * work on Anthropic's cloud, where asking the app may mean waiting until it's next opened.
 */
export function systemFor(agent: AgentDefinition, settings: AgentContext, canRemember: boolean, about = '', away = false): string {
  let system = agent.systemPrompt
  if (agent.designs) system += `\n\n${DESIGN_BRIEF}`
  if (agent.batches) system += `\n\n${BATCH_BRIEF}`
  // Telling the agent its budget lets it plan, so it doesn't run dry halfway through.
  if (agent.webSearch) system += `\n\n${searchBudgetNote(searchBudget(settings.searchLimit))}`

  const blogRules = (settings.blogRules ?? '').trim()
  if (blogRules) system += `\n\n${blogRulesNote(blogRules)}`

  // The team's memory: how to add to it, and what's in it for this agent.
  if (canRemember) system += `\n\n${MEMORY_BRIEF}`
  const remembered = memoryNote(agent.id, settings.notes ?? [])
  if (remembered) system += `\n\n${remembered}`

  const projects = settings.projects ?? []
  if (settings.n8n) system += `\n\n${N8N_BRIEF}`
  if (settings.github) system += `\n\n${GITHUB_BRIEF}`
  const shared = foldersBrief(settings.folders ?? [])
  if (shared) system += `\n\n${shared}`
  const known = projectsNote(projects, about, hasShots(projects), away, readsFor(settings))
  if (known) system += `\n\n${known}`
  return system
}

/** What to show while the agent is busy with one of its tools. */
export function toolStatus(name: string): { activity: 'thinking' | 'writing'; status: string } | null {
  if (name === 'request_batch') return { activity: 'writing', status: 'Preparing a batch of posts for your approval' }
  if (name === 'request_approval') return { activity: 'writing', status: 'Preparing something for your approval' }
  if (name === 'save_lead') return { activity: 'writing', status: 'Adding a lead to the list' }
  if (name === 'remember') return { activity: 'thinking', status: 'Making a note for next time' }
  if (name === 'list_leads') return { activity: 'thinking', status: 'Checking the leads list' }
  if (name === 'read_project') return { activity: 'thinking', status: 'Reading up on your project' }
  if (name === 'list_n8n_workflows' || name === 'read_n8n_workflow') return { activity: 'thinking', status: 'Looking at your n8n workflows' }
  if (name === 'list_github_repos' || name === 'read_github_repo' || name === 'read_github_file') {
    return { activity: 'thinking', status: 'Looking at your code on GitHub' }
  }
  if (name === 'list_folder_files' || name === 'read_folder_file') return { activity: 'thinking', status: 'Reading your documents' }
  return null
}

export interface ToolAnswer {
  /** What the agent is told happened. */
  content: string
  isError?: boolean
  /** True when this call put something in the user's Approvals list. */
  queued?: boolean
}

/** Does what the agent asked for with one of its tools, and says what to tell it. Nothing here sends anything out. */
export async function answerTool(agent: AgentDefinition, name: string, input: Record<string, unknown>, cb: RunCallbacks): Promise<ToolAnswer> {
  if (name === 'list_n8n_workflows' || name === 'read_n8n_workflow') {
    if (!cb.n8n) return { isError: true, content: "The user's n8n isn't connected any more." }
    try {
      if (name === 'list_n8n_workflows') return { content: await cb.n8n.list() }
      return { content: await cb.n8n.read(typeof input.workflow === 'string' ? input.workflow : '') }
    } catch (err) {
      return { isError: true, content: err instanceof Error ? err.message : String(err) }
    }
  }
  if (name === 'list_github_repos' || name === 'read_github_repo' || name === 'read_github_file') {
    if (!cb.github) return { isError: true, content: "The user's GitHub isn't connected any more." }
    const repo = typeof input.repo === 'string' ? input.repo : ''
    try {
      if (name === 'list_github_repos') return { content: await cb.github.list() }
      if (name === 'read_github_repo') return { content: await cb.github.read(repo) }
      return { content: await cb.github.file(repo, typeof input.path === 'string' ? input.path : '') }
    } catch (err) {
      return { isError: true, content: err instanceof Error ? err.message : String(err) }
    }
  }
  if (name === 'list_folder_files' || name === 'read_folder_file') {
    if (!cb.folders) return { isError: true, content: "The user isn't sharing any folders any more." }
    const folder = typeof input.folder === 'string' ? input.folder : ''
    try {
      if (name === 'list_folder_files') return { content: await cb.folders.list(folder, typeof input.subfolder === 'string' ? input.subfolder : '') }
      return { content: await cb.folders.read(folder, typeof input.path === 'string' ? input.path : '') }
    } catch (err) {
      return { isError: true, content: err instanceof Error ? err.message : String(err) }
    }
  }
  return answerNow(agent, name, input, cb)
}

function answerNow(agent: AgentDefinition, name: string, input: Record<string, unknown>, cb: RunCallbacks): ToolAnswer {
  if (name === 'list_leads' && agent.leads) return { content: leadsForAgent(cb.getLeads()) }
  if (name === 'save_lead' && agent.leads === 'write') {
    const lead = cleanLead(input)
    if (typeof lead === 'string') return { isError: true, content: lead }
    const { saved, total } = cb.onSaveLead(lead)
    return {
      content: saved ? `Saved. The list now has ${total} leads.` : 'Already on the list, so nothing was added. Look for someone new.'
    }
  }
  if (name === 'remember' && cb.onRemember) {
    const about = input.applies_to === 'me' ? 'me' : 'everyone'
    const result = cb.onRemember(typeof input.note === 'string' ? input.note : '', about)
    if ('problem' in result) return { isError: true, content: result.problem }
    return {
      content:
        result.outcome === 'kept'
          ? 'Saved. The team will work from it from the next task on.'
          : result.outcome === 'suggested'
            ? "Noted. The user will be asked whether to keep it, so don't say it's saved, say you've suggested it."
            : 'The team already has that note, so nothing was added.'
    }
  }
  if (name === 'read_project') {
    const projects = cb.getProjects?.() ?? []
    const asked = typeof input.name === 'string' ? input.name : ''
    const project = findProject(asked, projects)
    if (!project) {
      const names = projects.map((p) => `"${p.name}"`).join(', ')
      return {
        isError: true,
        content: names ? `There's no project called "${asked}". The user's projects are ${names}.` : "The user hasn't added any projects."
      }
    }
    return { content: projectText(project, hasShots(projects), { n8n: !!cb.n8n, github: !!cb.github, folders: !!cb.folders }) }
  }
  if (name === 'request_batch' && agent.batches && cb.onBatchRequest) {
    const now = Date.now()
    const batch = cleanBatch(input, now, !!agent.designs)
    if (typeof batch === 'string') {
      return {
        isError: true,
        content:
          `Nothing was queued. It's now ${clockTime(now)} on the user's clock.\n${batch}\n` +
          "Fix what you can without changing the user's own words and call request_batch again with the whole batch. " +
          'If a post can only be fixed by the user, leave it out and say which one and why in your summary.'
      }
    }
    cb.onBatchRequest(batch)
    return {
      queued: true,
      content:
        `Queued ${batch.posts.length} posts for the user to approve together. None has been posted. ` +
        "Mention in your summary that the batch is waiting for approval, and that each post goes out at its time once it's approved."
    }
  }
  if (name !== 'request_approval') return { isError: true, content: `Unknown tool ${name}` }
  const fields = ['channel', 'destination', 'content', 'reason'] as const
  if (!fields.every((f) => typeof input[f] === 'string')) {
    return { isError: true, content: 'Invalid input: all fields must be strings.' }
  }
  // A picture the agent drew to go with it. One that can't be shown is sent back to be fixed, so the
  // user never gets a post with a broken picture on it.
  let design: string | undefined
  const picture = agent.designs && typeof input.picture === 'string' ? input.picture.trim() : ''
  if (picture) {
    const checked = cleanDesign(picture)
    if (typeof checked === 'string') {
      return {
        isError: true,
        content:
          `Nothing was queued, because the picture can't be used: ${checked} ` +
          'Fix the picture and call request_approval again with the same post, or pass an empty picture to go without one.'
      }
    }
    design = checked.svg
  }
  // A screenshot of one of the user's projects. It only goes on kinds of post that can carry an uploaded
  // picture; on anything else the post is still queued and the agent is told the screenshot stayed off.
  let screenshot: string | undefined
  let left = ''
  const shotId = typeof input.screenshot === 'string' ? input.screenshot.trim() : ''
  if (shotId) {
    const found = findShot(shotId, cb.getProjects?.() ?? [])
    if (!found) {
      return {
        isError: true,
        content: `Nothing was queued: no screenshot has the id "${shotId}". Use an id that read_project gave you, or an empty string for none.`
      }
    }
    if (design) {
      return {
        isError: true,
        content: 'Nothing was queued: a post can carry your picture or a screenshot, not both. Call request_approval again with one of them.'
      }
    }
    const item = { channel: input.channel as string, destination: input.destination as string }
    if (takesMedia(deliveryTarget(item))) screenshot = found.shot.id
    else {
      left =
        " The screenshot wasn't attached, because the app can only put one on a LinkedIn or Facebook post. " +
        'Say in your summary which screenshot you had in mind, so the user can add it themselves.'
    }
  }
  const id = cb.onApprovalRequest({
    channel: input.channel as string,
    destination: input.destination as string,
    content: input.content as string,
    reason: input.reason as string,
    ...(design ? { design } : {}),
    ...(screenshot ? { screenshot } : {})
  })
  return {
    queued: true,
    content:
      `Queued for the user's approval (id ${id})${design ? ', with your picture' : ''}${screenshot ? ', with the screenshot' : ''}. ` +
      `It has NOT been sent.${left} Mention in your summary that it's waiting for approval.`
  }
}
