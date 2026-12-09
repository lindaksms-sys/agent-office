import type { Lead, LeadStatus, NewLead } from './types'

export const LEAD_STATUSES: { value: LeadStatus; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'replied', label: 'Replied' },
  { value: 'not-a-fit', label: 'Not a fit' }
]

const FIELDS = ['name', 'company', 'role', 'email', 'website', 'source', 'fit'] as const

/** Tidies what an agent sent. Returns a message instead when the lead isn't usable. */
export function cleanLead(input: Record<string, unknown>): NewLead | string {
  const lead = {} as NewLead
  for (const field of FIELDS) {
    const value = input[field]
    if (typeof value !== 'string') return `Invalid input: "${field}" must be text. Use an empty string when unknown.`
    lead[field] = value.trim()
  }
  if (!lead.name && !lead.company) return 'A lead needs a name or a company.'
  if (!lead.source) return 'A lead needs the page you found it on.'
  if (lead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) {
    return `"${lead.email}" isn't an email address. Leave the email empty if none is published.`
  }
  return lead
}

const key = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim()

/** True when two leads are the same person or business: same email, or same name at the same company. */
export function sameLead(a: NewLead, b: NewLead): boolean {
  if (a.email && b.email) return key(a.email) === key(b.email)
  return key(a.name) === key(b.name) && key(a.company) === key(b.company)
}

/** The leads list as an agent sees it. */
export function leadsForAgent(leads: Lead[]): string {
  if (leads.length === 0) return 'The leads list is empty.'
  return JSON.stringify(
    leads.map(({ name, company, role, email, website, fit, status }) => ({ name, company, role, email, website, fit, status })),
    null,
    1
  )
}

/**
 * One spreadsheet cell. Quotes anything with a comma, quote or line break, and stops a cell that
 * starts like a formula from being run when the file is opened in a spreadsheet.
 */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** The leads list as a CSV file that opens in Excel, Numbers and Google Sheets. */
export function leadsCsv(leads: Lead[]): string {
  const header = ['Name', 'Company', 'Role', 'Email', 'Website', 'Why they fit', 'Found at', 'Status', 'Added']
  const rows = leads.map((l) => [
    l.name,
    l.company,
    l.role,
    l.email,
    l.website,
    l.fit,
    l.source,
    LEAD_STATUSES.find((s) => s.value === l.status)?.label ?? l.status,
    new Date(l.createdAt).toISOString().slice(0, 10)
  ])
  return [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}
