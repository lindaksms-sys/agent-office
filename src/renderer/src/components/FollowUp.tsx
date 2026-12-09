import { useState } from 'react'
import { getAgent } from '@shared/agents'
import { canFollowUp, pendingFollowUp } from '@shared/tasks'
import type { Task } from '@shared/types'
import { Output } from './Output'

/** Everything the agent has written for a task: the first result, then each follow-up and its answer. */
export function TaskThread({ task }: { task: Task }) {
  const agent = getAgent(task.workedBy ?? '')
  return (
    <div className="thread">
      {task.output && (
        <div className="output small">
          <Output text={task.output} />
        </div>
      )}
      {task.followUps.map((f, i) => (
        <div key={i} className="follow-up">
          <div className="ask">
            <span className="who">You</span>
            {f.ask}
          </div>
          {f.reply ? (
            <div className="output small">
              <Output text={f.reply} />
            </div>
          ) : (
            <div className="muted small">
              {task.status === 'failed'
                ? 'This follow-up didn’t go through.'
                : task.status === 'in-progress'
                  ? `${agent?.name ?? 'The agent'} is working on this now…`
                  : `Waiting for ${agent?.name ?? 'the agent'} to be free…`}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

/** A box for sending a finished task back to its agent with something more to do. */
export function FollowUpForm({ task }: { task: Task }) {
  const [text, setText] = useState('')
  const agent = getAgent(task.workedBy ?? '')
  if (!agent || !canFollowUp(task) || pendingFollowUp(task)) return null

  const send = async () => {
    if (!text.trim()) return
    await window.office.followUpTask(task.id, text)
    setText('')
  }

  return (
    <form
      className="follow-up-form"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      <textarea
        rows={2}
        placeholder={`Follow up with ${agent.name}: ask for changes, more detail or a next step`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Ctrl or Cmd + Enter sends, plain Enter adds a line.
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            void send()
          }
        }}
      />
      <button type="submit" disabled={!text.trim()}>
        Send to {agent.name}
      </button>
    </form>
  )
}
