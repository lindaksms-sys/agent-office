import { useState } from 'react'
import { useOffice } from '../store'

const GUIDE = 'https://github.com/lindaksms-sys/agent-office/blob/main/docs/connect-gmail.md'

function GmailConnection() {
  const gmail = useOffice((s) => s.snap?.connections.find((c) => c.id === 'gmail'))
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connect = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const res = await window.office.connectGmail(clientId, clientSecret)
    setBusy(false)
    if (res.ok) {
      setClientId('')
      setClientSecret('')
    } else {
      setError(res.error ?? "Couldn't connect.")
    }
  }

  if (gmail?.connected) {
    return (
      <div className="connection">
        <div className="connection-head">
          <strong>Gmail</strong>
          <span className="pill approved">Connected as {gmail.account}</span>
        </div>
        <p className="muted small">
          When you approve an email in Approvals, it's sent from this account. Agent Office can send mail and see your
          address. It can't read, search or delete anything in your inbox.
        </p>
        <button className="ghost danger" onClick={() => window.office.disconnect('gmail')}>
          Disconnect Gmail
        </button>
      </div>
    )
  }

  return (
    <div className="connection">
      <div className="connection-head">
        <strong>Gmail</strong>
        <span className="pill">Not connected</span>
      </div>
      <p className="muted small">
        Connect Gmail and the emails you approve are sent from your own account. You need your own free Google keys
        first, which takes about ten minutes, once.
      </p>
      <ol className="steps small">
        <li>
          Open the{' '}
          <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">
            Google Cloud console
          </a>{' '}
          and create a project.
        </li>
        <li>
          Turn on the{' '}
          <a href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noreferrer">
            Gmail API
          </a>{' '}
          for it.
        </li>
        <li>
          In{' '}
          <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">
            Google Auth Platform
          </a>
          , set up the app as External, then publish it so your sign-in doesn't expire every week.
        </li>
        <li>Create a client of type "Desktop app" and copy its client ID and secret here.</li>
      </ol>
      <p className="muted small">
        <a href={GUIDE} target="_blank" rel="noreferrer">
          Step by step guide with every click
        </a>
      </p>
      <form className="connect-form" onSubmit={connect}>
        <input
          placeholder="Client ID (ends in .apps.googleusercontent.com)"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <input
          type="password"
          placeholder="Client secret"
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
          autoComplete="off"
        />
        <button type="submit" disabled={!clientId.trim() || !clientSecret.trim() || busy}>
          {busy ? 'Waiting for you to sign in in your browser…' : 'Sign in with Google'}
        </button>
        {error && <p className="error">{error}</p>}
      </form>
      <p className="muted small">
        Google will warn that it hasn't verified this app. That's expected: the app is yours, made with your own keys.
        Choose Advanced, then continue.
      </p>
    </div>
  )
}

export function Connections() {
  return (
    <section>
      <h3>Connected accounts</h3>
      <p className="muted">
        Your keys and sign-ins are encrypted with your system keychain and stay on this computer. Nothing is ever sent
        or posted until you approve it.
      </p>
      <GmailConnection />
      <p className="muted small">LinkedIn, Facebook Pages, Instagram and website publishing are on the way.</p>
    </section>
  )
}
