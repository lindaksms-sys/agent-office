import type { MusicChoice, MusicId, RecordShape } from './recording'
import type { SenderStatus } from './sender'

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
  /**
   * Set for agents whose whole job is things that go out (posts, emails). If one of them finishes
   * without putting anything up for approval, it's asked once whether a finished piece got left
   * in its written answer.
   */
  sendsOut?: boolean
  /** Set for agents that draw the picture for a post. See shared/design.ts. */
  designs?: boolean
  /** Set for agents that can put up a whole batch of posts, each with its own time. See shared/batches.ts. */
  batches?: boolean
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
  /** Set while the work is running on Anthropic's cloud. */
  cloud?: CloudRun
  /** The routine that started this task, if one did. */
  routineId?: string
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
  /**
   * The agent's own words, kept when the user changed `content` in Approvals so they can undo their changes.
   * Missing when the text is still exactly as the agent wrote it.
   */
  original?: string
  /** True once the user's changes have been looked at for something the team should remember. */
  learned?: boolean
  reason: string
  status: ApprovalStatus
  createdAt: number
  decidedAt?: number
  /** Set when an approved item goes out through a connected account. Missing when it was only copied. */
  delivery?: Delivery
  /** The picture to post with it, as a public web address. The user adds this when approving. Instagram needs one. */
  imageUrl?: string
  /** Set when the user asked for a blog post to be left as a draft on their website instead of published. */
  draftOnly?: boolean
  /** A picture or video from the user's computer to post with it. The file itself is kept by the main process. */
  media?: ApprovalMedia
  /**
   * A picture the agent drew to go with it, as SVG that has been through cleanDesign. It's turned into a
   * PNG and becomes the media when the user approves, unless they attached a file of their own.
   */
  design?: string
  /** The batch this belongs to, when the agent put up several posts to be approved together. */
  batch?: { id: string; name: string }
  /** When an approved post goes out by itself. Missing for anything that goes out the moment it's approved. */
  sendAt?: number
  /**
   * Set while the sender in the user's Cloudflare account has a timed post, so it's never sent from here too.
   * `going` means it's been handed over but the sender hasn't said it arrived.
   */
  held?: 'going' | 'held'
  /** The account the user approved a timed post for. It won't go out through any other. */
  sendAs?: string
  /** What goes with a Threads post besides its words and picture. */
  threads?: ThreadsExtras
}

/** The parts of a Threads post that aren't words or a picture. */
export interface ThreadsExtras {
  /** The one topic Threads files the post under, without a #. */
  topicTag?: string
  /** 2 to 4 answers people can vote for. The post's words are the question. */
  poll?: string[]
}

/** What the app knows about a file attached to an approval. Never the file's path or contents. */
export interface ApprovalMedia {
  kind: 'image' | 'video'
  /** The file's own name, for showing to the user. */
  name: string
  mime: string
  /** Size in bytes. */
  size: number
  /** True when this is the agent's own picture, not a file the user picked. */
  designed?: boolean
}

/** A piece of work the user changed in Approvals, as the agent is told about it in a follow-up. */
export interface EditedPiece {
  channel: string
  destination: string
  /** The agent's own words. */
  original: string
  /** The words the user kept. */
  content: string
}

/** What the user can add to an item at the moment they approve it. */
export interface ApprovalExtras {
  imageUrl?: string
  draftOnly?: boolean
}

/** How sending an approved item went. */
export interface Delivery {
  state: 'sending' | 'sent' | 'failed'
  /** e.g. "Sent from you@example.com", or what went wrong. */
  detail: string
  at: number
  /** Where to see what went out, when the service gives one. e.g. a link to the post. */
  link?: string
  /** Something the user still has to do, e.g. why their website kept a post as a draft. */
  note?: string
}

export type ConnectionId = 'gmail' | 'linkedin' | 'facebook' | 'instagram' | 'threads' | 'website' | 'n8n' | 'github'

/** What the user types to connect their website's blog. The password is used once to sign in and never kept. */
export interface WebsiteDetails {
  /** Where people read the site, e.g. https://www.example.com */
  siteUrl: string
  /** The address of the site's backend, e.g. https://abcd.supabase.co */
  backendUrl: string
  publishableKey: string
  email: string
  password: string
}

