import { useState } from 'react'
import { AGENTS, getAgent } from '@shared/agents'
import { NOTE_LIMIT, NOTES_MAX } from '@shared/memory'
import type { TeamNote } from '@shared/types'
import { EMPTY_NOTES, EMPTY_TASKS, useOffice } from '../store'

const EXAMPLES = [
  'My business is called … and we help … with …',
  'My brand colours are … and …',
  "Never use hashtags on LinkedIn. I'm based in … so use that time zone.",
  'Our ideal customer is …'
]

function who(id: string): string {
  return id === 'user' ? 'You' : (getAgent(id)?.name ?? 'An agent')
}

function NoteRow({ note }: { note: TeamNote }) {
  const task = useOffice((s) => (note.taskId ? (s.snap?.tasks ?? EMPTY_TASKS).find((t) => t.id === note.taskId) : undefined))
  const agent = note.from === 'user' ? undefined : getAgent(note.from)
  const suggested = note.status === 'suggested'
  return (
    <div className={`note ${note.status}`} style={{ borderLeftColor: agent?.colour ?? 'var(--accent)' }}>
      <p>{note.text}</p>
      <div className="note-facts small">
        <span className="muted">
          {suggested
            ? `${who(note.from)} would like to remember this${task ? `, from "${task.title}"` : ''}`
            : note.from === 'user'
              ? 'Added by you'
              : `Noted by ${who(note.from)}`}
          {note.about !== 'everyone' && ` · only for ${who(note.about)}`}
        </span>
        {suggested && (
          <button onClick={() => window.office.keepNote(note.id)} title="The team works from it from the next task on">
            Keep
          </button>
        )}
        <button className="ghost danger" onClick={() => window.office.forgetNote(note.id)}>
          {suggested ? "Don't keep" : 'Forget'}
        </button>
      </div>
    </div>
  )
}

/** What the team remembers between tasks: the user's own notes, and the ones agents picked up along the way. */
export function Memory() {
  const notes = useOffice((s) => s.snap?.notes ?? EMPTY_NOTES)
  const mode = useOffice((s) => s.snap?.settings.memoryMode ?? 'ask')
  const [text, setText] = useState('')
  const [about, setAbout] = useState('everyone')
  const [error, setError] = useState('')

  const suggested = notes.filter((n) => n.status === 'suggested')
  const kept = notes.filter((n) => n.status === 'kept')
  const forEveryone = kept.filter((n) => n.about === 'everyone')
  const forOne = AGENTS.map((a) => ({ agent: a, notes: kept.filter((n) => n.about === a.id) })).filter((g) => g.notes.length > 0)

  const add = async () => {
    setError('')
    const result = await window.office.addNote(text, about)
    if (result.ok) setText('')
    else setError(result.error ?? "That couldn't be added.")
  }

  return (
    <div className="memory">
      <p className="muted">
        What your team knows about you, your business and how you like things done. Every agent reads this before it
        starts a task, so you only have to say a thing once. Agents also pick things up when you correct them or say
        "always", "never" or "from now on" in a brief or a follow-up.
      </p>

      <div className="note-form">
        <textarea
          rows={2}
          maxLength={NOTE_LIMIT}
          placeholder="Tell the team something to remember, one fact or rule at a time"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setError('')
          }}
        />
        <div className="row">
          <select value={about} onChange={(e) => setAbout(e.target.value)} aria-label="Who this is for">
            <option value="everyone">For the whole team</option>
            {AGENTS.map((a) => (
              <option key={a.id} value={a.id}>
                Only for {a.name} ({a.role})
              </option>
            ))}
          </select>
          <button onClick={add} disabled={text.trim() === ''}>
            Remember this
          </button>
        </div>
        {error && <p className="warn small">{error}</p>}
      </div>

      {suggested.length > 0 && (
        <>
          <h3>Waiting for your OK</h3>
          <p className="muted small">Your agents picked these up. They aren't used until you keep them.</p>
          {suggested.map((n) => (
            <NoteRow key={n.id} note={n} />
          ))}
        </>
      )}

      {kept.length === 0 && suggested.length === 0 && (
        <div className="empty">
          Nothing remembered yet. A few things worth telling the team:
          <ul className="examples small">
            {EXAMPLES.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {forEveryone.length > 0 && <h3>The whole team knows</h3>}
      {forEveryone.map((n) => (
        <NoteRow key={n.id} note={n} />
      ))}
      {forOne.map((group) => (
        <div key={group.agent.id}>
          <h3>Only {group.agent.name} knows</h3>
          {group.notes.map((n) => (
            <NoteRow key={n.id} note={n} />
          ))}
        </div>
      ))}

      <label className="memory-mode small">
        <span className="muted">When an agent wants to remember something</span>
        <select
          value={mode}
          onChange={(e) => window.office.updateSettings({ memoryMode: e.target.value === 'keep' ? 'keep' : 'ask' })}
        >
          <option value="ask">Ask me first</option>
          <option value="keep">Keep it straight away</option>
        </select>
      </label>
      <p className="muted small">
        {notes.length} of {NOTES_MAX} notes used. Passwords, keys and card numbers are never kept here.
      </p>
    </div>
  )
}
