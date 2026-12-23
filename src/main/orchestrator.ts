import { randomUUID } from 'node:crypto'
import { matchAgentForTags } from '@shared/agents'
import { blogNotes } from '@shared/blog'
import { deliveryRoute, isPictureLink, lapsedRoute } from '@shared/delivery'
import { cleanEdit, type EditLesson } from '@shared/edits'
import { sameLead } from '@shared/leads'
import { takesMedia } from '@shared/media'
import { cleanNote, NOTES_MAX, notesFor, sameNote } from '@shared/memory'
import { documentText, findFolder, FOLDER_LIMITS, folderLabels, folderName, isDriveRoot, listingText, type FolderEntry } from '@shared/folders'
import { cleanProject, findShot, PROJECT_LIMITS, PROJECTS_MAX, sameProjectName } from '@shared/projects'
import { cleanRoutine, isDue, ROUTINES_MAX, runDay, runTitle } from '@shared/routines'
import { canFollowUp, pendingFollowUp } from '@shared/tasks'
import { describeTime, isLate, isScheduled, lacksPicture, NothingSentError, platformOf, PLATFORMS, postTextProblem } from '@shared/batches'
import { SenderRefusal, type PostHolder } from './sender'
import { BLOG_RULES_LIMIT, CLOUD_CAPS, DEFAULT_CLOUD_CAP } from '@shared/types'
import type {
  ApprovalExtras,
  AgentDefinition,
  AgentRuntimeState,
  AppSnapshot,
  Approval,
  ApprovalMedia,
  ConnectionStatus,
  EditedPiece,
  Lead,
  LeadStatus,
  NewRoutineInput,
  NewTaskInput,
  Project,
  ProjectInput,
  ProjectShot,
  Routine,
  RoutineCloud,
  Settings,
  Task,
  SharedFolder,
  TeamNote
} from '@shared/types'
import type { CloudSetup } from './cloud'
import { DETACH, Detached } from './detach'
import type { RunCallbacks, RunResult } from './runner'

/** Reads documents in a shared folder. Only ever reads. */
export interface FolderFiles {
  list(folder: SharedFolder, sub: string): Promise<{ entries: FolderEntry[]; more: boolean; sub: string }>
  read(folder: SharedFolder, path: string): Promise<{ path: string; text: string; pagesNote: string }>
}

/** Everything that's kept between runs of the app. */
export interface OfficeState {
  tasks: Task[]
  approvals: Approval[]
  /** Missing in files saved before the leads list existed. */
  leads?: Lead[]
  /** What the team remembers between tasks. Missing in files saved before memory existed. */
  notes?: TeamNote[]
  /** What the user has built, for the team to write about. Missing in files saved before projects existed. */
  projects?: Project[]
  /** Folders on this computer that agents may read. Missing in files saved before folders existed. */
  folders?: SharedFolder[]
  /** What the app has set up on Anthropic's cloud. Missing until the first task runs there. */
  cloud?: CloudSetup
  /** Tasks the team starts by itself at set times. Missing in files saved before routines existed. */
  routines?: Routine[]
  /** What deleted routines left on Anthropic's cloud, still to be cleared away there. */
  routineLeftovers?: RoutineCloud[]
  settings: Omit<Settings, 'hasApiKey'>
}

/** A run of a routine that Anthropic's cloud started, as the app finds it afterwards. */
export interface RoutineRun {
  id: string
  /** Where the work is. Missing when the run couldn't start. */
  sessionId: string | null
  /** When it started. */
  at: number
  /** Why it couldn't start, when it couldn't. */
  error?: string
}

export interface OrchestratorDeps {
  agents: AgentDefinition[]
  load(): OfficeState
  save(state: OfficeState): void
  getApiKey(): string | null
  run(
    apiKey: string,
    agent: AgentDefinition,
    task: Task,
    settings: Pick<Settings, 'model' | 'effort' | 'searchLimit' | 'blogRules' | 'runsOn' | 'cloudCap'> & { notes?: TeamNote[]; projects?: Project[]; n8n?: boolean; github?: boolean; folders?: SharedFolder[]; edits?: EditedPiece[] },
    cb: RunCallbacks,
    signal: AbortSignal
  ): Promise<RunResult>
  onChange(snap: AppSnapshot): void
  now?(): number
  /** The outside accounts the user has connected. */
  connections?(): ConnectionStatus[]
  /** True when an approved item can be sent through a connected account instead of being copied. */
  canDeliver?(approval: Approval): boolean
  /** Sends an approved item. Resolves with a line saying where it went from, or throws with why it didn't go. */
  /** `notes` is what the user wrote about the work: the brief and their follow-ups, never an agent's words. */
  deliver?(approval: Approval, taskTitle: string, notes: string): Promise<{ detail: string; link?: string; note?: string }>
  /** Holds timed posts and sends them while the computer is off. Left out, they only ever go out from here. */
  sender?: PostHolder
  /** Throws away the stored copy of a file attached to an approval, once it's no longer needed. */
  dropMedia?(approvalId: string): void
  /**
   * Puts a copy of a project screenshot on an approval as its picture. Gives back what to note on the
   * approval, or null when it couldn't be done (the file has gone, or this kind of post can't take it).
   */
  attachShot?(approval: Approval, projectId: string, shot: ProjectShot): ApprovalMedia | null
  /** Throws away the kept copy of a project screenshot. */
  dropShot?(projectId: string, shotId: string): void
  /** Throws away every kept screenshot of a project. */
  dropProject?(projectId: string): void
  /** What agents can read from the user's n8n, or null when it isn't connected. */
  n8n?(): RunCallbacks['n8n'] | null
  /** What agents can read from the user's GitHub, or null when it isn't connected. */
  github?(): RunCallbacks['github'] | null
  /** Reads documents in the folders the user shared. Left out, agents can't read folders. */
  folderFiles?: FolderFiles
  /** True where the computer treats File and file as the same name (Windows, Mac), so a folder isn't shared twice. */
  caseless?: boolean
  /**
   * True when something is keeping routines running on Anthropic's cloud while that's where the team works.
   * Then the office leaves the timing to it. Otherwise routines are started here, while the office is open.
   */
  cloudSchedules?: boolean
  /** Called after anything is saved, so whatever mirrors the office elsewhere can catch up. */
  onSaved?(): void
  /**
   * Looks at what the user changed in an agent's words for a preference worth remembering.
   * Resolves with nothing when there isn't one. Left out, edits are never learnt from.
   */
  learnFromEdit?(apiKey: string, channel: string, original: string, edited: string): Promise<EditLesson | null>
}

const LOG_LIMIT = 40
/** Why running work was cut short when the user pressed Stop, as opposed to the app closing or the task being deleted. */
const STOPPED = 'stopped'

/** The picture the user attached when approving, if it's a usable web address. Anything else is dropped. */
function pictureFrom(extras: ApprovalExtras | undefined): { imageUrl?: string } {
  const url = typeof extras?.imageUrl === 'string' ? extras.imageUrl.trim() : ''
  return isPictureLink(url) ? { imageUrl: url } : {}
}

/**
 * Owns the task board, the approval queue and what each agent is doing.
 * Everything that changes goes through here so the renderer always gets one consistent snapshot.
 */
export class Orchestrator {
  private tasks: Task[]
  private approvals: Approval[]
  private leads: Lead[]
  private notes: TeamNote[]
  private projects: Project[]
  private folders: SharedFolder[]
  private cloud: CloudSetup
  private routines: Routine[]
  private routineLeftovers: RoutineCloud[]
  private settings: Omit<Settings, 'hasApiKey'>
  private runtime = new Map<string, AgentRuntimeState>()
  private running = new Map<string, AbortController>()
  private emitTimer: ReturnType<typeof setTimeout> | null = null
  /** True while approved posts whose time has come are being sent, so two rounds never overlap. */
  private sendingDue = false

