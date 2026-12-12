import { looksSecret } from './memory'

/**
 * Reading the user's n8n workflows, so agents can write about automations the user has built. Strictly
 * read-only: the app only ever asks n8n for its list of workflows and for how many times each one ran. It
 * never reads saved logins (credentials), never changes or runs a workflow, and never asks for what a run
 * carried (customers' messages, phone numbers and so on), only that it happened and whether it worked.
 */

/** What agents are told about one workflow. Nothing from inside its steps' settings, which can hold secrets. */
export interface N8nWorkflow {
  id: string
  name: string
  active: boolean
  /** The apps and services its steps use, e.g. WhatsApp, Google Sheets. */
  apps: string[]
  /** The workflow's description and its sticky notes, as the user wrote them. */
  notes: string
  updatedAt: string
}

/** How often a workflow has run, from what n8n still keeps. Test runs from the editor aren't counted. */
export interface N8nRuns {
  succeeded: number
  failed: number
  /** True when there were more than the app counts, so the numbers are "at least". */
  more: boolean
  succeededLast30Days: number
  lastRunAt: string | null
}

/** The steps every workflow has that say nothing about what it connects to. */
const PLUMBING = new Set([
  'stickyNote', 'set', 'if', 'switch', 'merge', 'noOp', 'code', 'function', 'functionItem', 'wait', 'splitInBatches',
  'splitOut', 'aggregate', 'filter', 'sort', 'limit', 'removeDuplicates', 'itemLists', 'dateTime', 'crypto', 'html',
  'markdown', 'xml', 'executeWorkflow', 'executeWorkflowTrigger', 'executionData', 'respondToWebhook', 'stopAndError',
  'start', 'manualTrigger', 'errorTrigger', 'renameKeys', 'compareDatasets', 'summarize', 'debugHelper', 'editImage',
  'convertToFile', 'extractFromFile', 'moveBinaryData', 'readWriteFile', 'n8n', 'n8nTrigger', 'workflowTrigger'
])

/** Better names for the ones a plain split of the type name gets wrong. */
const NAMES: Record<string, string> = {
  whatsApp: 'WhatsApp',
  whatsAppTrigger: 'WhatsApp',
  googleSheets: 'Google Sheets',
  googleSheetsTrigger: 'Google Sheets',
  gmail: 'Gmail',
  gmailTrigger: 'Gmail',
  googleCalendar: 'Google Calendar',
  googleCalendarTrigger: 'Google Calendar',
  googleDrive: 'Google Drive',
  googleDriveTrigger: 'Google Drive',
  httpRequest: 'HTTP requests',
  webhook: 'Webhook',
  scheduleTrigger: 'Schedule',
  cron: 'Schedule',
  openAi: 'OpenAI',
  lmChatOpenAi: 'OpenAI',
  lmChatAnthropic: 'Claude',
  anthropic: 'Claude',
  lmChatGoogleGemini: 'Google Gemini',
  agent: 'AI agent',
  chatTrigger: 'Chat',
  telegram: 'Telegram',
  telegramTrigger: 'Telegram',
  airtable: 'Airtable',
  hubspot: 'HubSpot',
  supabase: 'Supabase',
  postgres: 'Postgres',
  mySql: 'MySQL',
  emailSend: 'Email',
  emailReadImap: 'Email',
  calCom: 'Cal.com',
  calendly: 'Calendly',
  stripe: 'Stripe',
  twilio: 'Twilio',
  slack: 'Slack',
  notion: 'Notion'
}

/** The words for one step type, e.g. "n8n-nodes-base.googleSheets" is "Google Sheets". Null for plumbing. */
export function appName(type: unknown): string | null {
  if (typeof type !== 'string') return null
  const short = type.split('.').pop() ?? ''
  if (!short || PLUMBING.has(short)) return null
  if (NAMES[short]) return NAMES[short]
  const base = short.replace(/(Trigger|Tool)$/, '')
  if (!base || PLUMBING.has(base)) return null
  if (NAMES[base]) return NAMES[base]
  const words = base.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const NOTES_LIMIT = 1500

/** A workflow as n8n sends it, boiled down to what agents may see. */
export function summariseWorkflow(raw: unknown): N8nWorkflow | null {
  const w = (raw ?? {}) as Record<string, unknown>
  const id = typeof w.id === 'string' || typeof w.id === 'number' ? String(w.id) : ''
  const name = typeof w.name === 'string' ? w.name.trim() : ''
  if (!id || !name || w.isArchived === true) return null
  const nodes = Array.isArray(w.nodes) ? (w.nodes as Record<string, unknown>[]) : []
  const apps = [...new Set(nodes.map((n) => appName(n?.type)).filter((a): a is string => !!a))]
  const words: string[] = []
  if (typeof w.description === 'string' && w.description.trim()) words.push(w.description.trim())
  for (const node of nodes) {
    const params = (node?.parameters ?? {}) as Record<string, unknown>
    if (appName(node?.type) === null && String(node?.type).endsWith('stickyNote') && typeof params.content === 'string') {
      words.push(params.content.trim())
    }
    if (typeof node?.notes === 'string' && node.notes.trim()) words.push(node.notes.trim())
  }
  // A note with something that looks like a key in it is left out whole.
  const notes = words
    .filter((t) => t && !looksSecret(t))
    .join('\n\n')
    .slice(0, NOTES_LIMIT)
  return { id, name, active: w.active === true, apps, notes, updatedAt: typeof w.updatedAt === 'string' ? w.updatedAt : '' }
}

/** The list of workflows as an agent reads it. */
export function workflowsList(workflows: readonly N8nWorkflow[]): string {
  if (workflows.length === 0) return 'There are no workflows in n8n.'
  return workflows
    .map((w) => `- "${w.name}" (id ${w.id}, ${w.active ? 'switched on' : 'switched off'})${w.apps.length ? `: ${w.apps.join(', ')}` : ''}`)
    .join('\n')
}

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : 'never')

/** One workflow in full, with its runs, as an agent reads it. */
export function workflowText(w: N8nWorkflow, runs: N8nRuns | null): string {
  const parts = [`n8n workflow "${w.name}" (id ${w.id}), ${w.active ? 'switched on' : 'switched off'}, last changed ${day(w.updatedAt || null)}.`]
  parts.push(w.apps.length ? `Apps and services it uses: ${w.apps.join(', ')}.` : 'It uses no outside apps.')
  if (w.notes) parts.push(`The user's own notes on it:\n${w.notes}`)
  if (runs) {
    const at = runs.more ? 'at least ' : ''
    parts.push(
      `Runs that n8n still keeps (n8n deletes old ones after a while, and test runs aren't counted): ${at}${runs.succeeded} worked and ` +
        `${at}${runs.failed} failed. ${runs.succeededLast30Days} worked in the last 30 days. Last run: ${day(runs.lastRunAt)}. ` +
        'Only quote these numbers as "at least" or "so far", never as all-time totals.'
    )
  } else {
    parts.push("How often it has run couldn't be read just now.")
  }
  parts.push('This is all that is shared about it: never the data it handled or the people it handled it for.')
  return parts.join('\n')
}

/** The n8n address the user typed, as the bare https address of their n8n. Throws with words for the user. */
export function n8nOrigin(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('The n8n address needs to be a full web address, like https://n8n.example.com')
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password) {
    throw new Error('The n8n address needs to start with https://')
  }
  // People often paste the address of a page inside n8n, or of its API. Only the start matters.
  const path = url.pathname.replace(/\/(api\/v1|home|workflows?|signin|settings).*$/i, '').replace(/\/+$/, '')
  return `${url.origin}${path}`
}
