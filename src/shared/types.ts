export type AgentId = string

export type AgentActivity =
  | 'resting' // in the lounge, nothing to do
  | 'walking' // moving between lounge and desk (renderer only)
  | 'thinking' // waiting for Claude to respond
  | 'researching' // using web search
  | 'writing' // streaming output
  | 'awaiting-approval' // blocked until the user says yes or no
  | 'error'

export interface AgentDefinition {
  id: AgentId
  name: string
  role: string
  /** One line shown on the agent card. */
  tagline: string
  /** Hex colour used for the agent's body and UI accents. */
  colour: string
  /** Which desk the agent uses (0-based). */
  desk: number
  /** System prompt sent to Claude. */
  systemPrompt: string
  /** Give the agent Claude's web search tool. */
  webSearch: boolean
  /** Task tags this agent can pick up on its own when autopilot is on. */
  autopilotTags: string[]
  /** What the agent may do with the leads list: read it, or read it and add to it. Leave out for no access. */
  leads?: 'read' | 'write'
}

export type TaskStatus = 'backlog' | 'in-progress' | 'awaiting-approval' | 'done' | 'failed'

/** Something the user asked for after the agent finished, and the agent's answer. */
export interface FollowUp {
  /** What the user asked for. */
  ask: string
  /** The agent's answer. Empty until the agent has finished it. */
  reply: string
  askedAt: number
}

export interface Task {
  id: string
  title: string
  brief: string
  /** Agent the user assigned. Empty means anyone suitable can take it. */
  assignee: AgentId | null
  /** Agent actually working or who worked on it. */
  workedBy: AgentId | null
  tags: string[]
  status: TaskStatus
  output: string
  /** Follow-ups sent after the first result, oldest first. They go back to the agent who did the work. */
  followUps: FollowUp[]
  error?: string
  createdAt: number
  updatedAt: number
}

export type LeadStatus = 'new' | 'contacted' | 'replied' | 'not-a-fit'

/** A possible customer an agent found. Only public business details belong here. */
export interface Lead {
  id: string
  /** The person's name, or the business name when no person is known. */
  name: string
  company: string
  /** Their job, e.g. "Founder". */
  role: string
  /** A publicly listed email address. Empty when none was found. Never a guess. */
  email: string
  website: string
  /** Where the agent found them. */
  source: string
  /** Why they look like a good fit. */
  fit: string
  status: LeadStatus
  foundBy: AgentId
  taskId: string
  createdAt: number
}

/** What an agent supplies when it saves a lead. */
export type NewLead = Pick<Lead, 'name' | 'company' | 'role' | 'email' | 'website' | 'source' | 'fit'>

export type ApprovalStatus = 'pending' | 'approved' | 'rejected'

/** Anything that would leave the app (a post, an email, a message) needs one of these. */
export interface Approval {
  id: string
  taskId: string
  agentId: AgentId
  /** e.g. "LinkedIn post", "Email" */
  channel: string
  /** Who or where it goes to, e.g. "jo@example.com" or "LinkedIn feed". */
  destination: string
  content: string
  reason: string
  status: ApprovalStatus
  createdAt: number
  decidedAt?: number
}

export interface AgentRuntimeState {
  id: AgentId
  activity: AgentActivity
  taskId: string | null
  /** Short human readable status, e.g. "Searching the web for UK proptech funding". */
  status: string
  /** Live output of the current task, streamed as it's written. */
  liveOutput: string
  /** Recent log lines, newest last. */
  log: { at: number; text: string }[]
}

export interface Settings {
  hasApiKey: boolean
  model: string
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** When on, idle agents pick up unassigned backlog tasks that match their tags. */
  autopilot: boolean
  /** The most web searches an agent may make in one go before it has to write up what it has. */
  searchLimit: number
}

export const SEARCH_LIMITS = [5, 10, 20, 40] as const
export const DEFAULT_SEARCH_LIMIT = 20

export interface AppSnapshot {
  agents: AgentRuntimeState[]
  tasks: Task[]
  approvals: Approval[]
  leads: Lead[]
  settings: Settings
}

export interface NewTaskInput {
  title: string
  brief: string
  assignee: AgentId | null
  tags: string[]
}

/** The API exposed to the renderer by the preload script. */
export interface OfficeApi {
  getSnapshot(): Promise<AppSnapshot>
  onSnapshot(cb: (snap: AppSnapshot) => void): () => void
  createTask(input: NewTaskInput): Promise<void>
  deleteTask(id: string): Promise<void>
  retryTask(id: string): Promise<void>
  /** Send a follow-up on a finished task to the agent who did it. */
  followUpTask(id: string, text: string): Promise<void>
  decideApproval(id: string, approve: boolean): Promise<void>
  setLeadStatus(id: string, status: LeadStatus): Promise<void>
  deleteLead(id: string): Promise<void>
  /** Saves the leads list as a spreadsheet file. Resolves with where it was saved, or null if cancelled. */
  exportLeads(): Promise<string | null>
  setApiKey(key: string): Promise<{ ok: boolean; error?: string }>
  clearApiKey(): Promise<void>
  updateSettings(patch: Partial<Omit<Settings, 'hasApiKey'>>): Promise<void>
  copyText(text: string): Promise<void>
}
