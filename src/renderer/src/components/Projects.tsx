import { useEffect, useState } from 'react'
import { PROJECT_LIMITS, PROJECTS_MAX } from '@shared/projects'
import type { Project, ProjectFolder, ProjectLink, ProjectRepo, ProjectShot, ProjectWorkflow } from '@shared/types'
import { EMPTY_CONNECTIONS, EMPTY_FOLDERS, EMPTY_PROJECTS, useOffice } from '../store'

const blankLink = (): ProjectLink => ({ label: '', url: '' })

interface Draft {
  id?: string
  name: string
  summary: string
  brief: string
  links: ProjectLink[]
  workflows: ProjectWorkflow[]
  repos: ProjectRepo[]
  folders: ProjectFolder[]
  namePublicly: boolean
}

const fresh = (): Draft => ({ name: '', summary: '', brief: '', links: [blankLink()], workflows: [], repos: [], folders: [], namePublicly: false })

const draftOf = (p: Project): Draft => ({
  id: p.id,
  name: p.name,
  summary: p.summary,
  brief: p.brief,
  links: p.links.length > 0 ? p.links.map((l) => ({ ...l })) : [blankLink()],
  workflows: (p.workflows ?? []).map((w) => ({ ...w })),
  repos: (p.repos ?? []).map((r) => ({ ...r })),
  folders: (p.folders ?? []).map((f) => ({ ...f })),
  namePublicly: p.namePublicly
})

/** One screenshot: the picture, what it shows in the user's words, and a way to take it off. */
function Shot({ projectId, shot }: { projectId: string; shot: ProjectShot }) {
  const [src, setSrc] = useState<string | null>(null)
  const [caption, setCaption] = useState(shot.caption)
  const [big, setBig] = useState(false)
  useEffect(() => {
    let live = true
    void window.office.projectShotPreview(projectId, shot.id).then((url) => live && setSrc(url))
    return () => {
      live = false
    }
  }, [projectId, shot.id])
  useEffect(() => setCaption(shot.caption), [shot.caption])

  return (
    <div className="shot">
      {src ? (
        <img src={src} alt={shot.caption || shot.name} className={big ? 'big' : ''} onClick={() => setBig(!big)} />
      ) : (
        <div className="shot-missing small muted">Picture missing</div>
      )}
      <div className="shot-about">
        <input
          value={caption}
          maxLength={PROJECT_LIMITS.caption}
          placeholder="What does it show? Agents can't see pictures, only this."
          onChange={(e) => setCaption(e.target.value)}
          onBlur={() => window.office.captionProjectShot(projectId, shot.id, caption)}
          aria-label="What this screenshot shows"
        />
        <div className="note-facts small">
          <span className="muted">{shot.name}</span>
          <button className="ghost danger" onClick={() => window.office.removeProjectShot(projectId, shot.id)}>
            Remove
          </button>
        </div>
      </div>
    </div>
  )
}

/** The user's n8n workflows to tick, when n8n is connected. */
function WorkflowPicker({ chosen, onChange }: { chosen: ProjectWorkflow[]; onChange(next: ProjectWorkflow[]): void }) {
  const connected = useOffice((s) => (s.snap?.connections ?? EMPTY_CONNECTIONS).some((c) => c.id === 'n8n' && c.connected))
  const [list, setList] = useState<{ id: string; name: string; active: boolean }[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!connected) return
    let live = true
    void window.office.n8nWorkflows().then((res) => {
      if (!live) return
      setList(res.workflows)
      setError(res.ok ? '' : (res.error ?? "Couldn't read your workflows."))
    })
    return () => {
      live = false
    }
  }, [connected])

  if (!connected) {
    return chosen.length > 0 ? (
      <p className="muted small">
        Linked n8n workflows: {chosen.map((w) => w.name).join(', ')}. Connect n8n in Settings to change them.
      </p>
    ) : null
  }
  const picked = new Set(chosen.map((w) => w.id))
  // Workflows linked before but no longer in n8n still show, so they can be unticked.
  const rows = [...(list ?? []), ...chosen.filter((w) => !(list ?? []).some((l) => l.id === w.id)).map((w) => ({ ...w, active: false }))]
  return (
    <div className="workflow-picker">
      <span className="small muted">n8n workflows that make up this project (agents can read how often they've run)</span>
      {list === null && !error && <p className="muted small">Reading your workflows…</p>}
      {error && <p className="warn small">{error}</p>}
      {rows.map((w) => (
        <label key={w.id} className="check small">
          <input
            type="checkbox"
            checked={picked.has(w.id)}
            disabled={!picked.has(w.id) && chosen.length >= PROJECT_LIMITS.workflows}
            onChange={(e) => onChange(e.target.checked ? [...chosen, { id: w.id, name: w.name }] : chosen.filter((c) => c.id !== w.id))}
          />
          <span>
            {w.name} {!w.active && <span className="muted">(switched off)</span>}
          </span>
        </label>
      ))}
      {list && list.length === 0 && !error && <p className="muted small">There are no workflows in your n8n yet.</p>}
    </div>
  )
}

