import { matchAgentForTags } from './agents'
import { editsNote } from './edits'
import type { AgentDefinition, EditedPiece, FollowUp, Task, TaskStatus } from './types'

/** The columns of the task board, in order. The sidebar and the meeting room screen both use them. */
export const BOARD_COLUMNS: { status: TaskStatus[]; title: string }[] = [
  { status: ['backlog'], title: 'To do' },
  { status: ['in-progress'], title: 'In progress' },
  { status: ['awaiting-approval'], title: 'Needs your OK' },
  { status: ['done', 'failed'], title: 'Done' }
]

/** Every task sorted into its board column, most recently changed first. */
export function boardColumns(tasks: Task[]): { title: string; tasks: Task[] }[] {
  return BOARD_COLUMNS.map((col) => ({
    title: col.title,
    tasks: tasks.filter((t) => col.status.includes(t.status)).sort((a, b) => b.updatedAt - a.updatedAt)
  }))
}

/** The follow-up the agent still has to answer, if there is one. */
export function pendingFollowUp(task: Task): FollowUp | null {
  const last = task.followUps?.[task.followUps.length - 1]
  return last && !last.reply ? last : null
}

/**
 * Why a task in To do is sitting there with nobody on it, if that's the case.
 * - 'autopilot-off': nobody's been given it and Autopilot is off, so no agent will take it.
 * - 'no-match': Autopilot is on but no agent's skills match its tags.
 * `suggested` is the agent whose skills best fit its tags, for a one-click hand-over.
 */
export function unassignedWait(
  task: Task,
  autopilot: boolean,
  agents?: AgentDefinition[]
): { reason: 'autopilot-off' | 'no-match'; suggested: AgentDefinition | null } | null {
  if (task.status !== 'backlog' || task.assignee) return null
  // A follow-up or cloud work goes back to whoever did it, Autopilot or not.
  if (task.workedBy && (pendingFollowUp(task) || task.cloud)) return null
  const suggested = matchAgentForTags(task.tags, agents)
  if (!autopilot) return { reason: 'autopilot-off', suggested }
  return suggested ? null : { reason: 'no-match', suggested: null }
}

/** A follow-up can be sent once an agent has produced something and isn't still working on it. */
export function canFollowUp(task: Task): boolean {
  return !!task.workedBy && (task.status === 'done' || task.status === 'awaiting-approval')
}

/** The most recent thing the agent wrote for this task: its last answered follow-up, or the first result. */
export function latestOutput(task: Task): string {
  const answered = (task.followUps ?? []).filter((f) => f.reply)
  return answered.length > 0 ? answered[answered.length - 1].reply : task.output
}

export interface ConversationTurn {
  role: 'user' | 'assistant'
  content: string
}

const NO_OUTPUT = '(No written output.)'

/** A task as the agent is first told about it. */
export const briefMessage = (title: string, brief: string): string => `Task: ${title}\n\n${brief || '(No extra brief given.)'}`

/**
 * The task as a conversation to send to Claude: the brief, then what the agent wrote and
 * each follow-up in order. It always ends on a user turn, which is the one to answer.
 */
export function taskConversation(task: Task, edits?: readonly EditedPiece[]): ConversationTurn[] {
  const turns: ConversationTurn[] = [
    { role: 'user', content: briefMessage(task.title, task.brief) }
  ]
  const followUps = task.followUps ?? []
  // Only a follow-up waiting for an answer makes this a continued conversation.
  if (!pendingFollowUp(task)) return turns
  turns.push({ role: 'assistant', content: task.output.trim() || NO_OUTPUT })
  followUps.forEach((f, i) => {
    // What the user changed in Approvals goes with the follow-up being answered now.
    const changed = i === followUps.length - 1 ? editsNote(edits) : ''
    turns.push({ role: 'user', content: `${changed}Follow-up from the user:\n\n${f.ask}` })
    if (i < followUps.length - 1) turns.push({ role: 'assistant', content: f.reply.trim() || NO_OUTPUT })
  })
  return turns
}

/**
 * The same conversation as one message, for a place that only takes the user's side to start with.
 * A task with no follow-up waiting is just its brief.
 */
export function taskAsOneMessage(task: Task, edits?: readonly EditedPiece[]): string {
  const turns = taskConversation(task, edits)
  if (turns.length === 1) return turns[0].content
  const earlier = turns
    .slice(0, -1)
    .map((turn, i) =>
      turn.role === 'assistant'
        ? `<your_answer>\n${turn.content}\n</your_answer>`
        : i === 0
          ? `<task>\n${turn.content}\n</task>`
          : `<follow_up>\n${turn.content}\n</follow_up>`
    )
    .join('\n\n')
  return (
    "You're picking a piece of your own work back up. Here's everything so far, oldest first.\n\n" +
    `${earlier}\n\n` +
    `Now answer this, as the same piece of work:\n\n${turns[turns.length - 1].content}`
  )
}

/** Everything the user has written on a task: its title, brief and follow-ups. Never an agent's words. */
export function taskWords(task: Pick<Task, 'title' | 'brief' | 'followUps'>): string {
  return [task.title, task.brief, ...(task.followUps ?? []).map((f) => f.ask)].join('\n')
}