  constructor(private deps: OrchestratorDeps) {
    const state = deps.load()
    // Anything that was mid-flight when the app closed goes back on the board.
    // A follow-up stays with the agent who did the original work, and so does work that carried on
    // on Anthropic's cloud while the app was closed: the same agent picks it back up where it got to.
    this.tasks = state.tasks
      .map((t) => ({ ...t, followUps: t.followUps ?? [] }))
      .map((t) =>
        t.status === 'in-progress'
          ? { ...t, status: 'backlog', workedBy: pendingFollowUp(t) || t.cloud ? t.workedBy : null }
          : t
      )
    // A send that was cut off when the app closed may or may not have gone. Say so instead of guessing.
    this.approvals = state.approvals.map((a) =>
      a.delivery?.state === 'sending'
        ? {
            ...a,
            delivery: {
              state: 'failed',
              at: a.delivery.at,
              detail: "The app closed before this finished sending. Check whether it went before you try again."
            }
          }
        : a
    )
    this.leads = state.leads ?? []
    this.notes = state.notes ?? []
    this.projects = state.projects ?? []
    this.folders = state.folders ?? []
    this.cloud = state.cloud ?? { agents: {} }
    this.routines = state.routines ?? []
    this.routineLeftovers = state.routineLeftovers ?? []
    this.settings = state.settings
    for (const a of deps.agents) {
      this.runtime.set(a.id, { id: a.id, activity: 'resting', taskId: null, status: this.idleStatus(a.id), liveOutput: '', log: [] })
    }
  }

