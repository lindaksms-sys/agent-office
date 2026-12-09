import { useState } from 'react'
import { getAgent } from '@shared/agents'
import { LEAD_STATUSES } from '@shared/leads'
import type { Lead, LeadStatus } from '@shared/types'
import { EMPTY_LEADS, useOffice } from '../store'

/** A web address safe to open: only http and https links become clickable. */
function link(url: string): string | null {
  const full = /^https?:\/\//i.test(url) ? url : /^[\w-]+(\.[\w-]+)+/.test(url) ? `https://${url}` : ''
  try {
    return full ? new URL(full).href : null
  } catch {
    return null
  }
}

function LeadCard({ lead }: { lead: Lead }) {
  const agent = getAgent(lead.foundBy)
  const website = link(lead.website)
  const source = link(lead.source)
  const title = lead.name || lead.company
  const subtitle = [lead.role, lead.name ? lead.company : ''].filter(Boolean).join(', ')
  return (
    <div className={`lead ${lead.status}`} style={{ borderLeftColor: agent?.colour ?? '#555' }}>
      <div className="lead-head">
        <strong>{title}</strong>
        <select
          value={lead.status}
          onChange={(e) => window.office.setLeadStatus(lead.id, e.target.value as LeadStatus)}
          aria-label={`Status of ${title}`}
        >
          {LEAD_STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      {subtitle && <div className="muted small">{subtitle}</div>}
      <p className="fit">{lead.fit}</p>
      <div className="lead-facts small">
        {lead.email ? (
          <button className="ghost" onClick={() => window.office.copyText(lead.email)} title="Copy the email address">
            {lead.email}
          </button>
        ) : (
          <span className="muted">No published email</span>
        )}
        {website && (
          <a href={website} target="_blank" rel="noreferrer">
            Website
          </a>
        )}
        {source && (
          <a href={source} target="_blank" rel="noreferrer">
            Where {agent?.name ?? 'the agent'} found them
          </a>
        )}
        <button className="ghost danger" onClick={() => window.office.deleteLead(lead.id)}>
          Remove
        </button>
      </div>
    </div>
  )
}

export function Leads() {
  const leads = useOffice((s) => s.snap?.leads ?? EMPTY_LEADS)
  const [saved, setSaved] = useState<string | null>(null)
  const finder = getAgent('leadgen')
  const writer = getAgent('outreach')
  const fresh = leads.filter((l) => l.status === 'new' && l.email).length
  const sorted = [...leads].sort((a, b) => b.createdAt - a.createdAt)

  const exportList = async () => {
    const path = await window.office.exportLeads()
    if (path) setSaved(path)
  }

  const draftOutreach = () =>
    window.office.createTask({
      title: 'Write first emails to the new leads',
      brief:
        'Write a short, personal first email to every lead on the list whose status is "new" and who has an email address. ' +
        'Send each one for approval.',
      assignee: 'outreach',
      tags: ['outreach']
    })

  return (
    <div className="leads">
      <p className="muted">
        Potential customers {finder?.name ?? 'the lead generation agent'} has found. Give {finder?.name ?? 'them'} a task
        on the board that says who your ideal customer is and they'll fill this list. Only details published for business
        contact are kept.
      </p>
      {leads.length > 0 && (
        <div className="row lead-actions">
          <button onClick={draftOutreach} disabled={fresh === 0} title="Emails wait in Approvals. Nothing is sent without your OK.">
            Ask {writer?.name ?? 'Outreach'} to write to {fresh} new {fresh === 1 ? 'lead' : 'leads'}
          </button>
          <button className="ghost" onClick={exportList}>
            Save as spreadsheet
          </button>
        </div>
      )}
      {saved && <p className="muted small">Saved to {saved}</p>}
      {leads.length === 0 && <div className="empty">No leads yet.</div>}
      {sorted.map((l) => (
        <LeadCard key={l.id} lead={l} />
      ))}
    </div>
  )
}