/** An outside account the user has connected, as the app's window sees it. Never includes keys or tokens. */
export interface ConnectionStatus {
  id: ConnectionId
  connected: boolean
  /** The account that's signed in, e.g. an email address or a name. */
  account: string
  /** When the sign-in runs out and the user has to sign in again. Missing when it doesn't run out. */
  expiresAt?: number
  /** When one sign-in covers several places to post, e.g. Facebook Pages: all of them, and `choice` is the one in use. */
  choices?: { id: string; name: string }[]
  choice?: string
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
  /** The user's own rules for blog posts on their website. Agents are given them whenever they write. */
  blogRules: string
  /**
   * What happens when an agent wants to remember something: 'ask' holds the note for the user's OK,
   * 'keep' saves it straight away. Missing in settings saved before memory existed, which means 'ask'.
   */
  memoryMode?: 'ask' | 'keep'
  /**
   * Where agents do their work: on this computer, which stops when the app closes, or on Anthropic's
   * cloud, which carries on. Missing in settings saved before the choice existed, which means this computer.
   */
  runsOn?: 'computer' | 'cloud'
  /** The most one task may spend on Anthropic's cloud, in US dollars at list prices. 0 for no cap. */
  cloudCap?: number
  /** Whether the installed app may ask GitHub if a newer version is out. Missing means yes. */
  checkUpdates?: boolean
}

/** A newer published version of the app, and the page to get it from. */
export interface UpdateNews {
  version: string
  url: string
  /**
   * Only where the app updates itself (installed on Windows): 'downloading' while the new version is
   * fetched in the background, 'ready' once it can be put in place with a restart.
   */
  stage?: 'downloading' | 'ready'
}

/** What the window may know about the app it's part of. */
export interface AppInfo {
  version: string
  /** False when run from source, where updates come from the repository and nothing is checked. */
  installed: boolean
}

/** The spending caps offered for a task on Anthropic's cloud, in US dollars. 0 is no cap. */
export const CLOUD_CAPS = [2, 5, 10, 25, 0] as const
export const DEFAULT_CLOUD_CAP = 5

/**
 * Where a task being done on Anthropic's cloud can be found again. Only on a task while its work is in
 * flight, so the app can pick it back up after being closed.
 */
export interface CloudRun {
  /** Anthropic's id for the session doing the work. */
  sessionId: string
  /** The agent's tool calls already carried out here, so none is done twice if the app closes before the agent hears back. */
  handled: string[]
  /** How many of those put something in the Approvals list. */
  queued: number
}

/** One thing the team remembers between tasks. See shared/memory.ts. */
export interface TeamNote {
  id: string
  /** One plain sentence. */
  text: string
  /** Who works from it: the whole team, or one agent. */
  about: 'everyone' | AgentId
  /** Who wrote it down: the user, or the agent who heard it. */
  from: 'user' | AgentId
  /** 'suggested' notes came from an agent and aren't used until the user says to keep them. */
  status: 'kept' | 'suggested'
  /** The task the agent was on when it suggested the note. */
  taskId?: string
  createdAt: number
}

/** A web address that goes with a project, such as a demo, a case study or a video. */
export interface ProjectLink {
  label: string
  url: string
}

/** An n8n workflow linked to a project. The name is kept too, so the project still reads well if n8n is disconnected. */
export interface ProjectWorkflow {
  id: string
  name: string
}

/** A GitHub repo linked to a project, by owner/name. */
export interface ProjectRepo {
  /** owner/name, e.g. octo/booking-bot. */
  id: string
  /** True for a private repo, so the project still says so if GitHub is disconnected. */
  private: boolean
}

/** A folder on the user's computer that agents may read. Added by the user in Settings. */
export interface SharedFolder {
  id: string
  /** The folder's full path on this computer. */
  path: string
  /** Its last name, e.g. Proposals. */
  name: string
  addedAt: number
}

/** A shared folder linked to a project. The name is kept too, so the project still reads well if the folder is removed. */
export interface ProjectFolder {
  id: string
  name: string
}

/** What the app knows about a screenshot kept with a project. The file itself is kept by the main process. */
export interface ProjectShot {
  /** Short and made by the app. Agents name a screenshot by it. */
  id: string
  /** The file's name when the user picked it. */
  name: string
  mime: 'image/jpeg' | 'image/png'
  size: number
  /** What it shows, in the user's words. Agents can't see the picture itself, so this is how they know. */
  caption: string
}

