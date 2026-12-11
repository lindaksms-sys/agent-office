import { useEffect, useRef } from 'react'
import { getAgent } from '@shared/agents'
import { useOffice } from '../store'
import { FollowUpForm, TaskThread } from './FollowUp'
import { Output } from './Output'

const ACTIVITY_LABEL: Record<string, string> = {
  resting: 'Resting in the break room',
  walking: 'On the move',
  thinking: 'Thinking',
  researching: 'Researching',
  writing: 'Writing',
  'awaiting-approval': 'Waiting for your OK',
  error: 'Hit a problem'
}

/** Shows what the clicked agent is doing right now. */
export function AgentPanel() {
  const snap = useOffice((s) => s.snap)
  const id = useOffice((s) => s.selectedAgent)
  const select = useOffice((s) => s.select)
  const setTab = useOffice((s) => s.setTab)
  const lookAt = useOffice((s) => s.lookAt)
  const outRef = useRef<HTMLDivElement>(null)

  const def = id ? getAgent(id) : undefined
  const state = snap?.agents.find((a) => a.id === id)
  const task = snap?.tasks.find((t) => t.id === state?.taskId)
  const pending = snap?.approvals.filter((a) => a.agentId === id && a.status === 'pending') ?? []
  // What this agent has finished, newest first. Tasks queued for a follow-up count too.
  const recent = (snap?.tasks ?? [])
    .filter((t) => t.workedBy === id && t.status !== 'in-progress' && (t.output || t.error))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 4)
  const last = recent[0]
  const earlier = recent.slice(1)

  useEffect(() => {
    if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight
  }, [state?.liveOutput])

  if (!def || !state) return null

  return (
    <aside className="agent-panel" style={{ borderTopColor: def.colour }}>
      <header>
        <div className="avatar" style={{ background: def.colour }}>
          {def.name[0]}
        </div>
        <div>
          <h2>{def.name}</h2>
          <p className="muted">
            {def.role}: {def.tagline}
          </p>
        </div>
        <button className="ghost zoom" onClick={() => lookAt('close')} title={`Zoom in on ${def.name}`}>
          Zoom in
        </button>
        <button className="ghost close" onClick={() => select(null)} aria-label="Close">
          ✕
        </button>
      </header>

      <section>
        <div className="status-line">
          <span className={`dot ${state.taskId ? 'busy' : ''}`} style={{ background: def.colour }} />
          {/* With nothing to do but something waiting for an OK, they're in the meeting room, not the break room. */}
          <strong>{!state.taskId && pending.length > 0 ? 'In the meeting room' : ACTIVITY_LABEL[state.activity]}</strong>
          <span className="muted"> · {state.status}</span>
        </div>
        {task && (
          <div className="current-task">
            <div className="label">Working on</div>
            <div className="title">{task.title}</div>
            <button className="ghost" onClick={() => window.office.stopTask(task.id)} title="Stops the work and keeps what's been written so far">
              Stop
            </button>
          </div>
        )}
      </section>

      {pending.length > 0 && (
        <button className="approval-nudge" onClick={() => setTab('approvals')}>
          ✋ {def.name} has {pending.length} item{pending.length > 1 ? 's' : ''} waiting for your OK
        </button>
      )}

      {task && (
        <section className="live">
          <div className="label">Live output</div>
          <div className="output" ref={outRef}>
            {state.liveOutput ? <Output text={state.liveOutput} /> : <span className="muted">Nothing written yet…</span>}
          </div>
        </section>
      )}

      <section>
        <div className="label">Activity</div>
        <ul className="log">
          {state.log.length === 0 && <li className="muted">No activity yet</li>}
          {[...state.log].reverse().map((l, i) => (
            <li key={i}>
              <time>{new Date(l.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</time> {l.text}
            </li>
          ))}
        </ul>
      </section>

      {!task && last && (
        <section className="last-result">
          <div className="label">Latest work</div>
          <div className="current-task">
            <div className="title">
              {last.title} <span className={`pill ${last.status}`}>{last.status.replace('-', ' ')}</span>
            </div>
            {last.error && <p className="error">{last.error}</p>}
            <TaskThread task={last} />
            <FollowUpForm task={last} />
          </div>
        </section>
      )}

      {!task && earlier.length > 0 && (
        <section>
          <div className="label">Earlier work</div>
          <ul className="log">
            {earlier.map((t) => (
              <li key={t.id}>
                {t.title} <span className={`pill ${t.status}`}>{t.status.replace('-', ' ')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  )
}
