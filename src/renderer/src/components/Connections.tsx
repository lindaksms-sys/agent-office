import { useEffect, useState, type ReactNode } from 'react'
import { BLOG_RULES_LIMIT, type ConnectionId } from '@shared/types'
import { useOffice } from '../store'

const DOCS = 'https://github.com/lindaksms-sys/agent-office/blob/main/docs'
/** Must match LINKEDIN_REDIRECT_URL in the main process. The user registers it on their LinkedIn app. */
const LINKEDIN_RETURN_ADDRESS = 'http://localhost:42813/linkedin'
const DAY = 24 * 60 * 60 * 1000

const useConnection = (id: ConnectionId) => useOffice((s) => s.snap?.connections.find((c) => c.id === id))

/** The two boxes for the user's own keys and the button that opens the sign-in page. */
function KeyForm(props: {
  id: ConnectionId
  idPlaceholder: string
  secretPlaceholder: string
  button: string
  /** Shows a third box for a sign-in made on the service's own site, used instead of the browser sign-in. */
  tokenPlaceholder?: string
  tokenButton?: string
  /** Hides the two key boxes and signs in with keys the app already holds. */
  savedKeys?: boolean
}) {
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connect = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const pasted = props.tokenPlaceholder ? token.trim() : ''
    const res = props.savedKeys
      ? await window.office.connect(props.id, '', '', pasted || undefined)
      : await window.office.connect(props.id, clientId, clientSecret, pasted || undefined)
    setBusy(false)
    if (res.ok) {
      setClientId('')
      setClientSecret('')
      setToken('')
    } else {
      setError(res.error ?? "Couldn't connect.")
    }
  }

  return (
    <form className="connect-form" onSubmit={connect}>
      {!props.savedKeys && (
        <>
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
        </>
      )}
      {props.tokenPlaceholder && (
        <input
          type="password"
          placeholder={props.tokenPlaceholder}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          autoComplete="off"
        />
      )}
      <button type="submit" disabled={(!props.savedKeys && (!clientId.trim() || !clientSecret.trim())) || busy}>
        {busy
          ? token.trim()
            ? 'Connecting…'
            : 'Waiting for you to sign in in your browser…'
          : token.trim() && props.tokenButton
            ? props.tokenButton
            : props.button}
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

function FacebookConnection() {
  const facebook = useConnection('facebook')
  const [useToken, setUseToken] = useState(false)

  if (facebook?.connected) {
    const pages = facebook.choices ?? []
    return (
      <div className="connection">
        <div className="connection-head">
          <strong>Facebook Page</strong>
          <span className="pill approved">Connected to {facebook.account}</span>
        </div>
        <p className="muted small">
          When you approve a Facebook post in Approvals, it's published on this Page, as the Page. Agent Office can
          post to the Pages you shared and see their names. It can't post to your personal profile or read your
          messages.
        </p>
        {pages.length > 1 && (
          <label className="row small">
            <span className="muted">Post to</span>
            <select value={facebook.choice} onChange={(e) => window.office.chooseAccount('facebook', e.target.value)}>
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="muted small">
          If your Meta app isn't published yet, only you can see these posts. Publish it on the Meta for Developers
          site and every post, including earlier ones, becomes visible to everyone.
        </p>
        <button className="ghost danger" onClick={() => window.office.disconnect('facebook')}>
          Disconnect Facebook
        </button>
      </div>
    )
  }

  return (
    <div className="connection">
      <div className="connection-head">
        <strong>Facebook Page</strong>
        <span className="pill">Not connected</span>
      </div>
      <p className="muted small">
        Connect a Facebook Page and the posts you approve are published on it. You need your own free Meta app first.
        This is the longest of the set-ups: allow twenty minutes, once. Apps can't post to a personal profile, only to
        a Page.
      </p>
      <ol className="steps small">
        <li>
          <Link href="https://developers.facebook.com/apps/creation/">Create an app</Link> on Meta for Developers and
          choose the use case "Manage everything on your Page".
        </li>
        <li>
          Open that use case, press Customize and add the permissions <code>pages_manage_posts</code> and{' '}
          <code>pages_read_engagement</code>.
        </li>
        <li>
          Copy the App ID and App secret from App settings, Basic, into the boxes here and sign in. Do this before you
          publish the app. When Facebook asks which Pages to share, tick yours.
        </li>
        <li>
          Publish the app so everyone can see the posts. Meta asks for an app icon, a privacy policy web address and a
          data deletion web address first.
        </li>
      </ol>
      <p className="muted small">
        <Link href={`${DOCS}/connect-facebook.md`}>Step by step guide with every click</Link>
      </p>
      <KeyForm
        id="facebook"
        idPlaceholder="App ID (a long number)"
        secretPlaceholder="App secret"
        button="Sign in with Facebook"
        tokenPlaceholder={useToken ? 'Access token from Graph API Explorer' : undefined}
        tokenButton="Connect with this token"
      />
      <p className="muted small">
        If Facebook shows "URL blocked" instead of sending you back here, your Meta app is already published. The
        guide shows how to make an access token for that case.{' '}
        <button type="button" className="link" onClick={() => setUseToken((on) => !on)}>
          {useToken ? 'Hide the token box' : 'Connect with an access token instead'}
        </button>
      </p>
    </div>
  )
}

function InstagramConnection() {
  const instagram = useConnection('instagram')
  const facebook = useConnection('facebook')
  const [useToken, setUseToken] = useState(false)

  if (instagram?.connected) {
    const profiles = instagram.choices ?? []
    return (
      <div className="connection">
        <div className="connection-head">
          <strong>Instagram</strong>
          <span className="pill approved">Connected as @{instagram.account}</span>
        </div>
        <p className="muted small">
          When you approve an Instagram post in Approvals and give it a picture, it's published on this account.
          Agent Office can publish posts and see the account's name. It can't read your messages.
        </p>
        {profiles.length > 1 && (
          <label className="row small">
            <span className="muted">Post to</span>
            <select value={instagram.choice} onChange={(e) => window.office.chooseAccount('instagram', e.target.value)}>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="muted small">
          If your Meta app isn't published yet, only you can see these posts. See the Facebook Page guide for how to
          publish it.
        </p>
        <button className="ghost danger" onClick={() => window.office.disconnect('instagram')}>
          Disconnect Instagram
        </button>
      </div>
    )
  }

  return (
    <div className="connection">
      <div className="connection-head">
        <strong>Instagram</strong>
        <span className="pill">Not connected</span>
      </div>
      <p className="muted small">
        Connect Instagram and the posts you approve are published on your account, each with a picture you give it.
        Instagram is reached through your Facebook Page and the same Meta app, so set up the Facebook Page first.
      </p>
      <ol className="steps small">
        <li>
          In the Instagram app, switch your account to a business or creator account. It's free, under Settings,
          Account type and tools.
        </li>
        <li>Link that Instagram account to your Facebook Page, in the Page's settings under Linked accounts.</li>
        <li>
          In your Meta app, add the use case "Manage messaging &amp; content on Instagram" and make sure it has the
          permissions <code>instagram_basic</code> and <code>instagram_content_publish</code>.
        </li>
        <li>Sign in here, before you publish the Meta app, and tick both the Page and the Instagram account.</li>
      </ol>
      <p className="muted small">
        <Link href={`${DOCS}/connect-instagram.md`}>Step by step guide with every click</Link>
      </p>
      <KeyForm
        id="instagram"
        savedKeys={!!facebook?.connected}
        idPlaceholder="App ID (a long number)"
        secretPlaceholder="App secret"
        button={facebook?.connected ? 'Sign in with the same Meta app as your Page' : 'Sign in with Facebook for Instagram'}
        tokenPlaceholder={useToken ? 'Access token from Graph API Explorer' : undefined}
        tokenButton="Connect with this token"
      />
      <p className="muted small">
        If Facebook shows "URL blocked", your Meta app is already published. The guide shows how to make an access
        token for that case.{' '}
        <button type="button" className="link" onClick={() => setUseToken((on) => !on)}>
          {useToken ? 'Hide the token box' : 'Connect with an access token instead'}
        </button>
      </p>
    </div>
  )
}

function ThreadsConnection() {
  const threads = useConnection('threads')

  if (threads?.connected) {
    const lapsed = (threads.expiresAt ?? Infinity) <= Date.now()
    return (
      <div className="connection">
        <div className="connection-head">
          <strong>Threads</strong>
          <span className={`pill ${lapsed ? 'rejected' : 'approved'}`}>
            {lapsed ? 'Sign-in has run out' : `Connected as @${threads.account}`}
          </span>
        </div>
        <p className="muted small">
          Threads posts you approve are published on this profile. When you approve a batch, each post goes out by
          itself at its own time.
        </p>
        <p className={`small ${lapsed ? 'warn' : 'muted'}`}>
          {lapsed
            ? 'Disconnect, then connect again with a new access token.'
            : `This sign-in lasts until ${day(threads.expiresAt ?? 0)} and renews itself while you use the app.`}
        </p>
        <button className="ghost danger" onClick={() => window.office.disconnect('threads')}>
          Disconnect Threads
        </button>
      </div>
    )
  }

  return (
    <div className="connection">
      <div className="connection-head">
        <strong>Threads</strong>
        <span className="pill">Not connected</span>
      </div>
      <p className="muted small">
        Connect Threads and the posts you approve are published on your profile, one at a time or as a whole batch with
        set times. You need a free Meta app, which takes about ten minutes, once.
      </p>
      <ol className="steps small">
        <li>
          On <Link href="https://developers.facebook.com/apps/">Meta for Developers</Link>, create an app with the use
          case "Access the Threads API".
        </li>
        <li>
          Customise that use case and add the permission <code>threads_content_publish</code> beside{' '}
          <code>threads_basic</code>.
        </li>
        <li>
          Under App roles, add your own profile as a Threads Tester. Then accept the invitation in Threads, under
          Settings, Account, Website permissions.
        </li>
        <li>Back in the use case's settings, use the User Token Generator to make an access token and paste it here.</li>
      </ol>
      <p className="muted small">
        <Link href={`${DOCS}/connect-threads.md`}>Step by step guide</Link>
      </p>
      <KeyForm
        id="threads"
        savedKeys
        idPlaceholder=""
        secretPlaceholder=""
        button="Connect Threads"
        tokenPlaceholder="Threads access token"
        tokenButton="Connect Threads"
      />
    </div>
  )
}

/** The user's own rules for blog posts. Agents are given them, so posts arrive in the shape the site accepts. */
function BlogRules() {
  const saved = useOffice((s) => s.snap?.settings.blogRules ?? '')
  const [rules, setRules] = useState(saved)
  useEffect(() => setRules(saved), [saved])
  const changed = rules !== saved

  return (
    <label className="blog-rules small">
      <span className="muted">
        House rules for blog posts. Agents follow these when they write for your site, e.g. how long a post is, how
        it ends and which links it may use.
      </span>
      <textarea
        rows={5}
        maxLength={BLOG_RULES_LIMIT}
        placeholder="One rule per line. Leave empty if your site takes any post."
        value={rules}
        onChange={(e) => setRules(e.target.value)}
      />
      {changed && (
        <button type="button" onClick={() => window.office.updateSettings({ blogRules: rules })}>
          Save house rules
        </button>
      )}
    </label>
  )
}

function WebsiteConnection() {
  const website = useConnection('website')
  const [siteUrl, setSiteUrl] = useState('')
  const [backendUrl, setBackendUrl] = useState('')
  const [publishableKey, setPublishableKey] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (website?.connected) {
    return (
      <div className="connection">
        <div className="connection-head">
          <strong>Website blog</strong>
          <span className="pill approved">Connected to {website.account}</span>
        </div>
        <p className="muted small">
          When you approve a blog post in Approvals, it's put on this site. Your site's own publish step decides
          whether it goes live: a post it turns down stays in your site's admin as a draft, with the reasons shown
          here. Agent Office is signed in as your site's admin and only ever adds blog posts.
        </p>
        <BlogRules />
        <button className="ghost danger" onClick={() => window.office.disconnect('website')}>
          Disconnect website
        </button>
      </div>
    )
  }

  const ready = [siteUrl, backendUrl, publishableKey, email, password].every((v) => v.trim() !== '')
  const connect = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const res = await window.office.connectWebsite({ siteUrl, backendUrl, publishableKey, email, password })
    setBusy(false)
    setPassword('')
    if (!res.ok) setError(res.error ?? "Couldn't connect.")
  }

  return (
    <div className="connection">
      <div className="connection-head">
        <strong>Website blog</strong>
        <span className="pill">Not connected</span>
      </div>
      <p className="muted small">
        Connect a website built on Lovable and the blog posts you approve are put on it. This works for sites that
        keep their blog in Lovable Cloud and have an admin page you sign in to. Nothing on the site needs to change.
      </p>
      <ol className="steps small">
        <li>
          Open your site's project in Lovable, switch to the code view and open the file called <code>.env</code>.
        </li>
        <li>
          Copy the value of <code>VITE_SUPABASE_URL</code> into the backend address box and the value of{' '}
          <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> into the key box, both without the quote marks.
        </li>
        <li>Sign in with the email and password you use for your site's admin page.</li>
      </ol>
      <p className="muted small">
        <Link href={`${DOCS}/connect-website.md`}>Step by step guide, and what the site needs</Link>
      </p>
      <form className="connect-form" onSubmit={connect}>
        <input
          placeholder="Website address, e.g. https://www.example.com"
          value={siteUrl}
          onChange={(e) => setSiteUrl(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <input
          placeholder="Backend address, e.g. https://abcd.supabase.co"
          value={backendUrl}
          onChange={(e) => setBackendUrl(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <input
          placeholder="Publishable key"
          value={publishableKey}
          onChange={(e) => setPublishableKey(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <input
          type="email"
          placeholder="Admin email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <input
          type="password"
          placeholder="Admin password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="off"
        />
        <button type="submit" disabled={!ready || busy}>
          {busy ? 'Signing in…' : 'Sign in to my website'}
        </button>
        {error && <p className="error">{error}</p>}
      </form>
      <p className="muted small">
        Your password goes straight to your own site to sign in and isn't saved. What's kept, encrypted on this
        computer, is the sign-in your site hands back.
      </p>
    </div>
  )
}

function N8nConnection() {
  const n8n = useConnection('n8n')
  const [url, setUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (n8n?.connected) {
    return (
      <div className="connection">
        <div className="connection-head">
          <strong>n8n</strong>
          <span className="pill approved">Connected to {n8n.account}</span>
        </div>
        <p className="muted small">
          Agents can read your workflows: their names, your notes on them, which apps they use and how many times
          they've run. Never your saved logins and never what a run carried, such as customers' messages. Nothing in
          n8n is ever changed or started. Link workflows to a project in the Projects tab.
        </p>
        <button className="ghost danger" onClick={() => window.office.disconnect('n8n')}>
          Disconnect n8n
        </button>
      </div>
    )
  }

  const connect = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const res = await window.office.connectN8n({ url, apiKey })
    setBusy(false)
    if (res.ok) setApiKey('')
    else setError(res.error ?? "Couldn't connect.")
  }

  return (
    <div className="connection">
      <div className="connection-head">
        <strong>n8n</strong>
        <span className="pill">Not connected</span>
      </div>
      <p className="muted small">
        Let agents read your n8n workflows so they can write about what you've automated. Read-only: nothing in n8n
        is changed or started.
      </p>
      <ol className="steps small">
        <li>
          In n8n, open <strong>Settings</strong>, then <strong>n8n API</strong>, then <strong>Create an API key</strong>.
          Call it Agent Office.
        </li>
        <li>Copy the key and paste it below with your n8n's web address.</li>
      </ol>
      <p className="muted small">
        <Link href={`${DOCS}/connect-n8n.md`}>Step by step guide</Link>
      </p>
      <form className="connect-form" onSubmit={connect}>
        <input
          placeholder="Your n8n address, e.g. https://n8n.example.com"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <input
          type="password"
          placeholder="n8n API key"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" disabled={!url.trim() || !apiKey.trim() || busy}>
          {busy ? 'Checking…' : 'Connect n8n'}
        </button>
        {error && <p className="error">{error}</p>}
      </form>
      <p className="muted small">The key is encrypted with your system keychain and stays on this computer.</p>
    </div>
  )
}

function GithubConnection() {
  const github = useConnection('github')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (github?.connected) {
    return (
      <div className="connection">
        <div className="connection-head">
          <strong>GitHub</strong>
          <span className="pill approved">Connected as {github.account}</span>
        </div>
        <p className="muted small">
          Agents can read the repos you chose for the token: description, README, list of files, recent commit
          messages and a file when a task needs it. They never quote a private repo's code in anything that goes
          out, and nothing on GitHub is ever changed. Link repos to a project in the Projects tab.
        </p>
        <button className="ghost danger" onClick={() => window.office.disconnect('github')}>
          Disconnect GitHub
        </button>
      </div>
    )
  }

  const connect = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const res = await window.office.connectGithub(token)
    setBusy(false)
    if (res.ok) setToken('')
    else setError(res.error ?? "Couldn't connect.")
  }

  return (
    <div className="connection">
      <div className="connection-head">
        <strong>GitHub</strong>
        <span className="pill">Not connected</span>
      </div>
      <p className="muted small">
        Let agents read the repos you choose, private ones too, so they can write about what you've built.
        Read-only: nothing on GitHub is changed.
      </p>
      <ol className="steps small">
        <li>
          On GitHub, open <strong>Settings</strong>, <strong>Developer settings</strong>, <strong>Personal access
          tokens</strong>, <strong>Fine-grained tokens</strong>, then <strong>Generate new token</strong>.
        </li>
        <li>
          Under <strong>Repository access</strong> choose <strong>Only select repositories</strong> and pick the
          repos. Under <strong>Permissions</strong> set <strong>Contents</strong> to <strong>Read-only</strong>.
          Nothing else.
        </li>
        <li>Copy the token (it starts with github_pat_) and paste it below.</li>
      </ol>
      <p className="muted small">
        <Link href={`${DOCS}/connect-github.md`}>Step by step guide</Link>
      </p>
      <form className="connect-form" onSubmit={connect}>
        <input
          type="password"
          placeholder="github_pat_…"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" disabled={!token.trim() || busy}>
          {busy ? 'Checking…' : 'Connect GitHub'}
        </button>
        {error && <p className="error">{error}</p>}
      </form>
      <p className="muted small">The token is encrypted with your system keychain and stays on this computer.</p>
    </div>
  )
}

/** Opens Cloudflare's page for making a token with exactly the permissions this needs already filled in. */
const SENDER_TOKEN_PAGE = `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(
  JSON.stringify([
    { key: 'workers_scripts', type: 'edit' },
    { key: 'account_settings', type: 'read' }
  ])
)}&accountId=*&zoneId=all&name=${encodeURIComponent('Agent Office sender')}`

/** The sender in the user's own Cloudflare account, which posts approved batches while the computer is off. */
function Sender() {
  const sender = useOffice((s) => s.snap?.sender)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [taken, setTaken] = useState(false)
  const [stuck, setStuck] = useState(false)

  const setUp = async (replace: boolean) => {
    setBusy(sender ? 'Updating…' : 'Setting up. This can take a minute…')
    setError('')
    const res = await window.office.setUpSender(token, replace)
    setBusy('')
    setTaken(!!res.taken)
    if (res.ok) setToken('')
    else setError(res.error ?? "The sender couldn't be set up.")
  }
  const stop = async (gone: boolean) => {
    setBusy('Switching off…')
    setError('')
    const res = await window.office.stopSender(gone)
    setBusy('')
    setStuck(!res.ok)
    if (!res.ok) setError(res.error ?? "The sender couldn't be switched off.")
  }
  const check = async () => {
    setBusy('Checking…')
    await window.office.checkSender()
    setBusy('')
  }

  const tokenForm = (button: string) => (
    <form
      className="connect-form"
      onSubmit={(e) => {
        e.preventDefault()
        void setUp(false)
      }}
    >
      <input
        type="password"
        placeholder="Cloudflare token"
        value={token}
        onChange={(e) => {
          setToken(e.target.value)
          setTaken(false)
        }}
        autoComplete="off"
      />
      <button type="submit" disabled={!token.trim() || !!busy}>
        {busy || button}
      </button>
    </form>
  )

  if (sender) {
    return (
      <div className="connection">
        <div className="connection-head">
          <strong>Post while this computer is off</strong>
          <span className={`pill ${sender.problem ? 'rejected' : 'approved'}`}>{sender.problem ? 'Not answering' : 'On'}</span>
        </div>
        <p className="muted small">
          The posts of an approved batch wait in your own Cloudflare account and go out from there at their times. It holds
          those posts and, encrypted, the sign-ins they need. You'll find it there under Workers as{' '}
          <code>{sender.address.split('.')[0]}</code>.
        </p>
        {sender.problem && <p className="small warn">{sender.problem}</p>}
        {sender.needsWebsite && (
          <p className="small warn">
            To send blog posts too, it needs its own sign-in to your website. Disconnect your website above and connect it
            again. Until then blog posts wait on this computer.
          </p>
        )}
        {sender.old && (
          <>
            <p className="small warn">
              This version of Agent Office has a newer sender. Make a{' '}
              <Link href={SENDER_TOKEN_PAGE}>new token on Cloudflare</Link> and paste it here to update it. Your posts stay
              where they are.
            </p>
            {tokenForm('Update the sender')}
          </>
        )}
        <div className="row">
          <button className="ghost" onClick={check} disabled={!!busy}>
            {busy || 'Check it now'}
          </button>
          <button className="ghost danger" onClick={() => stop(false)} disabled={!!busy}>
            Switch it off
          </button>
        </div>
        {error && <p className="error">{error}</p>}
        {stuck && (
          <p className="small">
            If you've deleted it in Cloudflare yourself,{' '}
            <button type="button" className="link" onClick={() => stop(true)} disabled={!!busy}>
              bring its posts back to this computer
            </button>
            . Only do this once it's deleted, or posts could go out twice.
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="connection">
      <div className="connection-head">
        <strong>Post while this computer is off</strong>
        <span className="pill">Off</span>
      </div>
      <p className="muted small">
        Set this up and the posts of a batch you've approved go out at their times even when your computer is off. Agent
        Office puts a small sender in your own Cloudflare account. The free plan is enough. It will hold those posts and the
        sign-ins they need, so only set it up if you're happy with that.
      </p>
      <ol className="steps small">
        <li>
          Sign in to Cloudflare, or make a free account, then open{' '}
          <Link href={SENDER_TOKEN_PAGE}>the page for a new token</Link>. Everything on it is filled in already.
        </li>
        <li>Press Continue to summary, then Create Token and copy it.</li>
        <li>Paste it here. It's used once to put the sender there and isn't kept.</li>
      </ol>
      <p className="muted small">
        <Link href={`${DOCS}/post-while-off.md`}>Step by step guide</Link>
      </p>
      {tokenForm('Set up the sender')}
      {error && <p className="error">{error}</p>}
      {taken && (
        <button className="ghost danger" onClick={() => setUp(true)} disabled={!!busy}>
          Replace it
        </button>
      )}
    </div>
  )
}

export function Connections() {
  return (
    <section>
      <h3>Connected accounts</h3>
      <p className="muted">
        Your keys and sign-ins are encrypted with your system keychain and stay on this computer, unless you set up the
        sender at the end of this list. Nothing is ever sent or posted until you approve it.
      </p>
      <GmailConnection />
      <LinkedInConnection />
      <FacebookConnection />
      <InstagramConnection />
      <ThreadsConnection />
      <WebsiteConnection />
      <N8nConnection />
      <GithubConnection />
      <Sender />
    </section>
  )
}