/** Something the user has built, so the team can write and talk about it. See shared/projects.ts. */
export interface Project {
  id: string
  name: string
  /** One line on what it is. Every agent sees this, so it knows the project exists. */
  summary: string
  /** Everything worth knowing about it, in the user's words. An agent reads it when a task is about it. */
  brief: string
  links: ProjectLink[]
  shots: ProjectShot[]
  /** n8n workflows that make up this project. An agent reading the project is pointed at them. */
  workflows?: ProjectWorkflow[]
  /** GitHub repos with this project's code. An agent reading the project is pointed at them. */
  repos?: ProjectRepo[]
  /** Shared folders with this project's documents. An agent reading the project is pointed at them. */
  folders?: ProjectFolder[]
  /**
   * True when the user is happy for the businesses and people in it to be named in anything that goes out.
   * False keeps them unnamed in public: agents describe them by what they do instead.
   */
  namePublicly: boolean
  createdAt: number
  updatedAt: number
}

/** A project as the user types it. With an id it changes that project; without one it adds a new one. */
export interface ProjectInput {
  id?: string
  name: string
  summary: string
  brief: string
  links: ProjectLink[]
  workflows?: ProjectWorkflow[]
  repos?: ProjectRepo[]
  folders?: ProjectFolder[]
  namePublicly: boolean
}

export const BLOG_RULES_LIMIT = 6000

export const SEARCH_LIMITS = [5, 10, 20, 40] as const
export const DEFAULT_SEARCH_LIMIT = 20

/** How often a routine runs. The times are the user's own clock time. */
export interface RoutineWhen {
  every: 'day' | 'weekdays' | 'week'
  /** The day for a weekly routine: 0 is Sunday, 6 is Saturday. */
  day: number
  hour: number
  minute: number
}

/** What a routine has on Anthropic's cloud once it's been set up to run there. */
export interface RoutineCloud {
  /** The agent made for this routine on Anthropic's side. It carries the prompt and tools each run gets. */
  agentId: string
  /** The schedule on Anthropic's side that starts each run. */
  deploymentId: string
  /** A fingerprint of what was last sent, so it's only sent again when something changed. */
  sent: string
  paused: boolean
  /** Runs started after this moment haven't been brought onto the task board yet. ISO time. */
  since: string
  /** Runs already brought onto the board, newest last. */
  seen: string[]
}

/** A task the team starts by itself, over and over, at set times. */
export interface Routine {
  id: string
  title: string
  brief: string
  agent: AgentId
  when: RoutineWhen
  /** False while the user has paused it. */
  on: boolean
  createdAt: number
  /** Times that come round after this moment are still to run. Moved on by each run, and when it's switched back on. */
  dueFrom: number
  /** When it last started, wherever that was. */
  lastRunAt?: number
  /** The last thing that went wrong with it, in plain words. Cleared when it next works. */
  trouble?: string
  cloud?: RoutineCloud
}

export interface NewRoutineInput {
  title: string
  brief: string
  agent: AgentId
  when: RoutineWhen
}

