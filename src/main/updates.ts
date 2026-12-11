import { isNewer, parseVersion } from '@shared/version'
import type { UpdateNews } from '@shared/types'

/** Where published versions of the app are listed. */
const RELEASES = 'https://github.com/lindaksms-sys/agent-office/releases'
const LATEST = 'https://api.github.com/repos/lindaksms-sys/agent-office/releases/latest'

/** A check that found nothing new isn't repeated for this long. */
const CHECK_EVERY_MS = 6 * 60 * 60_000

type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>

/**
 * Asks GitHub for the newest published version. The request says nothing about the user or their
 * office: it's the same for everyone. Drafts and test versions aren't offered. Any trouble at all
 * (no internet, no releases yet, an answer that doesn't look right) means "nothing new".
 */
export async function latestVersion(current: string, fetcher: Fetch = fetch): Promise<UpdateNews | null> {
  try {
    const res = await fetcher(LATEST, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'agent-office' },
      signal: AbortSignal.timeout(10_000)
    })
    if (!res.ok) return null
    const body = (await res.json()) as { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown } | null
    if (!body || body.draft === true || body.prerelease === true) return null
    const tag = typeof body.tag_name === 'string' ? body.tag_name : ''
    const version = parseVersion(tag)
    if (!version || !isNewer(tag, current)) return null
    // Only ever send people to this project's own releases page, whatever the answer says.
    const page = typeof body.html_url === 'string' && body.html_url.startsWith(RELEASES + '/') ? body.html_url : RELEASES
    return { version: version.join('.'), url: page }
  } catch {
    return null
  }
}

/** Remembers the last answer so opening Settings or the window again doesn't ask GitHub each time. */
export class UpdateWatch {
  private last: { at: number; news: UpdateNews | null } | null = null
  private going: Promise<UpdateNews | null> | null = null

  constructor(
    private current: string,
    private fetcher: Fetch = (url, init) => fetch(url, init),
    private now: () => number = Date.now
  ) {}

  /** `fresh` asks again even if the last answer is recent: the user pressed the button. */
  check(fresh = false): Promise<UpdateNews | null> {
    if (this.going) return this.going
    if (!fresh && this.last && this.now() - this.last.at < CHECK_EVERY_MS) return Promise.resolve(this.last.news)
    this.going = latestVersion(this.current, this.fetcher)
      .then((news) => {
        this.last = { at: this.now(), news }
        return news
      })
      .finally(() => {
        this.going = null
      })
    return this.going
  }
}
