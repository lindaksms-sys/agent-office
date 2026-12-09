import { describe, expect, it } from 'vitest'
import { deliveryRoute } from '../src/shared/delivery'
import { base64Url, buildMimeMessage, isEmailAddress, parseEmailDraft } from '../src/shared/email'
import type { ConnectionStatus } from '../src/shared/types'

const decode = (b64: string) => Buffer.from(b64, 'base64').toString('utf8')

describe('parseEmailDraft', () => {
  it('splits the subject line from the body', () => {
    expect(parseEmailDraft('Subject: Quick question\n\nHi Sam,\n\nAre you free?', 'Task')).toEqual({
      subject: 'Quick question',
      body: 'Hi Sam,\n\nAre you free?'
    })
  })

  it('copes with Windows line endings and a lower-case subject', () => {
    expect(parseEmailDraft('subject: Hello\r\n\r\nBody', 'Task')).toEqual({ subject: 'Hello', body: 'Body' })
  })

  it('uses the task title when the agent left the subject out', () => {
    expect(parseEmailDraft('Hi Sam,\nAre you free?', 'Write to Sam')).toEqual({
      subject: 'Write to Sam',
      body: 'Hi Sam,\nAre you free?'
    })
    expect(parseEmailDraft('Hi', '')).toEqual({ subject: '(no subject)', body: 'Hi' })
  })
})

describe('isEmailAddress', () => {
  it('accepts one plain address and nothing else', () => {
    expect(isEmailAddress(' sam@bakerco.example ')).toBe(true)
    expect(isEmailAddress('Sam <sam@bakerco.example>')).toBe(false)
    expect(isEmailAddress('sam@bakerco.example, jo@bakerco.example')).toBe(false)
    expect(isEmailAddress('My LinkedIn profile')).toBe(false)
  })
})

describe('buildMimeMessage', () => {
  it('writes a plain-text UTF-8 email', () => {
    const mime = buildMimeMessage('sam@bakerco.example', { subject: 'Hello', body: 'Hi Sam,\nSee you at the café.' })
    const [head, body] = mime.split('\r\n\r\n')
    expect(head.split('\r\n')).toEqual([
      'To: sam@bakerco.example',
      'Subject: Hello',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64'
    ])
    expect(decode(body.replace(/\r\n/g, ''))).toBe('Hi Sam,\r\nSee you at the café.')
  })

  it('encodes a subject with accents and keeps long bodies in short lines', () => {
    const mime = buildMimeMessage('sam@bakerco.example', { subject: 'Café opening', body: 'x'.repeat(500) })
    expect(mime).toContain(`Subject: =?UTF-8?B?${Buffer.from('Café opening').toString('base64')}?=`)
    for (const line of mime.split('\r\n')) expect(line.length).toBeLessThanOrEqual(78)
  })

  it("can't be tricked into adding recipients through the subject or the address", () => {
    const mime = buildMimeMessage('sam@bakerco.example', { subject: 'Hello\r\nBcc: someone@else.example', body: 'Hi' })
    expect(mime.split('\r\n\r\n')[0]).not.toMatch(/^Bcc:/m)
    expect(() => buildMimeMessage('sam@bakerco.example\r\nBcc: x@y.example', { subject: 'Hi', body: 'Hi' })).toThrow()
    expect(() => buildMimeMessage('a@b.example, c@d.example', { subject: 'Hi', body: 'Hi' })).toThrow()
  })
})

describe('base64Url', () => {
  it('uses the URL-safe alphabet with no padding', () => {
    const encoded = base64Url('??>>~~ any text')
    expect(encoded).not.toMatch(/[+/=]/)
    expect(Buffer.from(encoded, 'base64url').toString('utf8')).toBe('??>>~~ any text')
  })
})

describe('deliveryRoute', () => {
  const gmail: ConnectionStatus = { id: 'gmail', connected: true, account: 'me@example.com' }

  it('sends emails through Gmail when it is connected', () => {
    expect(deliveryRoute({ channel: 'Email', destination: 'sam@bakerco.example' }, [gmail])).toBe(gmail)
    expect(deliveryRoute({ channel: 'Follow-up email', destination: 'sam@bakerco.example' }, [gmail])).toBe(gmail)
  })

  it('leaves everything else to be copied', () => {
    expect(deliveryRoute({ channel: 'Email', destination: 'sam@bakerco.example' }, [{ ...gmail, connected: false }])).toBeNull()
    expect(deliveryRoute({ channel: 'Email', destination: 'The team' }, [gmail])).toBeNull()
    expect(deliveryRoute({ channel: 'LinkedIn post', destination: 'sam@bakerco.example' }, [gmail])).toBeNull()
    expect(deliveryRoute({ channel: 'Email', destination: 'sam@bakerco.example' }, [])).toBeNull()
  })
})
