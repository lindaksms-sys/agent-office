import { describe, expect, it } from 'vitest'
import { cleanLead, leadsCsv, leadsForAgent, sameLead } from '../src/shared/leads'
import type { Lead } from '../src/shared/types'

const input = {
  name: ' Sam Baker ',
  company: 'Baker & Co',
  role: 'Owner',
  email: 'sam@bakerco.example',
  website: 'https://bakerco.example',
  source: 'https://bakerco.example/about',
  fit: 'Small bakery in the right area.'
}

const lead = (over: Partial<Lead> = {}): Lead => ({
  ...input,
  name: 'Sam Baker',
  id: '1',
  status: 'new',
  foundBy: 'leadgen',
  taskId: 't',
  createdAt: Date.UTC(2026, 11, 9),
  ...over
})

describe('cleanLead', () => {
  it('trims what the agent sent', () => {
    expect(cleanLead(input)).toMatchObject({ name: 'Sam Baker', email: 'sam@bakerco.example' })
  })

  it('accepts a business with no named person and no email', () => {
    expect(cleanLead({ ...input, name: '', email: '' })).toMatchObject({ company: 'Baker & Co', email: '' })
  })

  it('turns down a lead with no source, no name or a made-up looking email', () => {
    expect(cleanLead({ ...input, source: '' })).toMatch(/page you found/)
    expect(cleanLead({ ...input, name: '', company: '' })).toMatch(/name or a company/)
    expect(cleanLead({ ...input, email: 'sam at bakerco' })).toMatch(/isn't an email address/)
    expect(cleanLead({ ...input, role: undefined })).toMatch(/must be text/)
  })
})

describe('sameLead', () => {
  it('matches on email whatever the letter case', () => {
    expect(sameLead(lead(), lead({ name: 'Someone else', email: 'SAM@BAKERCO.EXAMPLE' }))).toBe(true)
    expect(sameLead(lead(), lead({ email: 'jo@bakerco.example' }))).toBe(false)
  })

  it('matches on name and company when an email is missing', () => {
    expect(sameLead(lead({ email: '' }), lead({ name: 'sam  baker' }))).toBe(true)
    expect(sameLead(lead({ email: '' }), lead({ email: '', company: 'Another bakery' }))).toBe(false)
  })
})

describe('leadsCsv', () => {
  it('writes a header and one row per lead', () => {
    const rows = leadsCsv([lead()]).trim().split('\r\n')
    expect(rows[0]).toBe('Name,Company,Role,Email,Website,Why they fit,Found at,Status,Added')
    expect(rows[1]).toBe(
      'Sam Baker,Baker & Co,Owner,sam@bakerco.example,https://bakerco.example,Small bakery in the right area.,https://bakerco.example/about,New,2026-12-09'
    )
  })

  it('quotes commas, quotes and line breaks', () => {
    const csv = leadsCsv([lead({ fit: 'Sells "sourdough", buns\nand cakes' })])
    expect(csv).toContain('"Sells ""sourdough"", buns\nand cakes"')
  })

  it("stops a cell that looks like a formula from running in a spreadsheet", () => {
    const csv = leadsCsv([lead({ name: '=HYPERLINK("https://bad.example")', company: '+1', role: '@x', fit: '-2' })])
    expect(csv).toContain(`"'=HYPERLINK(""https://bad.example"")",'+1,'@x,`)
    expect(csv).toContain(",'-2,")
  })
})

describe('leadsForAgent', () => {
  it('says so when the list is empty', () => {
    expect(leadsForAgent([])).toBe('The leads list is empty.')
  })

  it('gives the agent contact details and status but no internal ids', () => {
    const text = leadsForAgent([lead()])
    expect(text).toContain('sam@bakerco.example')
    expect(text).toContain('"status": "new"')
    expect(text).not.toContain('taskId')
  })
})
