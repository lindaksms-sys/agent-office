import { useState } from 'react'
import { AGENTS, getAgent } from '@shared/agents'
import { boardColumns, latestOutput, pendingFollowUp } from '@shared/tasks'
import type { Task } from '@shared/types'
import { EMPTY_TASKS, useOffice } from '../store'
import { FollowUpForm, TaskThread } from './FollowUp'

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
      {(task.tags.length > 0 || waiting || task.cloud) && (
        <div className="tags">
          {task.cloud && (
            <span className="tag cloud" title="This carries on if you close the app. What it finishes waits here for you.">
              on Anthropic's cloud
            </span>
          )}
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
            {task.status === 'in-progress' && (
              <button onClick={() => window.office.stopTask(task.id)} title="Stops the work and keeps what's been written so far">
                Stop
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

/** Takes finished tasks off the board, after a second click to be sure. */
function ClearFinished({ count }: { count: number }) {
  const [sure, setSure] = useState(false)
  if (count === 0) return null
  if (!sure) {
    return (
      <button className="ghost tiny" onClick={() => setSure(true)} title="Take finished tasks off the board">
        Clear finished
      </button>
    )
  }
  return (
    <span className="clear-sure">
      Remove {count} finished {count === 1 ? 'task' : 'tasks'}?
      <button
        className="ghost tiny danger"
        onClick={() => {
          setSure(false)
          void window.office.clearFinished()
        }}
      >
        Remove
      </button>
      <button className="ghost tiny" onClick={() => setSure(false)}>
        Keep
      </button>
    </span>
  )
}

export function TaskBoard() {
  const tasks = useOffice((s) => s.snap?.tasks ?? EMPTY_TASKS)
  const finished = tasks.filter((t) => t.status === 'done' && !pendingFollowUp(t)).length
  return (
    <div className="board">
      <NewTaskForm />
      <div className="columns">
        {boardColumns(tasks).map((col) => (
          <div key={col.title} className="column">
            <h3>
              {col.title} <span className="count">{col.tasks.length}</span>
              {col.title === 'Done' && <ClearFinished count={finished} />}
            </h3>
            {col.tasks.map((t) => (
              <TaskCard key={t.id} task={t} />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
