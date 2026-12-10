import { useState, type ReactNode } from 'react'
import type { ConnectionId } from '@shared/types'
import { useOffice } from '../store'

const DOCS = 'https://github.com/lindaksms-sys/agent-office/blob/main/docs'
/** Must match LINKEDIN_REDIRECT_URL in the main process. The user registers it on their LinkedIn app. */
const LINKEDIN_RETURN_ADDRESS = 'http://localhost:42813/linkedin'
const DAY = 24 * 60 * 60 * 1000

const useConnection = (id: ConnectionId) => useOffice((s) => s.snap?.connections.find((c) => c.id === id))

/** The two boxes for the user's own keys and the button that opens the sign-in page. */
function KeyForm(props: { id: ConnectionId; idPlaceholder: string; secretPlaceholder: string; button: string }) {
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connect = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const res = await window.office.connect(props.id, clientId, clientSecret)
    setBusy(false)
    if (res.ok) {
      setClientId('')
      setClientSecret('')
    } else {
      setError(res.error ?? "Couldn't connect.")
    }
  }

  return (
    <form className="connect-form" onSubmit={connect}>
      <input
        placeholder={props.idPlaceholder}
        value={clientId}
        onChange={(e) => setClientId(e.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <input
        type="password"
        placeholder={props.secretPlaceholder}
        value={clientSecret}
        onChange={(e) => setClientSecret(e.target.value)}
        autoComplete="off"
      />
      <button type="submit" disabled={!clientId.trim() || !clientSecret.trim() || busy}>
        {busy ? 'Waiting for you to sign in in your browser…' : props.button}
      </button>
      {error && <p className="error">{error}</p>}
    </form>
  )
}

function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}

function GmailConnection() {
  const gmail = useConnection('gmail')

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
          Open the <Link href="https://console.cloud.google.com/projectcreate">Google Cloud console</Link> and create a
          project.
        </li>
        <li>
          Turn on the <Link href="https://console.cloud.google.com/apis/library/gmail.googleapis.com">Gmail API</Link>{' '}
          for it.
        </li>
        <li>
          In <Link href="https://console.cloud.google.com/auth/overview">Google Auth Platform</Link>, set up the app as
          External, then publish it so your sign-in doesn't expire every week.
        </li>
        <li>Create a client of type "Desktop app" and copy its client ID and secret here.</li>
      </ol>
      <p className="muted small">
        <Link href={`${DOCS}/connect-gmail.md`}>Step by step guide with every click</Link>
      </p>
      <KeyForm
        id="gmail"
        idPlaceholder="Client ID (ends in .apps.googleusercontent.com)"
        secretPlaceholder="Client secret"
        button="Sign in with Google"
      />
      <p className="muted small">
        Google will warn that it hasn't verified this app. That's expected: the app is yours, made with your own keys.
        Choose Advanced, then continue.
      </p>
    </div>
  )
}

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

function LinkedInConnection() {
  const linkedin = useConnection('linkedin')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const signInAgain = async () => {
    setBusy(true)
    setError(null)
    const res = await window.office.reconnect('linkedin')
    setBusy(false)
    if (!res.ok) setError(res.error ?? "Couldn't sign in.")
  }

  if (linkedin?.connected) {
    const left = (linkedin.expiresAt ?? Infinity) - Date.now()
    const lapsed = left <= 0
    return (
      <div className="connection">
        <div className="connection-head">
          <strong>LinkedIn</strong>
          <span className={`pill ${lapsed ? 'rejected' : 'approved'}`}>
            {lapsed ? 'Sign-in has run out' : `Connected as ${linkedin.account}`}
          </span>
        </div>
        <p className="muted small">
          When you approve a LinkedIn post in Approvals, it's published on your own profile for anyone to see. Agent
          Office can post as you and see your name. It can't read your messages or your connections.
        </p>
        {linkedin.expiresAt !== undefined && (
          <p className={`small ${lapsed || left < 7 * DAY ? 'warn' : 'muted'}`}>
            {lapsed
              ? `LinkedIn signed ${linkedin.account} out on ${day(linkedin.expiresAt)}. Sign in again to carry on posting from here.`
              : `LinkedIn asks you to sign in again about every 60 days. This sign-in lasts until ${day(linkedin.expiresAt)}.`}
          </p>
        )}
        <div className="row">
          <button className={lapsed ? undefined : 'ghost'} onClick={signInAgain} disabled={busy}>
            {busy ? 'Waiting for you to sign in in your browser…' : 'Sign in again'}
          </button>
          <button className="ghost danger" onClick={() => window.office.disconnect('linkedin')} disabled={busy}>
            Disconnect LinkedIn
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </div>
    )
  }

  return (
    <div className="connection">
      <div className="connection-head">
        <strong>LinkedIn</strong>
        <span className="pill">Not connected</span>
      </div>
      <p className="muted small">
        Connect LinkedIn and the posts you approve are published on your own profile. You need your own free LinkedIn
        keys first, which takes about ten minutes, once.
      </p>
      <ol className="steps small">
        <li>
          <Link href="https://www.linkedin.com/developers/apps/new">Create an app</Link> on LinkedIn Developers. It
          asks for a LinkedIn Page: pick your business's Page, or create a free one first.
        </li>
        <li>
          On the app's Products tab, request access to "Share on LinkedIn" and "Sign In with LinkedIn using OpenID
          Connect". Both are added straight away.
        </li>
        <li>
          On the Auth tab, under "Authorized redirect URLs for your app", add this address exactly:
          <span className="copy-line">
            <code>{LINKEDIN_RETURN_ADDRESS}</code>
            <button
              type="button"
              className="ghost"
              onClick={async () => {
                await window.office.copyText(LINKEDIN_RETURN_ADDRESS)
                setCopied(true)
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </span>
        </li>
        <li>Copy the Client ID and Primary Client Secret from the Auth tab here.</li>
      </ol>
      <p className="muted small">
        <Link href={`${DOCS}/connect-linkedin.md`}>Step by step guide with every click</Link>
      </p>
      <KeyForm id="linkedin" idPlaceholder="Client ID" secretPlaceholder="Primary Client Secret" button="Sign in with LinkedIn" />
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
      <LinkedInConnection />
      <p className="muted small">Facebook Pages, Instagram and website publishing are on the way.</p>
    </section>
  )
}
