import { useState } from 'react'
import { FOLDER_LIMITS } from '@shared/folders'
import { EMPTY_FOLDERS, useOffice } from '../store'

/** The folders on this computer that agents may read, with a way to add and remove them. */
export function Folders() {
  const folders = useOffice((s) => s.snap?.folders ?? EMPTY_FOLDERS)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const add = async () => {
    setBusy(true)
    setError('')
    const res = await window.office.addFolders()
    setBusy(false)
    if (!res.ok) setError(res.error ?? "Those folders couldn't be shared.")
  }

  return (
    <section>
      <h3>Folders agents can read</h3>
      <p className="muted small">
        Share folders with your own documents, like proposals, case studies and notes, so agents can read them when a
        task needs it. They can open text, Markdown, CSV, PDF and Word files. Read-only: nothing in these folders is
        ever changed, moved or deleted, and nothing outside them is read. Works for tasks on Anthropic's cloud too,
        while this app is open.
      </p>
      {folders.length === 0 && <p className="muted small">No folders shared yet.</p>}
      <ul className="folder-list">
        {folders.map((f) => (
          <li key={f.id}>
            <span className="folder-path">
              <strong>{f.name}</strong>
              <span className="muted small">{f.path}</span>
            </span>
            <button className="ghost danger" onClick={() => window.office.removeFolder(f.id)}>
              Stop sharing
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="warn small">{error}</p>}
      <button onClick={add} disabled={busy || folders.length >= FOLDER_LIMITS.folders}>
        {busy ? 'Choosing…' : '+ Share folders'}
      </button>
      <p className="muted small">
        Pick folders with what agents should see, not your whole drive. Files where keys are kept (such as .env) are
        never opened.
      </p>
    </section>
  )
}
