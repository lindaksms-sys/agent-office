import { useEffect, useState } from 'react'
import { AGENTS, getAgent } from '@shared/agents'
import { DAYS, describeWhen, nextRun, ROUTINE_BRIEF_LIMIT, ROUTINE_TITLE_LIMIT, ROUTINES_MAX, runDay } from '@shared/routines'
import type { Routine, RoutineWhen } from '@shared/types'
import { EMPTY_ROUTINES, useOffice } from '../store'

const two = (n: number) => String(n).padStart(2, '0')

/** "today at 08:00", "tomorrow at 08:00" or "15 Dec at 08:00". */
function dayAndTime(at: number, now: number): string {
  const day = new Date(at)
  const time = `${two(day.getHours())}:${two(day.getMinutes())}`
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000)
  return `${days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : runDay(at)} at ${time}`
}

const capWords = (dollars: number) => (dollars > 0 ? 'up to $' + dollars : 'whatever it takes, as no cap is set')

function RoutineRow({ routine, onCloud }: { routine: Routine; onCloud: boolean }) {
  const agent = getAgent(routine.agent)
  const now = Date.now()
  // On the cloud a schedule only exists once Anthropic has it. Until then it isn't running anywhere.
  const settingUp = onCloud && routine.on && (!routine.cloud || routine.cloud.paused)
  const where = !routine.on
    ? 'Paused'
    : settingUp
      ? routine.trouble
        ? 'Not running yet'
        : "Setting up on Anthropic's cloud"
      : onCloud
        ? "On Anthropic's cloud"
        : 'On this computer'
  return (
    <div className={`note routine ${routine.on ? '' : 'off'}`} style={{ borderLeftColor: agent?.colour ?? 'var(--accent)' }}>
      <div className="routine-head">
        <strong>{routine.title}</strong>
        <span className={`pill ${!routine.on ? 'rejected' : settingUp ? 'awaiting-approval' : onCloud ? 'cloud' : ''}`}>{where}</span>
      </div>
      {routine.brief && <p className="muted small brief">{routine.brief}</p>}
      <p className="small">
        {describeWhen(routine.when)} · {agent?.name ?? 'An agent'}
      </p>
      <p className="muted small">
        {routine.on ? `Next: ${dayAndTime(nextRun(routine.when, Math.max(now, routine.dueFrom)), now)}` : 'Not running while paused'}
        {routine.lastRunAt ? ` · Last started ${dayAndTime(routine.lastRunAt, now)}` : ''}
      </p>
      {routine.trouble && <p className="warn small">{routine.trouble}</p>}
      <div className="note-facts small">
        <span className="muted" />
        <button onClick={() => window.office.runRoutineNow(routine.id)} title="Start this task now, without waiting for its time">
          Run now
        </button>
        <button className="ghost" onClick={() => window.office.setRoutineOn(routine.id, !routine.on)}>
          {routine.on ? 'Pause' : 'Start again'}
        </button>
        <button className="ghost danger" onClick={() => window.office.deleteRoutine(routine.id)}>
          Delete
        </button>
      </div>
    </div>
  )
}

/** Tasks the team starts by itself at set times. */
export function Routines() {
  const routines = useOffice((s) => s.snap?.routines ?? EMPTY_ROUTINES)
  const onCloud = useOffice((s) => s.snap?.settings.runsOn === 'cloud')
  const cap = useOffice((s) => s.snap?.settings.cloudCap ?? 0)
  const [title, setTitle] = useState('')
  const [brief, setBrief] = useState('')
  const [agent, setAgent] = useState(AGENTS[0].id)
  const [every, setEvery] = useState<RoutineWhen['every']>('weekdays')
  const [day, setDay] = useState(1)
  const [time, setTime] = useState('08:00')
  const [error, setError] = useState('')

  // Opening the tab is a good moment to bring in anything that started while nobody was looking.
  useEffect(() => {
    void window.office.checkRoutines()
  }, [])

  const add = async () => {
    setError('')
    const [hour, minute] = time.split(':').map(Number)
    const result = await window.office.addRoutine({ title, brief, agent, when: { every, day, hour, minute } })
    if (result.ok) {
      setTitle('')
      setBrief('')
    } else setError(result.error ?? "That couldn't be added.")
  }

  return (
    <div className="routines">
      <p className="muted">
        A routine is a task your team starts by itself, again and again, at the times you set. Each time shows up on the
        task board like any other task, and anything meant to go out still waits in Approvals for your OK.
      </p>
      {onCloud ? (
        <p className="muted small">
          Your team works on Anthropic's cloud, so routines start on time even when this app is closed or your computer
          is off. The work is brought onto the task board the next time you open the app. Each time a routine runs it
          can spend {capWords(cap)}. You can change that in Settings.
        </p>
      ) : (
        <p className="muted small">
          Your team works on this computer, so routines start while this app is open. One whose time passed while it was
          closed starts once when you next open it. To have them start with your computer off, choose Anthropic's cloud
          under Settings, Where your team works.
        </p>
      )}

      <div className="note-form routine-form">
        <input
          maxLength={ROUTINE_TITLE_LIMIT}
          placeholder="What should happen each time? e.g. Find five new leads"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value)
            setError('')
          }}
        />
        <textarea
          rows={3}
          maxLength={ROUTINE_BRIEF_LIMIT}
          placeholder="Brief: what good looks like, every time"
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
        />
        <div className="row">
          <select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Who does it">
            {AGENTS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.role})
              </option>
            ))}
          </select>
        </div>
        <div className="row">
          <select value={every} onChange={(e) => setEvery(e.target.value as RoutineWhen['every'])} aria-label="How often">
            <option value="day">Every day</option>
            <option value="weekdays">Every weekday</option>
            <option value="week">Once a week</option>
          </select>
          {every === 'week' && (
            <select value={day} onChange={(e) => setDay(Number(e.target.value))} aria-label="Which day">
              {DAYS.map((name, i) => (
                <option key={name} value={i}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <input type="time" value={time} onChange={(e) => setTime(e.target.value || '08:00')} aria-label="At what time" />
          <button onClick={add} disabled={title.trim() === '' || routines.length >= ROUTINES_MAX}>
            Add routine
          </button>
        </div>
        {error && <p className="warn small">{error}</p>}
      </div>

      {routines.length === 0 ? (
        <div className="empty">
          No routines yet. A few to try:
          <ul className="examples small">
            <li>Every weekday at 08:00, Leo finds five new leads that fit your ideal customer</li>
            <li>Every Monday at 09:00, Sol writes this week's LinkedIn post</li>
            <li>Every Friday at 16:00, Rae sums up what your competitors did this week</li>
          </ul>
        </div>
      ) : (
        routines.map((r) => <RoutineRow key={r.id} routine={r} onCloud={onCloud} />)
      )}
    </div>
  )
}