/** The user's GitHub repos to tick, when GitHub is connected. */
function RepoPicker({ chosen, onChange }: { chosen: ProjectRepo[]; onChange(next: ProjectRepo[]): void }) {
  const connected = useOffice((s) => (s.snap?.connections ?? EMPTY_CONNECTIONS).some((c) => c.id === 'github' && c.connected))
  const [list, setList] = useState<{ id: string; description: string; private: boolean }[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!connected) return
    let live = true
    void window.office.githubRepos().then((res) => {
      if (!live) return
      setList(res.repos)
      setError(res.ok ? '' : (res.error ?? "Couldn't read your repos."))
    })
    return () => {
      live = false
    }
  }, [connected])

  if (!connected) {
    return chosen.length > 0 ? (
      <p className="muted small">
        Linked GitHub repos: {chosen.map((r) => r.id).join(', ')}. Connect GitHub in Settings to change them.
      </p>
    ) : null
  }
  const picked = new Set(chosen.map((r) => r.id))
  // Repos linked before but no longer shared still show, so they can be unticked.
  const rows = [...(list ?? []), ...chosen.filter((r) => !(list ?? []).some((l) => l.id === r.id)).map((r) => ({ ...r, description: '' }))]
  return (
    <div className="workflow-picker">
      <span className="small muted">GitHub repos with this project's code (agents read the README and recent changes, and never quote private code)</span>
      {list === null && !error && <p className="muted small">Reading your repos…</p>}
      {error && <p className="warn small">{error}</p>}
      {rows.map((r) => (
        <label key={r.id} className="check small">
          <input
            type="checkbox"
            checked={picked.has(r.id)}
            disabled={!picked.has(r.id) && chosen.length >= PROJECT_LIMITS.repos}
            onChange={(e) => onChange(e.target.checked ? [...chosen, { id: r.id, private: r.private }] : chosen.filter((c) => c.id !== r.id))}
          />
          <span>
            {r.id} <span className="muted">({r.private ? 'private' : 'public'})</span>
          </span>
        </label>
      ))}
      {list && list.length === 0 && !error && <p className="muted small">Your GitHub token can't see any repos yet.</p>}
    </div>
  )
}

/** The shared folders to tick, when any are shared. */
function FolderPicker({ chosen, onChange }: { chosen: ProjectFolder[]; onChange(next: ProjectFolder[]): void }) {
  const folders = useOffice((s) => s.snap?.folders ?? EMPTY_FOLDERS)
  if (folders.length === 0) return null
  const picked = new Set(chosen.map((f) => f.id))
  return (
    <div className="workflow-picker">
      <span className="small muted">Shared folders with this project's documents</span>
      {folders.map((f) => (
        <label key={f.id} className="check small" title={f.path}>
          <input
            type="checkbox"
            checked={picked.has(f.id)}
            disabled={!picked.has(f.id) && chosen.length >= PROJECT_LIMITS.folders}
            onChange={(e) => onChange(e.target.checked ? [...chosen, { id: f.id, name: f.name }] : chosen.filter((c) => c.id !== f.id))}
          />
          <span>{f.name}</span>
        </label>
      ))}
    </div>
  )
}