export interface AppSnapshot {
  agents: AgentRuntimeState[]
  tasks: Task[]
  routines: Routine[]
  approvals: Approval[]
  leads: Lead[]
  notes: TeamNote[]
  projects: Project[]
  /** Folders on this computer that agents may read. */
  folders: SharedFolder[]
  connections: ConnectionStatus[]
  /** What sends timed posts while the computer is off. Null until the user has set it up. */
  sender: SenderStatus | null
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
  /** Take every finished task off the board. Answers with how many went. */
  clearFinished(): Promise<number>
  appInfo(): Promise<AppInfo>
  /** A newer version, if there is one. `fresh` asks again even when it was checked a moment ago. */
  checkForUpdate(fresh?: boolean): Promise<UpdateNews | null>
  /** Called when a new version starts downloading or is ready to put in place. */
  onUpdateNews(cb: (news: UpdateNews | null) => void): () => void
  /** Closes the app, puts the downloaded version in place and opens it again. False when nothing is ready. */
  restartToUpdate(): Promise<boolean>
  /** Save a copy of the office (not keys or sign-ins) where the user chooses. Answers with the path, or null. */
  exportOffice(): Promise<string | null>
  openDataFolder(): Promise<void>
  /** Stop work that's under way. The task stays on the board with what was written so far. */
  stopTask(id: string): Promise<void>
  /** Give a task in To do to one agent. */
  assignTask(id: string, agentId: string): Promise<void>
  retryTask(id: string): Promise<void>
  /** Send a follow-up on a finished task to the agent who did it. */
  followUpTask(id: string, text: string): Promise<void>
  /** Adds something for the team to remember, typed by the user. `about` is 'everyone' or one agent's id. */
  addNote(text: string, about: string): Promise<{ ok: boolean; error?: string }>
  /** Says yes to a note an agent suggested, so the team starts working from it. */
  keepNote(id: string): Promise<void>
  /** Removes a note, kept or suggested. */
  forgetNote(id: string): Promise<void>
  /** Adds a project, or changes one when `input.id` is given. Answers with its id, or why it couldn't be saved. */
  saveProject(input: ProjectInput): Promise<{ ok: boolean; id?: string; error?: string }>
  /** Removes a project and its screenshots. */
  deleteProject(id: string): Promise<void>
  /** Lets the user pick screenshots from their computer to keep with a project. Null when they closed the picker without choosing. */
  addProjectShots(projectId: string): Promise<{ ok: boolean; error?: string } | null>
  /** Changes what the user says a screenshot shows. */
  captionProjectShot(projectId: string, shotId: string, caption: string): Promise<void>
  removeProjectShot(projectId: string, shotId: string): Promise<void>
  /** A screenshot as a data: address to show, or null when it's gone. */
  projectShotPreview(projectId: string, shotId: string): Promise<string | null>
  decideApproval(id: string, approve: boolean, extras?: ApprovalExtras): Promise<void>
  /** Approves or turns down every post of a batch that's still waiting. Approved ones go out by themselves at their times. */
  decideBatch(batchId: string, approve: boolean): Promise<{ ok: boolean; error?: string }>
  /** Stops an approved post that hasn't gone out yet, or puts aside one that missed its time or failed. */
  cancelScheduled(id: string): Promise<{ ok: boolean; error?: string }>
  /** Sets the link to the picture on a post with a set time that hasn't gone out. An empty link takes it off. */
  setPictureLink(id: string, url: string): Promise<{ ok: boolean; error?: string }>
  /**
   * Changes the words of an item waiting for the user's OK, or of an approved one that failed to go out.
   * `null` puts back the agent's own words.
   */
  editApproval(id: string, content: string | null): Promise<{ ok: boolean; error?: string }>
  /** Try again to send an approved item that failed to go out, optionally with a different picture. */
  retryDelivery(id: string, extras?: ApprovalExtras): Promise<void>
  /**
   * Lets the user pick a picture or video from their computer to go out with a post.
   * Resolves with null when they closed the file picker without choosing.
   */
  attachMedia(approvalId: string): Promise<{ ok: boolean; error?: string } | null>
  removeMedia(approvalId: string): Promise<{ ok: boolean; error?: string }>
  /** The attached picture as a data: address to show, or null for a video or when there isn't one. */
  mediaPreview(approvalId: string): Promise<string | null>
  /** Makes the agent's picture, already turned into a PNG by the window, the file that goes out with the post. */
  useDesign(approvalId: string, png: Uint8Array): Promise<{ ok: boolean; error?: string }>
  /** Saves the agent's picture, as the PNG or JPEG the window made, wherever the user chooses. Gives back where it went, or null if they cancelled. */
  saveDesign(approvalId: string, picture: Uint8Array): Promise<string | null>
  /** Takes the agent's picture off the post for good. */
  removeDesign(approvalId: string): Promise<void>
  /**
   * Opens the browser to sign in to an account with the user's own keys for that service. Where a
   * service offers it, a sign-in the user made on the service's own site can be passed as `token` instead.
   * Instagram uses the same kind of keys as a Facebook Page: leave both empty to reuse the Page's.
   * Threads only takes a `token`.
   */
  connect(id: ConnectionId, clientId: string, clientSecret: string, token?: string): Promise<{ ok: boolean; error?: string }>
  /** Connects the user's own n8n with an API key they made there, so agents can read their workflows. */
  connectN8n(details: { url: string; apiKey: string }): Promise<{ ok: boolean; error?: string }>
  /** The user's n8n workflows by id and name, for linking to a project. Empty when n8n isn't connected. */
  n8nWorkflows(): Promise<{ ok: boolean; workflows: { id: string; name: string; active: boolean }[]; error?: string }>
  /** Asks the user to pick folders agents may read, and shares them. */
  addFolders(): Promise<{ ok: boolean; error?: string }>
  /** Stops sharing a folder. Nothing in it is touched. */
  removeFolder(id: string): Promise<void>
  /** Connects the user's GitHub with a fine-grained, read-only token they made there. */
  connectGithub(token: string): Promise<{ ok: boolean; error?: string }>
  /** The repos the user's GitHub token can see, for linking to a project. Empty when GitHub isn't connected. */
  githubRepos(): Promise<{ ok: boolean; repos: { id: string; description: string; private: boolean }[]; error?: string }>
  /** Signs in to the user's website as its admin, so approved blog posts can be put on it. */
  connectWebsite(details: WebsiteDetails): Promise<{ ok: boolean; error?: string }>
  /**
   * Puts the sender in the user's own Cloudflare account, or brings the one there up to date. The token is used
   * once and not kept. `taken` means another copy of the app set one up there: ask before passing `replace`.
   */
  setUpSender(token: string, replace: boolean): Promise<{ ok: boolean; error?: string; taken?: boolean }>
  /** Empties the sender and brings its posts back to this computer. `gone` is for one the user has deleted themselves. */
  stopSender(gone: boolean): Promise<{ ok: boolean; error?: string }>
  /** Asks the sender how its posts are getting on. */
  checkSender(): Promise<void>
  /** Signs in again with the keys already saved, for sign-ins that run out. */
  reconnect(id: ConnectionId): Promise<{ ok: boolean; error?: string }>
  disconnect(id: ConnectionId): Promise<void>
  /** Picks which of a connection's `choices` approved items go to. */
  chooseAccount(id: ConnectionId, choice: string): Promise<void>
  /** Adds a task the team starts by itself at set times. */
  addRoutine(input: NewRoutineInput): Promise<{ ok: boolean; error?: string }>
  /** Pauses a routine, or starts it again. */
  setRoutineOn(id: string, on: boolean): Promise<void>
  /** Starts a routine's task now, without waiting for its time. */
  runRoutineNow(id: string): Promise<void>
  deleteRoutine(id: string): Promise<void>
  /** Looks for work routines started on Anthropic's cloud since the app last looked. */
  checkRoutines(): Promise<void>
  setLeadStatus(id: string, status: LeadStatus): Promise<void>
  deleteLead(id: string): Promise<void>
  /** Saves the leads list as a spreadsheet file. Resolves with where it was saved, or null if cancelled. */
  exportLeads(): Promise<string | null>
  setApiKey(key: string): Promise<{ ok: boolean; error?: string }>
  /** Takes the key off this computer. Refused, with the reason, while routines on Anthropic's cloud can't be paused first. */
  clearApiKey(): Promise<{ ok: boolean; error?: string }>
  updateSettings(patch: Partial<Omit<Settings, 'hasApiKey'>>): Promise<void>
  copyText(text: string): Promise<void>
  /** Starts keeping a recording of the window on disk. */
  recordStart(shape: RecordShape): Promise<{ id: string; startedAt: number }>
  /** Writes a piece of footage at `position` in its file: the full-length video with labels, or the clean one for the sped-up version. */
  recordChunk(id: string, which: 'full' | 'clean', data: ArrayBuffer, position: number): Promise<void>
  /** Finishes the footage. `clean` is false when there's nothing to make a sped-up version from. */
  recordStop(id: string, seconds: number): Promise<{ ok: boolean; clean?: boolean }>
  /** Throws a recording away. */
  recordDiscard(id: string): Promise<void>
  /** Lets the user pick a music file of their own. Answers with its name, or null. */
  pickOwnMusic(id: string): Promise<string | null>
  /** One of the app's music tracks as a data address to play, or null. */
  musicPreview(music: MusicId): Promise<string | null>
  /** Makes the full-length MP4. Answers with where it was saved. */
  makeFullVideo(id: string, music: MusicChoice): Promise<string>
  /** Starts afresh on the pictures that go over the sped-up video. */
  spedOverlaysClear(id: string): Promise<void>
  /** Adds the next see-through picture (PNG) to go over the sped-up video, shown for `seconds`. */
  spedOverlay(id: string, png: ArrayBuffer, seconds: number): Promise<void>
  /** Makes the sped-up MP4 of `count` frames with those pictures on top. Answers with where it was saved. */
  makeSpedVideo(id: string, music: MusicChoice, count: number): Promise<string>
  /** Shows a made video in its folder. */
  showVideo(file: string): Promise<void>
  onVideoProgress(cb: (id: string, which: 'full' | 'sped', share: number) => void): () => void
}
