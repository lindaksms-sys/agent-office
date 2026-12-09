/** An email an agent drafted, split into the parts a mail service needs. */
export interface EmailDraft {
  subject: string
  body: string
}

const ADDRESS = /^[^\s@<>,;:"']+@[^\s@<>,;:"']+\.[^\s@<>,;:"']+$/

/** True for one plain email address, with nothing else around it. */
export function isEmailAddress(text: string): boolean {
  return ADDRESS.test(text.trim())
}

/**
 * Agents write emails as a "Subject: ..." line, a blank line and then the body.
 * When there's no subject line the whole text is the body and the fallback is used.
 */
export function parseEmailDraft(content: string, fallbackSubject: string): EmailDraft {
  const text = content.replace(/\r\n/g, '\n').trim()
  const match = /^subject:[ \t]*(.*)\n+([\s\S]*)$/i.exec(text)
  const subject = (match ? match[1] : fallbackSubject).replace(/[\r\n]+/g, ' ').trim()
  return { subject: subject || '(no subject)', body: (match ? match[2] : text).trim() }
}

function base64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

/** A header value that's safe whatever characters it holds, and can't smuggle in extra headers. */
function headerText(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim()
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${base64(clean)}?=`
}

/** The email as the raw text mail servers pass around (RFC 5322), in plain text and UTF-8. */
export function buildMimeMessage(to: string, draft: EmailDraft): string {
  if (!isEmailAddress(to)) throw new Error(`"${to}" isn't an email address.`)
  const body = base64(draft.body.replace(/\r?\n/g, '\r\n')).replace(/(.{76})/g, '$1\r\n')
  return [
    `To: ${to.trim()}`,
    `Subject: ${headerText(draft.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body
  ].join('\r\n')
}

/** Base64 with the URL-safe alphabet and no padding, which is how the Gmail API wants a message. */
export function base64Url(text: string): string {
  return base64(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