  /** What an agent with no task is up to: in the meeting room while anything of theirs needs the user's OK, otherwise resting. */
  private idleStatus(agentId: string): string {
    const waiting = this.approvals.some((a) => a.agentId === agentId && a.status === 'pending')
    return waiting ? 'Waiting for your OK' : 'Having a coffee'
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  snapshot(): AppSnapshot {
    return {
      agents: [...this.runtime.values()].map((r) => ({ ...r, log: [...r.log] })),
      tasks: this.tasks.map((t) => ({ ...t })),
      routines: this.routines.map((r) => ({ ...r })),
      approvals: this.approvals.map((a) => ({ ...a })),
      leads: this.leads.map((l) => ({ ...l })),
      notes: this.notes.map((n) => ({ ...n })),
      projects: this.projects.map((p) => ({ ...p, links: p.links.map((l) => ({ ...l })), shots: p.shots.map((x) => ({ ...x })) })),
      folders: this.folders.map((f) => ({ ...f })),
      connections: this.deps.connections?.() ?? [],
      sender: this.deps.sender?.status() ?? null,
      settings: { ...this.settings, hasApiKey: !!this.deps.getApiKey() }
    }
  }

  private persist(): void {
    this.deps.save({
      tasks: this.tasks,
      approvals: this.approvals,
      leads: this.leads,
      notes: this.notes,
      projects: this.projects,
      folders: this.folders,
      ...(this.cloud.environmentId ? { cloud: this.cloud } : {}),
      routines: this.routines,
      ...(this.routineLeftovers.length > 0 ? { routineLeftovers: this.routineLeftovers } : {}),
      settings: this.settings
    })
    this.deps.onSaved?.()
  }

  /** Batches updates so streaming text doesn't flood the renderer. */
  private emit(immediate = false): void {
    if (immediate) {
      if (this.emitTimer) clearTimeout(this.emitTimer)
      this.emitTimer = null
      this.deps.onChange(this.snapshot())
      return
    }
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.deps.onChange(this.snapshot())
    }, 80)
  }

  private updateTask(id: string, patch: Partial<Task>): void {
    this.tasks = this.tasks.map((t) => (t.id === id ? { ...t, ...patch, updatedAt: this.now() } : t))
  }

  private setAgent(id: string, patch: Partial<AgentRuntimeState>, logLine?: string): void {
    const cur = this.runtime.get(id)
    if (!cur) return
    const log = logLine ? [...cur.log, { at: this.now(), text: logLine }].slice(-LOG_LIMIT) : cur.log
    this.runtime.set(id, { ...cur, ...patch, log })
  }

  createTask(input: NewTaskInput): Task {
    const task: Task = {
      id: randomUUID(),
      title: input.title.trim(),
      brief: input.brief.trim(),
      assignee: input.assignee,
      workedBy: null,
      tags: input.tags.map((t) => t.toLowerCase().trim()).filter(Boolean),
      status: 'backlog',
      output: '',
      followUps: [],
      createdAt: this.now(),
      updatedAt: this.now()
    }
    this.tasks = [...this.tasks, task]
    this.persist()
    this.emit(true)
    this.schedule()
    return task
  }

  deleteTask(id: string): void {
    this.running.get(id)?.abort()
    this.tasks = this.tasks.filter((t) => t.id !== id)
    for (const a of this.approvals) {
      if (a.taskId === id && a.status === 'pending' && a.media) this.deps.dropMedia?.(a.id)
    }
    this.approvals = this.approvals.filter((a) => a.taskId !== id || a.status !== 'pending')
    this.persist()
    this.emit(true)
  }

  /**
   * Takes every finished task off the board in one go. Work that's waiting, under way, failed or still
   * owed a follow-up stays, and so does everything in Approvals, Leads and Memory that came from it.
   */
  clearFinished(): number {
    const going = (t: Task) => t.status !== 'done' || !!pendingFollowUp(t) || this.running.has(t.id)
    const before = this.tasks.length
    this.tasks = this.tasks.filter(going)
    const cleared = before - this.tasks.length
    if (cleared > 0) {
      this.persist()
      this.emit(true)
    }
    return cleared
  }

  /**
   * Stops work that's under way and leaves the task on the board, with what was written so far. Work on
   * Anthropic's cloud is told to stop there too.
   */
  stopTask(id: string): void {
    this.running.get(id)?.abort(STOPPED)
  }

  /** Gives a task in To do to one agent, who picks it up as soon as they're free. */
  assignTask(id: string, agentId: string): void {
    const task = this.tasks.find((t) => t.id === id)
    if (!task || task.status !== 'backlog') return
    if (!this.deps.agents.some((a) => a.id === agentId)) return
    this.updateTask(id, { assignee: agentId })
    this.persist()
    this.emit(true)
    this.schedule()
  }

  retryTask(id: string): void {
    const task = this.tasks.find((t) => t.id === id)
    if (!task) return
    if (pendingFollowUp(task) || task.cloud) {
      // Only the follow-up failed, so keep the earlier work and have the same agent try it again.
      // The same goes for work the app lost touch with on Anthropic's cloud: go back to it, don't start over.
      this.updateTask(id, { status: 'backlog', error: undefined })
    } else {
      this.updateTask(id, { status: 'backlog', error: undefined, output: '', followUps: [], workedBy: null })
    }
    this.persist()
    this.emit(true)
    this.schedule()
  }

  /**
   * Sends a finished task back to the agent who did it, with something more to do.
   * The agent sees the brief, what it wrote before and every earlier follow-up.
   */
  followUpTask(id: string, text: string): boolean {
    const ask = text.trim()
    const task = this.tasks.find((t) => t.id === id)
    if (!ask || !task || !canFollowUp(task)) return false
    this.updateTask(id, {
      status: 'backlog',
      error: undefined,
      followUps: [...task.followUps, { ask, reply: '', askedAt: this.now() }]
    })
    if (task.workedBy) this.setAgent(task.workedBy, {}, `You sent a follow-up on "${task.title}"`)
    this.persist()
    this.emit(true)
    this.schedule()
    return true
  }

  decideApproval(id: string, approve: boolean, extras?: ApprovalExtras): void {
    const pending = this.approvals.find((a) => a.id === id)
    if (!pending || pending.status !== 'pending') return
    const approval: Approval = {
      ...pending,
      status: approve ? 'approved' : 'rejected',
      decidedAt: this.now(),
      ...(approve ? pictureFrom(extras) : {}),
      ...(approve && extras?.draftOnly === true ? { draftOnly: true } : {})
    }
    // A post with a set time is approved with its batch, never sent straight off.
    if (approve && approval.sendAt !== undefined) return
    // A turned-down post's picture or video isn't going anywhere.
    if (!approve && approval.media) {
      delete approval.media
      this.deps.dropMedia?.(id)
    }
    // Nor is the picture its agent drew.
    if (!approve) delete approval.design
    this.approvals = this.approvals.map((a) => (a.id === id ? approval : a))
    this.setAgent(
      approval.agentId,
      this.isFree(approval.agentId) ? { status: this.idleStatus(approval.agentId) } : {},
      approve ? `You approved the ${approval.channel.toLowerCase()}` : `You turned down the ${approval.channel.toLowerCase()}`
    )
    this.settleTask(approval.taskId)
    this.persist()
    this.emit(true)
    if (approve && this.deps.canDeliver?.(approval)) void this.send(id)
    if (approve) this.learn(id)
  }

  /** A task is done once every approval it raised has been decided. */
  private settleTask(taskId: string): void {
    const stillPending = this.approvals.some((a) => a.taskId === taskId && a.status === 'pending')
    const task = this.tasks.find((t) => t.id === taskId)
    if (task && task.status === 'awaiting-approval' && !stillPending) this.updateTask(task.id, { status: 'done' })
  }

  /**
   * The user's one yes or no to a whole batch of posts. Approved posts wait for their times, and then
   * `sendDue` sends them. Posts already turned down one by one stay that way.
   */
  decideBatch(batchId: string, approve: boolean): { ok: true } | { problem: string } {
    const waiting = this.approvals.filter((a) => a.batch?.id === batchId && a.status === 'pending')
    if (waiting.length === 0) return { problem: 'This batch has already been decided.' }
    const now = this.now()
    const connections = this.deps.connections?.() ?? []
    if (approve) {
      const going = waiting.filter((a) => (a.sendAt ?? 0) > now)
      for (const a of going) {
        if (deliveryRoute(a, connections, now)) continue
        const platform = platformOf(a)
        const name = platform ? PLATFORMS[platform].name : a.channel
        return {
          problem: lapsedRoute(a, connections, now)
            ? `Your ${name} sign-in has run out. Connect it again in Settings first, or leave out its posts.`
            : `Connect ${name} in Settings first, or leave out its posts.`
        }
      }
      const bare = going.filter(lacksPicture).length
      if (bare > 0) return { problem: `${bare === 1 ? 'An Instagram post still needs' : `${bare} Instagram posts still need`} a picture link. Add it, or leave the post out.` }
      // Those whose time has passed count too. The user can still post them by hand but never without their picture.
      if (waiting.some((a) => a.design && !a.media && takesMedia(platformOf(a)))) return { problem: "A picture an agent designed isn't ready yet. Try approving again." }
    }
    this.approvals = this.approvals.map((a): Approval => {
      if (a.batch?.id !== batchId || a.status !== 'pending') return a
      const { design, media, ...rest } = a
      if (!approve) {
        // A turned-down post's pictures aren't going anywhere.
        if (media) this.deps.dropMedia?.(a.id)
        return { ...rest, status: 'rejected', decidedAt: now }
      }
      const route = deliveryRoute(a, connections, now)
      const approved: Approval = {
        ...rest,
        // Once the drawing has been made into the file that's posted, that file is all that's needed.
        ...(media ? { media } : design ? { design } : {}),
        status: 'approved',
        decidedAt: now,
        ...(route ? { sendAs: route.account } : {})
      }
      if ((a.sendAt ?? 0) > now) return approved
      // Its moment went by while the batch was waiting. The user decides whether it still makes sense.
      return { ...approved, delivery: { state: 'failed', at: now, detail: 'Its time had passed before you approved the batch, so it was left out.' } }
    })
    const { agentId, taskId } = waiting[0]
    const posts = `${waiting.length} ${waiting.length === 1 ? 'post' : 'posts'}`
    this.setAgent(
      agentId,
      this.isFree(agentId) ? { status: this.idleStatus(agentId) } : {},
      approve ? `You approved a batch of ${posts}` : `You turned down a batch of ${posts}`
    )
    this.settleTask(taskId)
    this.persist()
    this.emit(true)
    if (approve) for (const a of waiting) this.learn(a.id)
    if (approve) void this.syncHeld()
    return { ok: true }
  }

  /** The user's "don't post this one": an approved post still waiting for its time, or one that missed it or failed. */
  cancelScheduled(id: string): void {
    const approval = this.approvals.find((a) => a.id === id)
    if (!approval || approval.sendAt === undefined) return
    if (!isScheduled(approval) && !(approval.status === 'approved' && approval.delivery?.state === 'failed')) return
    this.approvals = this.approvals.map((a) => {
      if (a.id !== id) return a
      const { delivery: _gone, media: _file, design: _drawing, ...rest } = a
      return { ...rest, status: 'rejected', decidedAt: this.now() }
    })
    if (approval.media) this.deps.dropMedia?.(id)
    this.setAgent(approval.agentId, {}, `You took a ${approval.channel} off the schedule`)
    this.persist()
    this.emit(true)
  }

  /** Sets, changes or takes off the link to the picture of a timed post that hasn't gone out yet. */
  setPictureLink(id: string, raw: string): { ok: true } | { problem: string } {
    const approval = this.approvals.find((a) => a.id === id)
    if (!approval || approval.sendAt === undefined || !(approval.status === 'pending' || isScheduled(approval))) {
      return { problem: 'This has already gone out or been turned down.' }
    }
    const platform = platformOf(approval)
    if ((platform !== 'instagram' && platform !== 'threads') || approval.threads?.poll) return { problem: "A picture link can't go on this post." }
    const url = raw.trim()
    if (url && !isPictureLink(url)) return { problem: 'That needs to be a web address starting with https://' }
    if (!url && platform === 'instagram' && approval.status === 'approved') return { problem: 'An Instagram post needs a picture. Give another link, or take the post off the schedule.' }
    this.approvals = this.approvals.map((a) => {
      if (a.id !== id) return a
      const { imageUrl: _old, ...rest } = a
      return url ? { ...rest, imageUrl: url } : rest
    })
    this.persist()
    this.emit(true)
    return { ok: true }
  }

  /**
   * Sends every approved post whose time has come, one after another. Call it every minute or so. One that's
   * more than an hour late, because the computer was off or the app was closed, isn't sent: the user is told
   * and can still post it themselves.
   */
  async sendDue(): Promise<void> {
    if (this.sendingDue) return
    this.sendingDue = true
    try {
      const due = this.approvals
        .filter((a) => isScheduled(a) && !a.held && a.sendAt! <= this.now())
        .sort((a, b) => a.sendAt! - b.sendAt!)
        .map((a) => a.id)
      for (const id of due) {
        // Looked up afresh, because the user may have taken it off the schedule while an earlier one was going out.
        const approval = this.approvals.find((a) => a.id === id)
        if (!approval || !isScheduled(approval) || approval.held) continue
        if (isLate(approval.sendAt!, this.now())) {
          this.setDelivery(id, 'failed', this.missed(approval))
          this.setAgent(approval.agentId, {}, `A ${approval.channel} missed its time`)
          this.persist()
          this.emit(true)
          continue
        }
        await this.send(id)
      }
    } finally {
      this.sendingDue = false
    }
  }

  /** Has another go at sending an approved item that didn't go out. */
  retryDelivery(id: string, extras?: ApprovalExtras): void {
    const approval = this.approvals.find((a) => a.id === id)
    if (!approval || approval.status !== 'approved' || approval.delivery?.state !== 'failed') return
    const picture = pictureFrom(extras)
    if (picture.imageUrl) this.approvals = this.approvals.map((a) => (a.id === id ? { ...a, ...picture } : a))
    // If the account has gone or its sign-in has run out, sending says so.
    void this.send(id)
    // Changed after it failed, so there may be something new to learn from.
    this.learn(id)
  }

  /**
   * Changes the words of an item that hasn't gone out yet: one waiting for the user's OK, or an approved one
   * that failed to send. The agent's own words are kept so `null` can put them back.
   */
  editApproval(id: string, raw: unknown): { ok: true } | { problem: string } {
    const approval = this.approvals.find((a) => a.id === id)
    const open = approval && (approval.status === 'pending' || isScheduled(approval) || (approval.status === 'approved' && approval.delivery?.state === 'failed'))
    if (!approval || !open) return { problem: 'This has already gone out or been turned down, so it can no longer be changed.' }
    const original = approval.original ?? approval.content
    let content: string
    if (raw === null) {
      content = original
    } else {
      const clean = cleanEdit(raw)
      if (typeof clean !== 'string') return clean
      content = clean
    }
    if (content === approval.content) return { ok: true }
    // Nobody may be looking when a timed post goes out, so one the platform would refuse is caught now.
    const platform = platformOf(approval)
    const wrong = approval.sendAt !== undefined && platform ? postTextProblem(platform, content) : null
    if (wrong) return { problem: wrong }
    const changed: Approval = { ...approval, content }
    // Back to the agent's own words means there's nothing of the user's to keep track of.
    if (content === original) {
      delete changed.original
    } else {
      changed.original = original
    }
    delete changed.learned
    this.approvals = this.approvals.map((a) => (a.id === id ? changed : a))
    this.setAgent(
      approval.agentId,
      {},
      raw === null ? `You put back the ${approval.channel.toLowerCase()} as it was` : `You edited the ${approval.channel.toLowerCase()}`
    )
    this.persist()
    this.emit(true)
    return { ok: true }
  }

  /** What the user changed in a task's approvals, for the agent to see when it picks the task up again. */
  private editsFor(taskId: string): EditedPiece[] {
    return this.approvals
      .filter((a) => a.taskId === taskId && a.status !== 'rejected' && a.original !== undefined && a.original !== a.content)
      .map((a) => ({ channel: a.channel, destination: a.destination, original: a.original as string, content: a.content }))
  }

  /**
   * Once an edited item is approved, asks quietly whether the user's changes show a preference the team should
   * remember. Anything found is suggested as a note from the agent who wrote it, so it goes through the user's
   * usual OK. Nothing here can stop or hold up the item going out.
   */
  private learn(id: string): void {
    const approval = this.approvals.find((a) => a.id === id)
    if (!approval || approval.status !== 'approved' || approval.learned || approval.original === undefined) return
    const apiKey = this.deps.getApiKey()
    if (!apiKey || !this.deps.learnFromEdit) return
    this.approvals = this.approvals.map((a) => (a.id === id ? { ...a, learned: true } : a))
    this.persist()
    const { agentId, channel, original, content, taskId } = approval
    void this.deps
      .learnFromEdit(apiKey, channel, original, content)
      .then((lesson) => {
        if (!lesson) return
        const result = this.addNote(lesson.note, lesson.about === 'me' ? agentId : 'everyone', agentId, taskId)
        if ('outcome' in result && result.outcome !== 'known') {
          this.setAgent(
            agentId,
            {},
            result.outcome === 'suggested'
              ? 'Suggested a note for Memory from the changes you made'
              : 'Noted in Memory what you changed'
          )
          this.emit(true)
        }
      })
      .catch(() => {})
  }

  /**
   * Notes that the user attached a picture or video to an item, or took it off again. Only while
   * the item can still go out: waiting for a decision, or approved but not sent. The file itself
   * is the caller's to keep.
   */
  setApprovalMedia(id: string, media: ApprovalMedia | null): boolean {
    const approval = this.approvals.find((a) => a.id === id)
    if (!approval) return false
    const open = approval.status === 'pending' || isScheduled(approval) || (approval.status === 'approved' && approval.delivery?.state === 'failed')
    if (!open) return false
    this.approvals = this.approvals.map((a) => {
      if (a.id !== id) return a
      const { media: _old, ...rest } = a
      if (!media) return rest
      const kept: ApprovalMedia = { kind: media.kind, name: media.name, mime: media.mime, size: media.size }
      if (media.designed) kept.designed = true
      return { ...rest, media: kept }
    })
    this.persist()
    this.emit(true)
    return true
  }

  /** Takes the agent's own picture off an item that hasn't gone out yet. */
  removeDesign(id: string): boolean {
    const approval = this.approvals.find((a) => a.id === id)
    if (!approval?.design || approval.status !== 'pending') return false
    this.approvals = this.approvals.map((a) => {
      if (a.id !== id) return a
      const { design: _gone, ...rest } = a
      return rest
    })
    this.persist()
    this.emit(true)
    return true
  }

  private setDelivery(id: string, state: 'sending' | 'sent' | 'failed', detail: string, link?: string, note?: string): void {
    const delivery = { state, detail, at: this.now(), ...(link ? { link } : {}), ...(note ? { note } : {}) }
    this.approvals = this.approvals.map((a) => (a.id === id ? { ...a, delivery } : a))
  }

  /**
   * Sends one approved item through a connected account. This is the only place anything leaves
   * the app. It's only reached from the user's own Approve or Try again, or from `sendDue` at the time
   * that was on a post when the user approved it.
   */
  private async send(id: string): Promise<void> {
    const approval = this.approvals.find((a) => a.id === id)
    if (!approval || approval.status !== 'approved' || !this.deps.deliver) return
    if (approval.held || approval.delivery?.state === 'sending' || approval.delivery?.state === 'sent') return
    const what = approval.channel.toLowerCase()
    this.setDelivery(id, 'sending', 'Sending')
    this.persist()
    this.emit(true)
    try {
      const task = this.tasks.find((t) => t.id === approval.taskId)
      const { detail, link, note } = await this.deps.deliver(approval, task?.title ?? '', blogNotes(task))
      this.setDelivery(id, 'sent', detail, link, note)
      this.wentOut(approval)
      // Whoever was written to has now been contacted.
      const to = approval.destination.trim().toLowerCase()
      this.leads = this.leads.map((l) =>
        l.status === 'new' && l.email && l.email.toLowerCase() === to ? { ...l, status: 'contacted' } : l
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // Nothing went out and it isn't too late, for example because the computer has only just woken up. Leave it
      // on the schedule, and the next round has another go.
      if (err instanceof NothingSentError && approval.sendAt !== undefined && !isLate(approval.sendAt, this.now())) {
        this.approvals = this.approvals.map((a) => {
          if (a.id !== id) return a
          const { delivery: _notYet, ...rest } = a
          return rest
        })
        this.setAgent(approval.agentId, {}, `The ${what} hasn't gone out yet and will be tried again: ${message}`)
        this.persist()
        this.emit(true)
        return
      }
      this.setDelivery(id, 'failed', message)
      this.setAgent(approval.agentId, {}, `The ${what} to ${approval.destination} didn't go out: ${message}`)
    }
    this.persist()
    this.emit(true)
  }

  /** Clears up after an item that's out. */
  private wentOut(approval: Approval): void {
    // The stored copy of any attached file has done its job.
    if (approval.media) this.deps.dropMedia?.(approval.id)
    // The drawing it was made from isn't needed any more either and it would only weigh the saved state down.
    this.approvals = this.approvals.map((a) => {
      if (a.id !== approval.id || !a.design) return a
      const { design: _used, ...rest } = a
      return rest
    })
    this.setAgent(approval.agentId, {}, `The ${approval.channel.toLowerCase()} to ${approval.destination} went out`)
  }

  private missed(approval: Approval): string {
    return `This was due ${describeTime(approval.sendAt!, this.now())} and it couldn't go out within an hour of that. Try again posts it now.`
  }

  // Posts held by the sender in the user's Cloudflare account. A post is only ever in one place's hands. `held` is
  // written down before one is handed over and only taken off once the sender has certainly let go of it, so if the
  // connection drops in between, the post waits until the sender can be asked. It's never sent from both.

  /** Everything said to the sender goes through here one at a time, so two changes to a post can't cross. */
  private senderQueue: Promise<unknown> = Promise.resolve()

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.senderQueue.then(work, work)
    this.senderQueue = next.catch(() => {})
    return next
  }

  private setHeld(id: string, held: Approval['held'] | null): void {
    this.approvals = this.approvals.map((a) => {
      if (a.id !== id) return a
      const { held: _was, ...rest } = a
      return held ? { ...rest, held } : rest
    })
    this.persist()
  }

  /** Hears from the sender how its posts are getting on, then hands over any it should have. Call it every minute or so. */
  syncHeld(): Promise<void> {
    return this.inTurn(async () => {
      if (!this.deps.sender?.status()) return
      try {
        await this.hearFromSender(this.deps.sender)
        await this.handOver(this.deps.sender)
      } catch {
        // The sender couldn't be reached. Its status says why and the next round has another go.
      }
      this.emit(true)
    })
  }

  private async hearFromSender(sender: PostHolder): Promise<void> {
    const records = new Map((await sender.look()).map((r) => [r.id, r]))
    for (const approval of this.approvals.filter((a) => a.held)) {
      const record = records.get(approval.id)
      if (record?.state === 'waiting' || record?.state === 'sending') {
        if (approval.held !== 'held') this.setHeld(approval.id, 'held')
      } else if (record) {
        const sent = record.state === 'sent'
        this.setDelivery(approval.id, sent ? 'sent' : 'failed', record.late ? this.missed(approval) : record.detail, record.link, record.note)
        this.approvals = this.approvals.map((a) => (a.id === approval.id && a.delivery ? { ...a, delivery: { ...a.delivery, at: record.at } } : a))
        if (sent) this.wentOut(approval)
        else this.setAgent(approval.agentId, {}, `The ${approval.channel.toLowerCase()} to ${approval.destination} didn't go out`)
        // Saved here before the sender is told it can forget.
        this.setHeld(approval.id, null)
      } else {
        // It isn't there. One that never arrived can be handed over again. One that did and has since gone from
        // there, past its time, may have been posted, so the user has to look.
        if (approval.held === 'held' && approval.sendAt! <= this.now()) this.loseTrack(approval.id)
        // One that never arrived could still be on its way. This makes sure it's turned away if it is.
        else await sender.takeBack(approval.id)
        this.setHeld(approval.id, null)
      }
    }
    // Whatever's finished there has been noted here, now or in an earlier round that was cut short.
    for (const record of records.values()) {
      const approval = this.approvals.find((a) => a.id === record.id)
      // Nothing should be waiting there that this app doesn't count as held. If something is, it isn't to go out.
      if (record.state === 'waiting' && !approval?.held) await sender.takeBack(record.id)
      if ((record.state === 'sent' || record.state === 'failed') && !approval?.held) await sender.forget(record.id)
    }
  }

  private loseTrack(id: string): void {
    this.setDelivery(id, 'failed', "Your sender on Cloudflare lost track of this. Check your account before you try again, in case it did go out.")
  }

  private async handOver(sender: PostHolder): Promise<void> {
    const ready = (a: Approval) => isScheduled(a) && !a.held && a.sendAt! > this.now() && sender.takes(a)
    const going = this.approvals.filter(ready)
    const platforms = [...going, ...this.approvals.filter((a) => a.held)].map((a) => platformOf(a) ?? '')
    await sender.signIns(new Set(platforms))
    for (const { id } of going) {
      // Looked up afresh, because the user may have changed it or taken it off the schedule meanwhile.
      const approval = this.approvals.find((a) => a.id === id)
      if (!approval || !ready(approval)) continue
      const { channel, destination, content, imageUrl, threads, sendAs, media, sendAt } = approval
      const task = this.tasks.find((t) => t.id === approval.taskId)
      this.setHeld(id, 'going')
      try {
        await sender.hold({
          id,
          approval: { channel, destination, content, imageUrl, threads, sendAs, media, sendAt: sendAt! },
          title: task?.title ?? '',
          notes: blogNotes(task)
        })
        this.setHeld(id, 'held')
      } catch (err) {
        if (!(err instanceof SenderRefusal)) throw err
        // It certainly isn't there, so it can wait here instead.
        this.setHeld(id, null)
        this.setAgent(approval.agentId, {}, `Your sender couldn't take a ${approval.channel.toLowerCase()}: ${err.message}`)
      }
    }
  }

  /**
   * Makes a change to a post. If the sender has it, gets it back first and hands the changed one over again
   * afterwards. When it can't be got back nothing is changed and the answer says why.
   */
  async changePost<T>(id: string, change: () => T): Promise<T | { problem: string }> {
    if (!this.approvals.some((a) => a.id === id && a.held)) return change()
    const result = await this.inTurn(async () => {
      if (this.approvals.some((a) => a.id === id && a.held)) {
        try {
          await this.deps.sender!.takeBack(id)
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err)
          return { problem: err instanceof SenderRefusal ? why : `${why} Nothing was changed and the post may still go out as it is.` }
        }
        this.setHeld(id, null)
      }
      return change()
    })
    void this.syncHeld()
    return result
  }

  /** Switches the sender off. `clear` empties it and only when that has worked do its posts come back here. */
  async stopSender(clear: () => Promise<void>, gone: boolean): Promise<void> {
    await this.syncHeld()
    await this.inTurn(async () => {
      await clear()
      for (const approval of this.approvals.filter((a) => a.held)) {
        // With the sender deleted there's nobody to ask whether one whose time has come went out.
        if (gone && approval.sendAt! <= this.now()) this.loseTrack(approval.id)
        this.setHeld(approval.id, null)
      }
      this.emit(true)
    })
  }

  setLeadStatus(id: string, status: LeadStatus): void {
    if (!this.leads.some((l) => l.id === id)) return
    this.leads = this.leads.map((l) => (l.id === id ? { ...l, status } : l))
    this.persist()
    this.emit(true)
  }

  deleteLead(id: string): void {
    this.leads = this.leads.filter((l) => l.id !== id)
    this.persist()
    this.emit(true)
  }

  /**
   * Adds something for the team to remember. From the user it's kept at once. From an agent it waits for
   * the user's OK unless they've chosen to have agents' notes kept straight away.
   * Says what became of it, or why it couldn't be kept.
   */
  addNote(raw: unknown, about: string, from: 'user' | string = 'user', taskId?: string): { outcome: 'kept' | 'suggested' | 'known' } | { problem: string } {
    const text = cleanNote(raw)
    if (typeof text !== 'string') return text
    const audience = about === 'everyone' || this.deps.agents.some((a) => a.id === about) ? about : null
    if (!audience) return { problem: 'A note is for everyone or for one of the agents.' }
    if (this.notes.some((n) => sameNote(n, { text, about: audience }))) return { outcome: 'known' }
    if (this.notes.length >= NOTES_MAX) {
      return { problem: `The team's memory is full at ${NOTES_MAX} notes. Remove some that no longer apply first.` }
    }
    const status = from === 'user' || this.settings.memoryMode === 'keep' ? 'kept' : 'suggested'
    const note: TeamNote = { id: randomUUID(), text, about: audience, from, status, createdAt: this.now(), ...(taskId ? { taskId } : {}) }
    this.notes = [...this.notes, note]
    this.persist()
    this.emit(true)
    return { outcome: status }
  }

  /** The user's yes to a note an agent suggested. */
  keepNote(id: string): void {
    if (!this.notes.some((n) => n.id === id && n.status === 'suggested')) return
    this.notes = this.notes.map((n) => (n.id === id ? { ...n, status: 'kept' } : n))
    this.persist()
    this.emit(true)
  }

  forgetNote(id: string): void {
    if (!this.notes.some((n) => n.id === id)) return
    this.notes = this.notes.filter((n) => n.id !== id)
    this.persist()
    this.emit(true)
  }

  /** Adds a project, or changes one when `input.id` names it. Gives back its id, or why it couldn't be saved. */
  saveProject(input: ProjectInput): { id: string } | { problem: string } {
    const clean = cleanProject(input)
    if ('problem' in clean) return clean
    const id = typeof input.id === 'string' && input.id ? input.id : null
    const existing = id ? this.projects.find((p) => p.id === id) : undefined
    if (id && !existing) return { problem: 'That project has been removed.' }
    if (this.projects.some((p) => p.id !== id && sameProjectName(p.name, clean.name))) {
      return { problem: `There's already a project called "${clean.name}". Give this one another name.` }
    }
    const now = this.now()
    if (existing) {
      this.projects = this.projects.map((p) => (p.id === existing.id ? { ...p, ...clean, updatedAt: now } : p))
    } else {
      if (this.projects.length >= PROJECTS_MAX) return { problem: `You can keep up to ${PROJECTS_MAX} projects. Remove one that's done with first.` }
      this.projects = [...this.projects, { id: randomUUID(), ...clean, shots: [], createdAt: now, updatedAt: now }]
    }
    this.persist()
    this.emit(true)
    return { id: existing?.id ?? this.projects[this.projects.length - 1].id }
  }

  /** Shares folders with the team. Gives back why not, when a folder can't be shared. */
  addFolders(paths: string[]): { problem?: string } {
    const same = (a: string, b: string) => (this.deps.caseless ? a.toLowerCase() === b.toLowerCase() : a === b)
    let problem: string | undefined
    for (const raw of paths) {
      const path = raw.trim().replace(/[\\/]+$/, '') || raw.trim()
      if (!path) continue
      if (isDriveRoot(raw)) {
        problem = "A whole drive is too much to share. Pick the folders with the documents agents should read."
        continue
      }
      if (this.folders.some((f) => same(f.path, path))) continue
      if (this.folders.length >= FOLDER_LIMITS.folders) {
        problem = `You can share up to ${FOLDER_LIMITS.folders} folders. Remove one first.`
        break
      }
      this.folders = [...this.folders, { id: randomUUID(), path, name: folderName(path), addedAt: this.now() }]
    }
    this.persist()
    this.emit(true)
    return problem ? { problem } : {}
  }

  /** Stops sharing a folder, and unlinks it from projects. Nothing in the folder is touched. */
  removeFolder(id: string): void {
    if (!this.folders.some((f) => f.id === id)) return
    this.folders = this.folders.filter((f) => f.id !== id)
    this.projects = this.projects.map((p) => (p.folders?.some((f) => f.id === id) ? { ...p, folders: p.folders.filter((f) => f.id !== id) } : p))
    this.persist()
    this.emit(true)
  }

  /** What agents can ask of the shared folders, answered in words they read. Null when none are shared. */
  private folderReader(): RunCallbacks['folders'] | undefined {
    const files = this.deps.folderFiles
    if (!files || this.folders.length === 0) return undefined
    const folders = [...this.folders]
    const labels = folderLabels(folders)
    const pick = (ref: string) => {
      const found = findFolder(folders, ref)
      if (!found) throw new Error(`There's no shared folder called "${ref}". The folders are ${[...labels.values()].map((l) => `"${l}"`).join(', ')}.`)
      return found
    }
    return {
      list: async (ref, sub) => {
        const chosen = ref.trim() ? [pick(ref)] : folders
        const parts: string[] = []
        for (const f of chosen) {
          const { entries, more, sub: where } = await files.list(f, ref.trim() ? sub : '')
          parts.push(listingText(labels.get(f.id)!, where, entries, more))
        }
        return parts.join('\n\n')
      },
      read: async (ref, path) => {
        const f = pick(ref)
        const doc = await files.read(f, path)
        return documentText(labels.get(f.id)!, doc.path, doc.text, doc.pagesNote)
      }
    }
  }

  deleteProject(id: string): void {
    if (!this.projects.some((p) => p.id === id)) return
    this.projects = this.projects.filter((p) => p.id !== id)
    this.deps.dropProject?.(id)
    this.persist()
    this.emit(true)
  }

  /** The project with this id, if there is one. */
  project(id: string): Project | undefined {
    const found = this.projects.find((p) => p.id === id)
    return found ? { ...found, shots: found.shots.map((x) => ({ ...x })) } : undefined
  }

  /** How many more screenshots this project can take. */
  roomForShots(projectId: string): number {
    const project = this.projects.find((p) => p.id === projectId)
    return project ? Math.max(0, PROJECT_LIMITS.shots - project.shots.length) : 0
  }

  /** Notes screenshots whose files have been kept. Any there isn't room for are refused and their files dropped. */
  addProjectShots(projectId: string, shots: ProjectShot[]): number {
    const room = this.roomForShots(projectId)
    const kept = shots.slice(0, room)
    for (const extra of shots.slice(room)) this.deps.dropShot?.(projectId, extra.id)
    if (kept.length === 0) return 0
    this.projects = this.projects.map((p) => (p.id === projectId ? { ...p, shots: [...p.shots, ...kept], updatedAt: this.now() } : p))
    this.persist()
    this.emit(true)
    return kept.length
  }

  captionProjectShot(projectId: string, shotId: string, raw: string): void {
    const caption = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, PROJECT_LIMITS.caption)
    const project = this.projects.find((p) => p.id === projectId)
    const shot = project?.shots.find((x) => x.id === shotId)
    if (!project || !shot || shot.caption === caption) return
    this.projects = this.projects.map((p) =>
      p.id === projectId ? { ...p, shots: p.shots.map((x) => (x.id === shotId ? { ...x, caption } : x)), updatedAt: this.now() } : p
    )
    this.persist()
    this.emit(true)
  }

  removeProjectShot(projectId: string, shotId: string): void {
    const project = this.projects.find((p) => p.id === projectId)
    if (!project?.shots.some((x) => x.id === shotId)) return
    this.projects = this.projects.map((p) => (p.id === projectId ? { ...p, shots: p.shots.filter((x) => x.id !== shotId), updatedAt: this.now() } : p))
    this.deps.dropShot?.(projectId, shotId)
    this.persist()
    this.emit(true)
  }

  updateSettings(patch: Partial<Omit<Settings, 'hasApiKey'>>): void {
    const ranOn = this.settings.runsOn ?? 'computer'
    this.settings = { ...this.settings, ...patch }
    this.settings.blogRules = String(this.settings.blogRules ?? '').slice(0, BLOG_RULES_LIMIT)
    this.settings.memoryMode = this.settings.memoryMode === 'keep' ? 'keep' : 'ask'
    this.settings.runsOn = this.settings.runsOn === 'cloud' ? 'cloud' : 'computer'
    this.settings.checkUpdates = this.settings.checkUpdates !== false
    const cap = Number(this.settings.cloudCap)
    this.settings.cloudCap = (CLOUD_CAPS as readonly number[]).includes(cap) ? cap : DEFAULT_CLOUD_CAP
    // Moving the team starts every routine's clock afresh, so nothing runs in both places for the same time.
    if (this.settings.runsOn !== ranOn) this.routines = this.routines.map((r) => ({ ...r, dueFrom: this.now() }))
    this.persist()
    this.emit(true)
    this.schedule()
  }

  // Routines: tasks the team starts by itself at set times.

  addRoutine(input: NewRoutineInput): { ok: true } | { problem: string } {
    const clean = cleanRoutine(input, this.deps.agents.map((a) => a.id))
    if (typeof clean === 'string') return { problem: clean }
    if (this.routines.length >= ROUTINES_MAX) {
      return { problem: `That's the most routines the office keeps (${ROUTINES_MAX}). Delete one you no longer need first.` }
    }
    const now = this.now()
    this.routines = [...this.routines, { id: randomUUID(), ...clean, on: true, createdAt: now, dueFrom: now }]
    this.persist()
    this.emit(true)
    return { ok: true }
  }

  private patchRoutine(id: string, patch: Partial<Routine>): void {
    this.routines = this.routines.map((r) => (r.id === id ? { ...r, ...patch } : r))
  }

  /** Pauses a routine or starts it again. Starting again counts from now: times missed while paused aren't made up. */
  setRoutineOn(id: string, on: boolean): void {
    if (!this.routines.some((r) => r.id === id)) return
    this.patchRoutine(id, { on: !!on, ...(on ? { dueFrom: this.now(), trouble: undefined } : {}) })
    this.persist()
    this.emit(true)
  }

  deleteRoutine(id: string): void {
    const routine = this.routines.find((r) => r.id === id)
    if (!routine) return
    this.routines = this.routines.filter((r) => r.id !== id)
    // Its schedule on Anthropic's side has to be stopped too. Kept until that's been done.
    if (routine.cloud) this.routineLeftovers = [...this.routineLeftovers, routine.cloud]
    this.persist()
    this.emit(true)
  }

  private startRoutineTask(routine: Routine, at: number, cloud?: { sessionId: string }): void {
    const task: Task = {
      id: randomUUID(),
      title: runTitle(routine, at),
      brief: routine.brief,
      assignee: routine.agent,
      // Work Anthropic's cloud has already started belongs to the routine's agent, who goes and picks it up.
      workedBy: cloud ? routine.agent : null,
      tags: [],
      status: 'backlog',
      output: '',
      followUps: [],
      routineId: routine.id,
      ...(cloud ? { cloud: { sessionId: cloud.sessionId, handled: [], queued: 0 } } : {}),
      createdAt: this.now(),
      updatedAt: this.now()
    }
    this.tasks = [...this.tasks, task]
  }

  /** Starts a routine's task now, whatever the time. Its usual times aren't affected. */
  runRoutineNow(id: string): void {
    const routine = this.routines.find((r) => r.id === id)
    if (!routine) return
    this.startRoutineTask(routine, this.now())
    this.patchRoutine(id, { lastRunAt: this.now() })
    this.persist()
    this.emit(true)
    this.schedule()
  }

  /** True when routines are being started on Anthropic's cloud, so this computer leaves the timing alone. */
  private routinesOnCloud(): boolean {
    return !!this.deps.cloudSchedules && this.settings.runsOn === 'cloud'
  }

  /**
   * Starts every routine whose time has come round, when the team works on this computer. Call it every
   * minute or so. A routine whose time passed while the office was closed runs once, however many it missed.
   */
  fireDue(): void {
    if (this.routinesOnCloud() || !this.deps.getApiKey()) return
    const now = this.now()
    const due = this.routines.filter((r) => isDue(r, now))
    if (due.length === 0) return
    for (const routine of due) {
      this.startRoutineTask(routine, now)
      this.patchRoutine(routine.id, { lastRunAt: now, dueFrom: now, trouble: undefined })
    }
    this.persist()
    this.emit(true)
    this.schedule()
  }

  /** What whoever keeps the routines going on Anthropic's cloud needs to know. */
  routineState(): { routines: Routine[]; leftovers: RoutineCloud[]; setup: CloudSetup } {
    return {
      routines: this.routines.map((r) => ({ ...r })),
      leftovers: [...this.routineLeftovers],
      setup: { ...this.cloud, agents: { ...this.cloud.agents } }
    }
  }

  saveCloudSetup(setup: CloudSetup): void {
    this.cloud = setup
    this.persist()
  }

  /** Notes what a routine has on Anthropic's cloud, or that it has nothing there any more. */
  setRoutineCloud(id: string, cloud: RoutineCloud | undefined): void {
    if (!this.routines.some((r) => r.id === id)) {
      // Deleted while its schedule was being set up. Leave what was made to be cleared away.
      if (cloud) this.routineLeftovers = [...this.routineLeftovers, cloud]
    } else {
      this.patchRoutine(id, { cloud })
    }
    this.persist()
    this.emit()
  }

  setRoutineTrouble(id: string, trouble: string | undefined): void {
    const routine = this.routines.find((r) => r.id === id)
    if (!routine || routine.trouble === trouble) return
    this.patchRoutine(id, { trouble })
    this.persist()
    this.emit()
  }

  /** A deleted routine's schedule has been stopped on Anthropic's side. */
  dropRoutineLeftover(deploymentId: string): void {
    this.routineLeftovers = this.routineLeftovers.filter((l) => l.deploymentId !== deploymentId)
    this.persist()
  }

  /**
   * Brings the runs Anthropic's cloud started for a routine onto the task board, oldest first. Each becomes
   * a task whose work is already under way there. A run that's been brought in before is left alone.
   */
  takeRoutineRuns(id: string, runs: RoutineRun[]): void {
    const routine = this.routines.find((r) => r.id === id)
    if (!routine?.cloud) return
    const fresh = runs.filter((run) => !routine.cloud!.seen.includes(run.id)).sort((a, b) => a.at - b.at)
    if (fresh.length === 0) return
    let trouble = routine.trouble
    let paused = routine.cloud.paused
    for (const run of fresh) {
      if (run.sessionId) {
        this.startRoutineTask(routine, run.at, { sessionId: run.sessionId })
        trouble = undefined
      } else {
        trouble = `Anthropic couldn't start this on ${runDay(run.at)}: ${run.error || 'no reason given'}`
        // Anthropic stops a schedule it can't start. Marked so it's switched back on at the next look.
        paused = true
      }
    }
    const latest = fresh[fresh.length - 1].at
    this.patchRoutine(id, {
      lastRunAt: Math.max(routine.lastRunAt ?? 0, latest),
      dueFrom: Math.max(routine.dueFrom, latest),
      trouble,
      cloud: {
        ...routine.cloud,
        paused,
        since: new Date(Math.max(Date.parse(routine.cloud.since) || 0, latest)).toISOString(),
        seen: [...routine.cloud.seen, ...fresh.map((run) => run.id)].slice(-100)
      }
    })
    this.persist()
    this.emit(true)
    this.schedule()
  }

  /** Call after the API key changes. */
  refresh(): void {
    this.emit(true)
    this.schedule()
  }

  /**
   * Hands backlog tasks to free agents. Assigned tasks always go to their assignee.
   * Unassigned tasks are only picked up when autopilot is on and an agent's tags match.
   */
  schedule(): void {
    const apiKey = this.deps.getApiKey()
    if (!apiKey) return
    for (const task of this.tasks) {
      if (task.status !== 'backlog') continue
      let agent: AgentDefinition | null = null
      if ((pendingFollowUp(task) || task.cloud) && task.workedBy) {
        agent = this.deps.agents.find((a) => a.id === task.workedBy) ?? null
      } else if (task.assignee) {
        agent = this.deps.agents.find((a) => a.id === task.assignee) ?? null
      } else if (this.settings.autopilot) {
        const free = this.deps.agents.filter((a) => this.isFree(a.id))
        agent = matchAgentForTags(task.tags, free)
      }
      if (!agent || !this.isFree(agent.id)) continue
      void this.start(agent, task, apiKey)
    }
  }

  private isFree(agentId: string): boolean {
    const r = this.runtime.get(agentId)
    return !!r && r.taskId === null
  }

  private async start(agent: AgentDefinition, task: Task, apiKey: string): Promise<void> {
    const controller = new AbortController()
    this.running.set(task.id, controller)
    const followUp = !!pendingFollowUp(task)
    /** Work that's already under way on Anthropic's cloud, from before the app was last closed. */
    const goingBack = !!task.cloud
    // A follow-up keeps the earlier output; a fresh run starts from nothing.
    this.updateTask(task.id, { status: 'in-progress', workedBy: agent.id, error: undefined, ...(followUp ? {} : { output: '' }) })
    this.setAgent(
      agent.id,
      { activity: 'thinking', taskId: task.id, status: `Starting "${task.title}"`, liveOutput: '' },
      goingBack
        ? `Went back to "${task.title}" on Anthropic's cloud`
        : followUp
        ? `Picked up your follow-up on "${task.title}"`
        : task.assignee
          ? `Picked up "${task.title}"`
          : `Spotted "${task.title}" on the board and took it on`
    )
    this.persist()
    this.emit(true)

    const n8n = this.deps.n8n?.() ?? undefined
    const github = this.deps.github?.() ?? undefined
    const folders = this.folderReader()
    try {
      const result = await this.deps.run(
        apiKey,
        agent,
        task,
        {
          model: this.settings.model,
          effort: this.settings.effort,
          searchLimit: this.settings.searchLimit,
          blogRules: this.settings.blogRules,
          runsOn: this.settings.runsOn,
          cloudCap: this.settings.cloudCap,
          // The notes as they stand when the work starts. A note kept halfway through applies from the next task.
          notes: notesFor(agent.id, this.notes),
          projects: this.projects,
          n8n: !!n8n,
          github: !!github,
          ...(folders ? { folders: [...this.folders] } : {}),
          edits: this.editsFor(task.id)
        },
        {
          onStatus: (activity, status) => {
            const cur = this.runtime.get(agent.id)
            const changed = cur?.status !== status
            this.setAgent(agent.id, { activity, status }, changed ? status : undefined)
            this.emit()
          },
          onText: (delta) => {
            const cur = this.runtime.get(agent.id)
            this.setAgent(agent.id, { liveOutput: (cur?.liveOutput ?? '') + delta })
            this.emit()
          },
          onApprovalRequest: ({ screenshot, ...req }) => {
            const approval: Approval = {
              id: randomUUID(),
              taskId: task.id,
              agentId: agent.id,
              ...req,
              status: 'pending',
              createdAt: this.now()
            }
            // A screenshot of one of the user's projects goes on as the post's picture, as if they'd attached it.
            const found = screenshot ? findShot(screenshot, this.projects) : undefined
            if (found) {
              const media = this.deps.attachShot?.(approval, found.project.id, found.shot)
              if (media) approval.media = media
            }
            this.approvals = [...this.approvals, approval]
            this.setAgent(agent.id, {}, `Asked for your OK on a ${req.channel.toLowerCase()}`)
            this.persist()
            this.emit(true)
            return approval.id
          },
          onBatchRequest: ({ name, reason, posts }) => {
            const batch = { id: randomUUID(), name }
            const createdAt = this.now()
            this.approvals = [
              ...this.approvals,
              ...posts.map((post): Approval => ({
                id: randomUUID(),
                taskId: task.id,
                agentId: agent.id,
                reason,
                status: 'pending',
                createdAt,
                batch,
                ...post
              }))
            ]
            this.setAgent(agent.id, {}, `Asked for your OK on a batch of ${posts.length} posts`)
            this.persist()
            this.emit(true)
          },
          onSaveLead: (found) => {
            if (this.leads.some((l) => sameLead(l, found))) return { saved: false, total: this.leads.length }
            const lead: Lead = {
              id: randomUUID(),
              ...found,
              status: 'new',
              foundBy: agent.id,
              taskId: task.id,
              createdAt: this.now()
            }
            this.leads = [...this.leads, lead]
            this.setAgent(agent.id, {}, `Added ${found.name || found.company} to the leads list`)
            this.persist()
            this.emit(true)
            return { saved: true, total: this.leads.length }
          },
          getLeads: () => this.leads.map((l) => ({ ...l })),
          getProjects: () => this.projects,
          ...(n8n ? { n8n } : {}),
          ...(github ? { github } : {}),
          ...(folders ? { folders } : {}),
          onRemember: (text, about) => {
            const result = this.addNote(text, about === 'me' ? agent.id : 'everyone', agent.id, task.id)
            if ('outcome' in result && result.outcome !== 'known') {
              this.setAgent(agent.id, {}, result.outcome === 'kept' ? 'Made a note for next time' : 'Suggested a note for the team to remember')
              this.emit(true)
            }
            return result
          },
          cloud: {
            setup: () => ({ ...this.cloud, agents: { ...this.cloud.agents } }),
            saveSetup: (setup) => {
              this.cloud = setup
              this.persist()
            },
            saveRun: (run) => {
              // Not through updateTask: where the work lives isn't a change the board should re-sort on.
              this.tasks = this.tasks.map((t) => {
                if (t.id !== task.id) return t
                const { cloud: _was, ...rest } = t
                return run ? { ...rest, cloud: run } : rest
              })
              this.persist()
            }
          }
        },
        controller.signal
      )
      if (!this.tasks.some((t) => t.id === task.id)) return // deleted while running
      const pending = this.approvals.some((a) => a.taskId === task.id && a.status === 'pending')
      if (followUp) {
        const current = this.tasks.find((t) => t.id === task.id)
        const followUps = (current?.followUps ?? []).map((f, i, all) =>
          i === all.length - 1 ? { ...f, reply: result.output || '(No written reply.)' } : f
        )
        this.updateTask(task.id, { status: pending ? 'awaiting-approval' : 'done', followUps })
      } else {
        this.updateTask(task.id, { status: pending ? 'awaiting-approval' : 'done', output: result.output })
      }
      this.setAgent(
        agent.id,
        { activity: 'resting', taskId: null, status: this.idleStatus(agent.id) },
        pending
          ? `Finished "${task.title}" and is waiting for your OK`
          : followUp
            ? `Answered your follow-up on "${task.title}"`
            : `Finished "${task.title}"`
      )
    } catch (err) {
      // The app is closing and the work is carrying on without it. Leave everything as it is for next time.
      if (err instanceof Detached || controller.signal.reason === DETACH) return
      if (controller.signal.reason === STOPPED) {
        if (this.tasks.some((t) => t.id === task.id)) {
          // Keep what was written before the stop. A follow-up's earlier work is already on the task.
          const written = this.runtime.get(agent.id)?.liveOutput.trim() ?? ''
          this.updateTask(task.id, {
            status: 'failed',
            error: 'You stopped this. Try again starts it from the beginning.',
            ...(!followUp && written ? { output: written } : {})
          })
        }
        this.setAgent(agent.id, { activity: 'resting', taskId: null, status: this.idleStatus(agent.id) }, `Stopped "${task.title}" when you asked`)
        return
      }
      const message = err instanceof Error ? err.message : String(err)
      if (this.tasks.some((t) => t.id === task.id)) {
        this.updateTask(task.id, { status: 'failed', error: message })
      }
      this.setAgent(agent.id, { activity: 'resting', taskId: null, status: 'Something went wrong' }, `Hit a problem: ${message}`)
    } finally {
      this.running.delete(task.id)
      this.persist()
      this.emit(true)
      this.schedule()
    }
  }

  /** Called when the app is closing. Work on this computer stops. Work on Anthropic's cloud is only left to get on with it. */
  stopAll(): void {
    for (const c of this.running.values()) c.abort(DETACH)
  }
}
