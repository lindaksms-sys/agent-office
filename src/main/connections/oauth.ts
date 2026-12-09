import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

const urlSafe = (bytes: Buffer) => bytes.toString('base64url')

export interface AuthCode {
  code: string
  /** The secret that proves the token request comes from the app that started the sign-in (PKCE). */
  verifier: string
  redirectUri: string
}

export interface AuthRequest {
  /** The service's sign-in page. */
  authUrl: string
  clientId: string
  scopes: string[]
  /** Extra query parameters some services want. */
  extra?: Record<string, string>
  /** Opens the sign-in page in the user's browser. */
  open(url: string): void | Promise<void>
  /** How long to wait for the user to finish signing in. */
  timeoutMs?: number
  signal?: AbortSignal
}

const page = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><title>Agent Office</title>` +
  `<body style="font-family:system-ui,sans-serif;background:#0f1115;color:#e8e9ed;display:grid;place-items:center;height:100vh;margin:0">` +
  `<div style="text-align:center"><h1 style="font-size:22px">${title}</h1><p style="color:#8b92a1">${text}</p></div></body>`

/**
 * Signs the user in through their browser and hands back a one-time code.
 *
 * The app listens on a port on this computer only (127.0.0.1), sends the user to the service's
 * sign-in page and waits for the service to send them back to that port. This is the standard
 * flow for desktop apps: the password is only ever typed into the service's own page.
 */
export async function requestAuthCode(req: AuthRequest): Promise<AuthCode> {
  const verifier = urlSafe(randomBytes(48))
  const challenge = urlSafe(createHash('sha256').update(verifier).digest())
  const state = urlSafe(randomBytes(24))

  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    const code = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Sign-in took too long. Try again when you\'re ready.')),
        req.timeoutMs ?? 5 * 60_000
      )
      req.signal?.addEventListener('abort', () => reject(new Error('Sign-in was cancelled.')))
      server.on('request', (incoming, res) => {
        const url = new URL(incoming.url ?? '/', redirectUri)
        // Browsers also ask for things like /favicon.ico. Only the sign-in answer matters.
        if (url.pathname !== '/' || (!url.searchParams.has('code') && !url.searchParams.has('error'))) {
          res.writeHead(404).end()
          return
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        // The state value proves this answer belongs to the sign-in this app started.
        if (url.searchParams.get('state') !== state) {
          res.writeHead(400).end(page('That didn\'t work', 'This sign-in didn\'t start from Agent Office. Close this tab and try again from the app.'))
          return
        }
        clearTimeout(timer)
        const error = url.searchParams.get('error')
        const got = url.searchParams.get('code')
        if (error || !got) {
          res.end(page('Not connected', 'You can close this tab and go back to Agent Office.'))
          reject(new Error(error === 'access_denied' ? 'You cancelled the sign-in.' : `Sign-in failed: ${error ?? 'no code came back'}.`))
          return
        }
        res.end(page('Connected', 'You can close this tab and go back to Agent Office.'))
        resolve(got)
      })
    })

    const url = new URL(req.authUrl)
    const params: Record<string, string> = {
      ...req.extra,
      client_id: req.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: req.scopes.join(' '),
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256'
    }
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
    await req.open(url.toString())
    return { code: await code, verifier, redirectUri }
  } finally {
    server.close()
    server.closeAllConnections?.()
  }
}
