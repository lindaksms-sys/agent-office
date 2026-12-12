import { n8nOrigin, summariseWorkflow, type N8nRuns, type N8nWorkflow } from '@shared/n8n'
import { readJson, type Fetch } from './meta'

/**
 * The user's own n8n, read with an API key they made in n8n's settings. Only two kinds of request are ever
 * made, both GET: the list of workflows, and the list of runs for one workflow without what they carried
 * (n8n leaves that out unless it's asked for, and it never is here). Nothing in n8n is changed or started.
 */

export interface N8nAccount {
  /** e.g. https://n8n.example.com */
  baseUrl: string
  apiKey: string
}

const PAGE = 250
/** The most workflows read, so one huge n8n can't make an agent wait for ever. */
const MAX_WORKFLOWS = 500
/** Runs counted for each outcome before the count says "at least". */
const MAX_RUNS = 1000
const MONTH_MS = 30 * 24 * 60 * 60_000

async function get(fetchImpl: Fetch, account: N8nAccount, path: string, query: Record<string, string>): Promise<Record<string, unknown>> {
  const url = `${account.baseUrl}/api/v1${path}?${new URLSearchParams(query)}`
  let res: Response
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      headers: { 'X-N8N-API-KEY': account.apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000)
    })
  } catch {
    throw new Error(`Couldn't reach ${new URL(account.baseUrl).host}. Check your internet connection and that n8n is running.`)
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error("n8n didn't accept the API key. Make a new one in n8n under Settings, n8n API, and connect again.")
  }
  if (res.status === 404) {
    throw new Error("That address doesn't have n8n's API on it. Check the address, and that the n8n API is switched on in your n8n.")
  }
  if (!res.ok) throw new Error(`n8n answered with an error (${res.status}). Try again in a minute.`)
  const body = await readJson(res)
  if (!Array.isArray(body.data)) throw new Error("That address answered, but not the way n8n does. Check it's your n8n's address.")
  return body
}

/** Checks the address and key work, and gives back what to keep. Throws with words for the user. */
export async function connectN8n(details: { url: string; apiKey: string }, fetchImpl: Fetch = fetch): Promise<N8nAccount> {
  const apiKey = details.apiKey.trim()
  if (!apiKey) throw new Error('Paste the API key you made in n8n.')
  const account = { baseUrl: n8nOrigin(details.url), apiKey }
  await get(fetchImpl, account, '/workflows', { limit: '1', excludePinnedData: 'true' })
  return account
}

/** Every workflow, boiled down to what agents may see, newest change first. */
export async function listWorkflows(account: N8nAccount, fetchImpl: Fetch = fetch): Promise<N8nWorkflow[]> {
  const found: N8nWorkflow[] = []
  let cursor = ''
  do {
    const body = await get(fetchImpl, account, '/workflows', { limit: String(PAGE), excludePinnedData: 'true', ...(cursor ? { cursor } : {}) })
    for (const raw of body.data as unknown[]) {
      const w = summariseWorkflow(raw)
      if (w) found.push(w)
    }
    cursor = typeof body.nextCursor === 'string' ? body.nextCursor : ''
  } while (cursor && found.length < MAX_WORKFLOWS)
  return found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** How many runs with this outcome, up to MAX_RUNS, leaving out test runs from the editor. */
async function count(
  fetchImpl: Fetch,
  account: N8nAccount,
  workflowId: string,
  status: 'success' | 'error',
  since: number
): Promise<{ total: number; recent: number; more: boolean; latest: string | null }> {
  let total = 0
  let recent = 0
  let seen = 0
  let latest: string | null = null
  let cursor = ''
  do {
    const body = await get(fetchImpl, account, '/executions', {
      workflowId,
      status,
      includeData: 'false',
      limit: String(PAGE),
      ...(cursor ? { cursor } : {})
    })
    for (const run of body.data as Record<string, unknown>[]) {
      seen++
      if (run?.mode === 'manual') continue
      total++
      const at = typeof run.startedAt === 'string' ? run.startedAt : null
      if (at && (!latest || at > latest)) latest = at
      if (at && Date.parse(at) >= since) recent++
    }
    cursor = typeof body.nextCursor === 'string' ? body.nextCursor : ''
  } while (cursor && seen < MAX_RUNS)
  return { total, recent, more: !!cursor, latest }
}

/** How often a workflow has run, from what n8n still keeps. Never what the runs carried. */
export async function workflowRuns(account: N8nAccount, workflowId: string, fetchImpl: Fetch = fetch, now = Date.now()): Promise<N8nRuns> {
  const since = now - MONTH_MS
  const [ok, bad] = await Promise.all([
    count(fetchImpl, account, workflowId, 'success', since),
    count(fetchImpl, account, workflowId, 'error', since)
  ])
  const latest = [ok.latest, bad.latest].filter((x): x is string => !!x).sort().pop() ?? null
  return { succeeded: ok.total, failed: bad.total, more: ok.more || bad.more, succeededLast30Days: ok.recent, lastRunAt: latest }
}