function ProjectForm({ draft, onDone }: { draft: Draft; onDone(id?: string): void }) {
  const [d, setD] = useState<Draft>(draft)
  const [error, setError] = useState('')
  const set = (patch: Partial<Draft>) => {
    setD({ ...d, ...patch })
    setError('')
  }
  const setLink = (i: number, patch: Partial<ProjectLink>) => set({ links: d.links.map((l, j) => (j === i ? { ...l, ...patch } : l)) })

  const save = async () => {
    const result = await window.office.saveProject({ ...d, links: d.links.filter((l) => l.url.trim() !== '') })
    if (result.ok) onDone(result.id)
    else setError(result.error ?? "That couldn't be saved.")
  }

  return (
    <div className="project-form">
      <label className="small muted" htmlFor="project-name">
        Name
      </label>
      <input
        id="project-name"
        value={d.name}
        maxLength={PROJECT_LIMITS.name}
        placeholder="e.g. WhatsApp booking assistant"
        onChange={(e) => set({ name: e.target.value })}
      />
      <label className="small muted" htmlFor="project-summary">
        One line on what it is (every agent sees this)
      </label>
      <input
        id="project-summary"
        value={d.summary}
        maxLength={PROJECT_LIMITS.summary}
        placeholder="e.g. An n8n automation that answers WhatsApp messages and books appointments for small businesses"
        onChange={(e) => set({ summary: e.target.value })}
      />
      <label className="small muted" htmlFor="project-brief">
        The brief: what it does, who it's for, what it's built with, results, what makes it worth talking about
      </label>
      <textarea
        id="project-brief"
        rows={8}
        maxLength={PROJECT_LIMITS.brief}
        value={d.brief}
        placeholder={'Write it like you\'d explain it to a new colleague. Agents only know what you put here, so include the facts you\'d want in a post.'}
        onChange={(e) => set({ brief: e.target.value })}
      />
      <p className="muted small right">
        {d.brief.length} of {PROJECT_LIMITS.brief}
      </p>

      <span className="small muted">Links (a demo, a video, a case study)</span>
      {d.links.map((link, i) => (
        <div className="row link-row" key={i}>
          <input
            value={link.label}
            maxLength={PROJECT_LIMITS.label}
            placeholder="What it is"
            onChange={(e) => setLink(i, { label: e.target.value })}
            aria-label="What this link is"
          />
          <input value={link.url} placeholder="https://" onChange={(e) => setLink(i, { url: e.target.value })} aria-label="Web address" />
          <button
            className="ghost"
            onClick={() => set({ links: d.links.length > 1 ? d.links.filter((_, j) => j !== i) : [blankLink()] })}
            title="Remove this link"
          >
            ✕
          </button>
        </div>
      ))}
      {d.links.length < PROJECT_LIMITS.links && (
        <button className="ghost small" onClick={() => set({ links: [...d.links, blankLink()] })}>
          + Add a link
        </button>
      )}

      <WorkflowPicker chosen={d.workflows} onChange={(workflows) => set({ workflows })} />
      <RepoPicker chosen={d.repos} onChange={(repos) => set({ repos })} />
      <FolderPicker chosen={d.folders} onChange={(folders) => set({ folders })} />

      <label className="check">
        <input type="checkbox" checked={d.namePublicly} onChange={(e) => set({ namePublicly: e.target.checked })} />
        <span>
          OK to name the businesses and people in this project in public posts
          <span className="muted small block">
            Left unticked, agents describe them by what they do instead, like "a hair salon".
          </span>
        </span>
      </label>

      {error && <p className="warn small">{error}</p>}
      <div className="row">
        <button onClick={save} disabled={d.name.trim() === '' || d.summary.trim() === ''}>
          {d.id ? 'Save changes' : 'Save project'}
        </button>
        <button className="ghost" onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function ProjectCard({ project, onEdit }: { project: Project; onEdit(): void }) {
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [sure, setSure] = useState(false)
  const addShots = async () => {
    setError('')
    const result = await window.office.addProjectShots(project.id)
    if (result?.error) setError(result.error)
  }
  return (
    <div className="note project">
      <div className="routine-head">
        <strong>{project.name}</strong>
        <span className={`pill ${project.namePublicly ? '' : 'awaiting-approval'}`}>
          {project.namePublicly ? 'Names can be public' : 'Names kept private'}
        </span>
      </div>
      <p className="small">{project.summary}</p>
      {open && project.brief && <p className="muted small brief">{project.brief}</p>}
      {open && (project.workflows ?? []).length > 0 && (
        <p className="small muted">n8n: {(project.workflows ?? []).map((w) => w.name).join(', ')}</p>
      )}
      {open && (project.repos ?? []).length > 0 && (
        <p className="small muted">GitHub: {(project.repos ?? []).map((r) => r.id).join(', ')}</p>
      )}
      {open && (project.folders ?? []).length > 0 && (
        <p className="small muted">Folders: {(project.folders ?? []).map((f) => f.name).join(', ')}</p>
      )}
      {open && project.links.length > 0 && (
        <ul className="small project-links">
          {project.links.map((l) => (
            <li key={l.url}>
              <a href={l.url} target="_blank" rel="noreferrer">
                {l.label}
              </a>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div className="shots">
          {project.shots.map((shot) => (
            <Shot key={shot.id} projectId={project.id} shot={shot} />
          ))}
          {project.shots.length < PROJECT_LIMITS.shots && (
            <button className="ghost" onClick={addShots}>
              + Add screenshots
            </button>
          )}
          {error && <p className="warn small">{error}</p>}
        </div>
      )}
      <div className="note-facts small">
        <span className="muted">
          {project.links.length} link{project.links.length === 1 ? '' : 's'} · {project.shots.length} screenshot
          {project.shots.length === 1 ? '' : 's'}
          {(project.workflows ?? []).length > 0 && ` · ${(project.workflows ?? []).length} n8n workflow${(project.workflows ?? []).length === 1 ? '' : 's'}`}
          {(project.repos ?? []).length > 0 && ` · ${(project.repos ?? []).length} GitHub repo${(project.repos ?? []).length === 1 ? '' : 's'}`}
          {(project.folders ?? []).length > 0 && ` · ${(project.folders ?? []).length} folder${(project.folders ?? []).length === 1 ? '' : 's'}`}
        </span>
        <button className="ghost" onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Open'}
        </button>
        <button className="ghost" onClick={onEdit}>
          Edit
        </button>
        {sure ? (
          <>
            <button className="danger" onClick={() => window.office.deleteProject(project.id)}>
              Yes, delete
            </button>
            <button className="ghost" onClick={() => setSure(false)}>
              Keep
            </button>
          </>
        ) : (
          <button className="ghost danger" onClick={() => setSure(true)}>
            Delete
          </button>
        )}
      </div>
    </div>
  )
}

/** What the user has built, written up once so the team can post and talk about it accurately. */
export function Projects() {
  const projects = useOffice((s) => s.snap?.projects ?? EMPTY_PROJECTS)
  const [editing, setEditing] = useState<Draft | null>(null)

  return (
    <div className="memory projects">
      <p className="muted">
        Things you've built, so your team can write about them accurately. Every agent sees the list of names. When a
        task mentions a project by name, the agent gets its whole brief, links and screenshot descriptions. Social posts
        can carry a screenshot, and like everything else they wait for your OK.
      </p>

      {editing ? (
        <ProjectForm draft={editing} onDone={() => setEditing(null)} />
      ) : (
        projects.length < PROJECTS_MAX && (
          <button onClick={() => setEditing(fresh())} className="add-project">
            + Add a project
          </button>
        )
      )}

      {projects.length === 0 && !editing && (
        <div className="empty">
          No projects yet. Add one, then give a task like "Write a LinkedIn post about the WhatsApp booking assistant".
        </div>
      )}

      {projects.map((p) =>
        editing?.id === p.id ? null : <ProjectCard key={p.id} project={p} onEdit={() => setEditing(draftOf(p))} />
      )}

      {projects.length > 0 && (
        <p className="muted small">
          {projects.length} of {PROJECTS_MAX} projects. Screenshots are kept on this computer. Agents only read what
          you write about them.
        </p>
      )}
    </div>
  )
}
