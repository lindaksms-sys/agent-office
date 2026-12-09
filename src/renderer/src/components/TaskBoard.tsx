import { useState } from 'react'
import { AGENTS, getAgent } from '@shared/agents'
import { latestOutput, pendingFollowUp } from '@shared/tasks'
import type { Task, TaskStatus } from '@shared/types'
import { EMPTY_TASKS, useOffice } from '../store'
import { FollowUpForm, TaskThread } from './FollowUp'

const COLUMNS: { status: TaskStatus[]; title: string }[] = [
  { status: ['backlog'], title: 'To do' },
  { status: ['in-progress'], title: 'In progress' },
  { status: ['awaiting-approval'], title: 'Needs your OK' },
  { status: ['done', 'failed'], title: 'Done' }
]

function NewTaskForm() {
  const [title, setTitle] = useState('')
  const [brief, setBrief] = useState('')
  const [assignee, setAssignee] = useState<string>('')
  const [tags, setTags] = useState('')
  const autopilot = useOffice((s) => s.snap?.settings.autopilot)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    await window.office.createTask({
      title,
      brief,
      assignee: assignee || null,
      tags: tags.split(',')
    })
    setTitle('')
    setBrief('')
    setTags('')
  }

  return (
    <form className="new-task" onSubmit={submit}>
      <input placeholder="What needs doing?" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea
        placeholder="Brief: context, links, what good looks like"
        rows={3}
        value={brief}
        onChange={(e) => setBrief(e.target.value)}
      />
      <div className="row">
        <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">{autopilot ? 'Anyone (autopilot picks)' : 'Unassigned (turn on autopilot)'}</option>
          {AGENTS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}, {a.role}
            </option>
          ))}
        </select>
        <input placeholder="Tags, e.g. idea, research" value={tags} onChange={(e) => setTags(e.target.value)} />
        <button type="submit" disabled={!title.trim()}>
          Add task
        </button>
      </div>
    </form>
  )
}

function TaskCard({ task }: { task: Task }) {
  const [open, setOpen] = useState(false)
  const agent = getAgent(task.workedBy ?? task.assignee ?? '')
  const latest = latestOutput(task)
  const waiting = pendingFollowUp(task)
  return (
    <div className={`task-card ${task.status}`} style={{ borderLeftColor: agent?.colour ?? '#555' }}>
      <button className="task-head" onClick={() => setOpen(!open)}>
        <span className="title">{task.title}</span>
        <span className="muted small">{agent ? agent.name : 'Unassigned'}</span>
      </button>
      {(task.tags.length > 0 || waiting) && (
        <div className="tags">
          {waiting && <span className="tag follow">follow-up</span>}
          {task.tags.map((t) => (
            <span key={t} className="tag">
              {t}
            </span>
          ))}
        </div>
      )}
      {open && (
        <div className="task-body">
          {task.brief && <p className="muted">{task.brief}</p>}
          {task.error && <p className="error">{task.error}</p>}
          <TaskThread task={task} />
          <FollowUpForm task={task} />
          <div className="row">
            {latest && (
              <button onClick={() => window.office.copyText(latest)}>
                {task.followUps.some((f) => f.reply) ? 'Copy latest reply' : 'Copy output'}
              </button>
            )}
            {task.status === 'failed' && <button onClick={() => window.office.retryTask(task.id)}>Try again</button>}
            <button className="ghost danger" onClick={() => window.office.deleteTask(task.id)}>
              Delete
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function TaskBoard() {
  const tasks = useOffice((s) => s.snap?.tasks ?? EMPTY_TASKS)
  return (
    <div className="board">
      <NewTaskForm />
      <div className="columns">
        {COLUMNS.map((col) => {
          const items = tasks
            .filter((t) => col.status.includes(t.status))
            .sort((a, b) => b.updatedAt - a.updatedAt)
          return (
            <div key={col.title} className="column">
              <h3>
                {col.title} <span className="count">{items.length}</span>
              </h3>
              {items.map((t) => (
                <TaskCard key={t.id} task={t} />
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
