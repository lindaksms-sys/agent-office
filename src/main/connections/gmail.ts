import { base64Url, buildMimeMessage, type EmailDraft } from '@shared/email'
import { requestAuthCode, type AuthRequest } from './oauth'

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'

/**
 * The least the app needs: permission to send, and the address it's sending from.
 * It can't read, search or delete the user's mail.
 */
export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'openid', 'email']

/** What's kept (encrypted) for a connected Gmail account. */
export interface GmailAccount {
  clientId: string
  clientSecret: string
  refreshToken: string
  email: string
}

type Fetch = typeof fetch

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

/** Google's error, in words a person can act on. */
function googleError(status: number, body: Record<string, unknown>): Error {
  const code = typeof body.error === 'string' ? body.error : ''
  const nested = body.error && typeof body.error === 'object' ? (body.error as { message?: string }).message : ''
  const description = typeof body.error_description === 'string' ? body.error_description : nested || ''
  if (code === 'invalid_grant') return new Error('Google has signed this app out. Connect Gmail again in Settings.')
  if (code === 'invalid_client') return new Error("Google didn't recognise the client ID or secret. Check you copied both in full.")
  if (code === 'redirect_uri_mismatch') return new Error('The Google client must be of type "Desktop app". Create a new one and try again.')
  if (status === 403 && /has not been used|disabled/i.test(description)) {
    return new Error('The Gmail API is switched off for your Google project. Turn it on in the Google Cloud console and try again.')
  }
  return new Error(`Google said no (${status})${description ? `: ${description}` : code ? `: ${code}` : ''}`)
}

async function token(fetchImpl: Fetch, params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString()
  })
  const body = await readJson(res)
  if (!res.ok) throw googleError(res.status, body)
  return body
}

/** Signs in with the user's own Google keys and returns what's needed to send later. */
export async function connectGmail(
  keys: { clientId: string; clientSecret: string },
  open: AuthRequest['open'],
  fetchImpl: Fetch = fetch,
  timeoutMs?: number
): Promise<GmailAccount> {
  const clientId = keys.clientId.trim()
  const clientSecret = keys.clientSecret.trim()
  if (!/\.apps\.googleusercontent\.com$/.test(clientId)) {
    throw new Error('That doesn\'t look like a Google client ID. It ends in ".apps.googleusercontent.com".')
  }
  if (!clientSecret) throw new Error('Paste the client secret too.')

  const auth = await requestAuthCode({ authUrl: AUTH_URL, clientId, scopes: GMAIL_SCOPES, open, timeoutMs })
  const tokens = await token(fetchImpl, {
    grant_type: 'authorization_code',
    code: auth.code,
    code_verifier: auth.verifier,
    redirect_uri: auth.redirectUri,
    client_id: clientId,
    client_secret: clientSecret
  })
  const refreshToken = typeof tokens.refresh_token === 'string' ? tokens.refresh_token : ''
  const accessToken = typeof tokens.access_token === 'string' ? tokens.access_token : ''
  if (!refreshToken || !accessToken) throw new Error("Google didn't return a sign-in that lasts. Try connecting again.")
  const granted = typeof tokens.scope === 'string' ? tokens.scope.split(' ') : GMAIL_SCOPES
  if (!granted.includes(GMAIL_SCOPES[0])) {
    throw new Error('Permission to send email wasn\'t ticked on Google\'s page. Connect again and allow "Send email on your behalf".')
  }

  const res = await fetchImpl(USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` } })
  const info = await readJson(res)
  if (!res.ok) throw googleError(res.status, info)
  const email = typeof info.email === 'string' ? info.email : ''
  if (!email) throw new Error("Google didn't say which account signed in. Try connecting again.")
  return { clientId, clientSecret, refreshToken, email }
}

/** Sends one plain-text email from the connected account. Resolves with Gmail's id for the message. */
export async function sendGmail(account: GmailAccount, to: string, draft: EmailDraft, fetchImpl: Fetch = fetch): Promise<string> {
  const raw = base64Url(buildMimeMessage(to, draft))
  const tokens = await token(fetchImpl, {
    grant_type: 'refresh_token',
    refresh_token: account.refreshToken,
    client_id: account.clientId,
    client_secret: account.clientSecret
  })
  const res = await fetchImpl(SEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${String(tokens.access_token)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw })
  })
  const body = await readJson(res)
  if (!res.ok) throw googleError(res.status, body)
  return typeof body.id === 'string' ? body.id : ''
}

/** Tells Google to forget the sign-in. Failing here doesn't matter: the local copy is deleted either way. */
export async function revokeGmail(account: GmailAccount, fetchImpl: Fetch = fetch): Promise<void> {
  try {
    await fetchImpl(REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: account.refreshToken }).toString()
    })
  } catch {
    // Offline, or already revoked.
  }
}
