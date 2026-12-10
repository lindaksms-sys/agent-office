import { useEffect } from 'react'
import { AGENTS } from '@shared/agents'
import { Approvals } from './components/Approvals'
import { AgentPanel } from './components/AgentPanel'
import { Leads } from './components/Leads'
import { Memory } from './components/Memory'
import { Routines } from './components/Routines'
import { ApiKeyForm, SettingsPanel } from './components/SettingsPanel'
import { TaskBoard } from './components/TaskBoard'
import { OfficeScene } from './scene/OfficeScene'
import { pendingApprovalsFor, useOffice } from './store'

export default function App() {
  const snap = useOffice((s) => s.snap)
  const setSnap = useOffice((s) => s.setSnap)
  const tab = useOffice((s) => s.tab)
  const setTab = useOffice((s) => s.setTab)
  const selected = useOffice((s) => s.selectedAgent)
  const select = useOffice((s) => s.select)
  const lookAt = useOffice((s) => s.lookAt)

  useEffect(() => {
    void window.office.getSnapshot().then(setSnap)
    return window.office.onSnapshot(setSnap)
  }, [setSnap])

  const pending = snap?.approvals.filter((a) => a.status === 'pending').length ?? 0
  const busy = snap?.agents.filter((a) => a.taskId).length ?? 0
  // Agents with nothing to do wait in the meeting room while something of theirs needs an OK.
  const waiting = snap?.agents.filter((a) => !a.taskId && pendingApprovalsFor(snap, a.id) > 0).length ?? 0
  const newLeads = snap?.leads.filter((l) => l.status === 'new').length ?? 0
  const suggested = snap?.notes.filter((n) => n.status === 'suggested').length ?? 0

  return (
    <div className="app">
      <main className="stage">
        <OfficeScene />
        <div className="hud">
          <div className="roster">
            {AGENTS.map((a) => {
              const st = snap?.agents.find((s) => s.id === a.id)
              return (
                <button
                  key={a.id}
                  className={`roster-chip ${selected === a.id ? 'active' : ''}`}
                  onClick={() => select(a.id)}
                  title={st?.status}
                >
                  <span className={`dot ${st?.taskId ? 'busy' : ''}`} style={{ background: a.colour }} />
                  {a.name}
                  <span className="muted small">{a.role}</span>
                </button>
              )
            })}
            <button
              className="roster-chip"
              onClick={() => lookAt('board')}
              title="See the task board on the meeting room screen"
            >
              Meeting room board
            </button>
            <button className="roster-chip" onClick={() => lookAt('overview')} title="Back to the view of the whole office">
              Whole office
            </button>
          </div>
          <div className="muted small">
            {busy} working · {waiting > 0 && `${waiting} waiting for your OK in the meeting room · `}
            {AGENTS.length - busy - waiting} resting · click an agent to see what they're doing, scroll to zoom in
          </div>
        </div>
        <AgentPanel />
        {snap && !snap.settings.hasApiKey && (
          <div className="onboarding">
            <h2>Welcome to Agent Office</h2>
            <p>
              Your team runs on Claude. Add your Anthropic API key to get them to work. It's stored encrypted on this
              computer only.
            </p>
            <ApiKeyForm />
          </div>
        )}
      </main>
      <section className="sidebar">
        <nav className="tabs">
          <button className={tab === 'board' ? 'active' : ''} onClick={() => setTab('board')} title="The task board">
            Tasks
          </button>
          <button className={tab === 'leads' ? 'active' : ''} onClick={() => setTab('leads')}>
            Leads {newLeads > 0 && <span className="badge quiet">{newLeads}</span>}
          </button>
          <button className={tab === 'approvals' ? 'active' : ''} onClick={() => setTab('approvals')}>
            Approvals {pending > 0 && <span className="badge">{pending}</span>}
          </button>
          <button className={tab === 'memory' ? 'active' : ''} onClick={() => setTab('memory')}>
            Memory {suggested > 0 && <span className="badge">{suggested}</span>}
          </button>
          <button className={tab === 'routines' ? 'active' : ''} onClick={() => setTab('routines')}>
            Routines
          </button>
          <button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>
            Settings
          </button>
        </nav>
        <div className="tab-body">
          {tab === 'board' && <TaskBoard />}
          {tab === 'leads' && <Leads />}
          {tab === 'approvals' && <Approvals />}
          {tab === 'memory' && <Memory />}
          {tab === 'routines' && <Routines />}
          {tab === 'settings' && <SettingsPanel />}
        </div>
      </section>
    </div>
  )
}
