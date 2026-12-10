import { useState } from 'react'
import { CLOUD_CAPS, DEFAULT_CLOUD_CAP, DEFAULT_SEARCH_LIMIT, SEARCH_LIMITS, type Settings } from '@shared/types'
import { useOffice } from '../store'
import { Connections } from './Connections'

const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (recommended)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, cheaper)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest, cheapest)' }
]

export function ApiKeyForm() {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const res = await window.office.setApiKey(key)
    setBusy(false)
    if (res.ok) setKey('')
    else setError(res.error ?? "Couldn't save the key.")
  }

  return (
    <form className="key-form" onSubmit={save}>
      <input
        type="password"
        placeholder="sk-ant-..."
        value={key}
        onChange={(e) => setKey(e.target.value)}
        autoComplete="off"
      />
      <button type="submit" disabled={!key.trim() || busy}>
        {busy ? 'Checking…' : 'Save key'}
      </button>
      {error && <p className="error">{error}</p>}
    </form>
  )
}

export function SettingsPanel() {
  const settings = useOffice((s) => s.snap?.settings)
  const [keyTrouble, setKeyTrouble] = useState('')
  if (!settings) return null
  const update = (patch: Partial<Omit<Settings, 'hasApiKey'>>) => window.office.updateSettings(patch)
  const onCloud = settings.runsOn === 'cloud'
  const capLabel = (dollars: number) =>
    dollars === 0 ? 'No cap' : '$' + dollars + (dollars === DEFAULT_CLOUD_CAP ? ' (default)' : '')

  return (
    <div className="settings">
      <section>
        <h3>Anthropic API key</h3>
        {settings.hasApiKey ? (
          <div className="row">
            <span className="pill approved">Key saved securely on this computer</span>
            <button
              className="ghost danger"
              onClick={async () => {
                setKeyTrouble('')
                const result = await window.office.clearApiKey()
                if (!result.ok) setKeyTrouble(result.error ?? "The key couldn't be removed.")
              }}
            >
              Remove key
            </button>
            {keyTrouble && <p className="warn small">{keyTrouble}</p>}
          </div>
        ) : (
          <>
            <p className="muted">
              Your agents run on Claude using your own key. It's encrypted with your system keychain and never leaves
              this computer except to call Anthropic. Get one at console.anthropic.com.
            </p>
            <ApiKeyForm />
          </>
        )}
      </section>

      <section className="where">
        <h3>Where your team works</h3>
        <select value={onCloud ? 'cloud' : 'computer'} onChange={(e) => update({ runsOn: e.target.value as Settings['runsOn'] })}>
          <option value="computer">On this computer</option>
          <option value="cloud">On Anthropic's cloud (beta)</option>
        </select>
        {onCloud ? (
          <>
            <p className="muted">
              Agents keep working after you close the app or switch your computer off. They do their research and
              writing there, then wait for you to open the app before anything goes into your Approvals, Leads or
              Memory. Nothing is ever sent from the cloud: posts and emails still only go out from this app, after
              your OK.
            </p>
            <p className="muted small">
              This uses Anthropic's hosted agents, which are in beta. Anthropic adds a small charge to your key for each
              hour an agent is working there, on top of the usual Claude usage.
            </p>
            <label className="cap">
              <span>The most one task can spend</span>
              <select value={settings.cloudCap ?? DEFAULT_CLOUD_CAP} onChange={(e) => update({ cloudCap: Number(e.target.value) })}>
                {CLOUD_CAPS.map((dollars) => (
                  <option key={dollars} value={dollars}>
                    {capLabel(dollars)}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted small">
              Counted at Anthropic's list prices. A task that reaches it stops and tells you. On the cloud this is the
              hard stop: the web search limit below is something the agent is told to keep to, not a lock.
            </p>
          </>
        ) : (
          <p className="muted">Agents work while this app is open. Closing it stops them, and they start again when you're back.</p>
        )}
      </section>

      <Connections />

      <section>
        <h3>Model</h3>
        <select value={settings.model} onChange={(e) => update({ model: e.target.value })}>
          {MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </section>

      <section>
        <h3>Effort</h3>
        <p className="muted">Higher effort means deeper thinking, slower answers and more tokens.</p>
        <select value={settings.effort} onChange={(e) => update({ effort: e.target.value as Settings['effort'] })}>
          <option value="low">Low</option>
          <option value="medium">Medium (default)</option>
          <option value="high">High</option>
          <option value="xhigh">Extra high</option>
        </select>
      </section>

      <section>
        <h3>Web searches</h3>
        <p className="muted">
          How many web searches an agent can make in one go. Raise it if agents say they've hit their search limit.
          More searches mean deeper research, slower answers and a higher bill, as Anthropic charges for each search.
        </p>
        <select value={settings.searchLimit} onChange={(e) => update({ searchLimit: Number(e.target.value) })}>
          {SEARCH_LIMITS.map((n) => (
            <option key={n} value={n}>
              Up to {n} searches{n === DEFAULT_SEARCH_LIMIT ? ' (default)' : ''}
            </option>
          ))}
        </select>
        <p className="muted small">A follow-up starts with a fresh allowance, so you can always ask an agent to keep digging.</p>
      </section>

      <section>
        <h3>Autopilot</h3>
        <label className="toggle">
          <input type="checkbox" checked={settings.autopilot} onChange={(e) => update({ autopilot: e.target.checked })} />
          <span>Let free agents pick up unassigned tasks that match their skills</span>
        </label>
        <p className="muted small">
          Tags decide who takes what. For example, a task tagged research goes to Rae, leads to Leo, social to Sol and
          email to Pip. Even on autopilot, nothing gets posted or sent without your OK.
        </p>
      </section>
    </div>
  )
}
