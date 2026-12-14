import { useEffect, type ReactNode } from 'react'
import { AGENTS } from '@shared/agents'
import { Approvals } from './components/Approvals'
import { AgentPanel } from './components/AgentPanel'
import { Leads } from './components/Leads'
import { Memory } from './components/Memory'
import { Projects } from './components/Projects'
import { RecordButton, RecorderLayer, useRecordingBar } from './components/Recorder'
import { Routines } from './components/Routines'
import { ApiKeyForm, SettingsPanel } from './components/SettingsPanel'
import { TaskBoard } from './components/TaskBoard'
import { canDraw3D, Safely } from './components/Safely'
import { OfficeScene } from './scene/OfficeScene'
import { pendingApprovalsFor, useOffice } from './store'

/** Checked once: a computer either can draw the office or it can't. */
const DRAWS_3D = canDraw3D()

function SceneTrouble({ children }: { children: ReactNode }) {
  return (
    <div className="scene-trouble">
      <h2>The office can't be shown</h2>
      <p>{children}</p>
    </div>
  )
}

export default function App() {
  const snap = useOffice((s) => s.snap)
  const setSnap = useOffice((s) => s.setSnap)
  const tab = useOffice((s) => s.tab)
  const setTab = useOffice((s) => s.setTab)
  const selected = useOffice((s) => s.selectedAgent)
  const select = useOffice((s) => s.select)
  const lookAt = useOffice((s) => s.lookAt)
  const recording = useRecordingBar()

  useEffect(() => {
    void window.office.getSnapshot().then(setSnap)
    return window.office.onSnapshot(setSnap)
  }, [setSnap])

  const news = useOffice((s) => s.news)
  const setNews = useOffice((s) => s.setNews)
  useEffect(() => {
    void window.office.checkForUpdate().then(setNews)
    return window.office.onUpdateNews(setNews)
  }, [setNews])

  const pending = snap?.approvals.filter((a) => a.status === 'pending').length ?? 0
  const busy = snap?.agents.filter((a) => a.taskId).length ?? 0
  // Agents with nothing to do wait in the meeting room while something of theirs needs an OK.
  const waiting = snap?.agents.filter((a) => !a.taskId && pendingApprovalsFor(snap, a.id) > 0).length ?? 0
  const newLeads = snap?.leads.filter((l) => l.status === 'new').length ?? 0
  const suggested = snap?.notes.filter((n) => n.status === 'suggested').length ?? 0

  return (
    <div className={`app ${recording ? 'recording' : ''}`}>
      <main className="stage">
        {DRAWS_3D ? (
          <Safely
            fallback={() => (
              <SceneTrouble>Something went wrong drawing the office. Your team is still working: use the tabs on the right.</SceneTrouble>
            )}
          >
            <OfficeScene />
          </Safely>
        ) : (
          <SceneTrouble>
            This computer can't draw the 3D office, most likely because its graphics driver is out of date or switched
            off. Your team still works: use the tabs on the right.
          </SceneTrouble>
        )}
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
            <RecordButton />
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
        {news?.stage === 'ready' ? (
          <button className="news" onClick={() => void window.office.restartToUpdate()} title="Closes the app, puts the new version in place and opens it again">
            Version {news.version} of Agent Office is ready. <strong>Restart to update</strong>
          </button>
        ) : news?.stage === 'downloading' ? (
          <div className="news">Version {news.version} of Agent Office is downloading in the background.</div>
        ) : (
          news && (
            <a className="news" href={news.url} target="_blank" rel="noreferrer" title="Opens the download page in your browser">
              Version {news.version} of Agent Office is out. <strong>Get it</strong>
            </a>
          )
        )}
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
          <button className={tab === 'projects' ? 'active' : ''} onClick={() => setTab('projects')} title="What you've built, for the team to write about">
            Projects
          </button>
          <button className={tab === 'routines' ? 'active' : ''} onClick={() => setTab('routines')}>
            Routines
          </button>
          <button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>
            Settings
          </button>
        </nav>
        <div className="tab-body">
          {/* Keyed by tab, so trouble on one tab doesn't follow you to the next. */}
          <Safely
            key={tab}
            fallback={(retry) => (
              <div className="trouble">
                <p>Something went wrong showing this. Nothing has been lost: your team and everything saved carry on.</p>
                <button onClick={retry}>Show it again</button>
              </div>
            )}
          >
            {tab === 'board' && <TaskBoard />}
            {tab === 'leads' && <Leads />}
            {tab === 'approvals' && <Approvals />}
            {tab === 'memory' && <Memory />}
            {tab === 'projects' && <Projects />}
            {tab === 'routines' && <Routines />}
            {tab === 'settings' && <SettingsPanel />}
          </Safely>
        </div>
      </section>
      {/* Fixed in place over the app, so it doesn't take a place in the layout. */}
      <RecorderLayer />
    </div>
  )
}
