import type { FollowUp, Task, TaskStatus } from './types'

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

/**
 * The task as a conversation to send to Claude: the brief, then what the agent wrote and
 * each follow-up in order. It always ends on a user turn, which is the one to answer.
 */
export function taskConversation(task: Task): ConversationTurn[] {
  const turns: ConversationTurn[] = [
    { role: 'user', content: `Task: ${task.title}\n\n${task.brief || '(No extra brief given.)'}` }
  ]
  const followUps = task.followUps ?? []
  // Only a follow-up waiting for an answer makes this a continued conversation.
  if (!pendingFollowUp(task)) return turns
  turns.push({ role: 'assistant', content: task.output.trim() || NO_OUTPUT })
  followUps.forEach((f, i) => {
    turns.push({ role: 'user', content: `Follow-up from the user:\n\n${f.ask}` })
    if (i < followUps.length - 1) turns.push({ role: 'assistant', content: f.reply.trim() || NO_OUTPUT })
  })
  return turns
}
