import type { UpdateNews } from '@shared/types'

/**
 * Lets an installed copy on Windows update itself: a newer published version is downloaded quietly in
 * the background, then the user is offered "Restart to update", and it's also put in place whenever the
 * app is next closed. The installers aren't signed, which Windows updates don't need. A Mac can't update
 * itself without Apple's paid signing, so there the app only says a new version is out, as before.
 *
 * It only ever looks at this project's published releases on GitHub. Drafts are never offered.
 */

/** The part of electron-updater's autoUpdater this uses. Tests pass a stand-in. */
export interface Updater {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowPrerelease: boolean
  on(event: 'update-available' | 'update-downloaded', listener: (info: { version: string }) => void): unknown
  on(event: 'error', listener: (err: Error) => void): unknown
  checkForUpdates(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

const RELEASES = 'https://github.com/lindaksms-sys/agent-office/releases'

/** How often to look again while the app stays open. */
const LOOK_EVERY_MS = 6 * 60 * 60_000

export class SelfUpdate {
  private news: UpdateNews | null = null
  private broken = false
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    private updater: Updater,
    /** Told every time there's something new to show. */
    private onNews: (news: UpdateNews | null) => void,
    /** False while the user has turned off looking for new versions. */
    private allowed: () => boolean
  ) {
    updater.autoDownload = true
    updater.autoInstallOnAppQuit = true
    updater.allowPrerelease = false
    updater.on('update-available', (info) => this.set({ version: info.version, url: `${RELEASES}/tag/v${info.version}`, stage: 'downloading' }))
    updater.on('update-downloaded', (info) => this.set({ version: info.version, url: `${RELEASES}/tag/v${info.version}`, stage: 'ready' }))
    // Anything going wrong (no internet, a download cut off) leaves the plain "new version is out" link in charge.
    updater.on('error', () => {
      this.broken = true
      if (this.news?.stage === 'downloading') this.set({ version: this.news.version, url: this.news.url })
    })
  }

  private set(news: UpdateNews): void {
    this.news = news
    this.onNews(news)
  }

  /** What there is to show right now: a version being fetched, one ready to put in place, or nothing. */
  current(): UpdateNews | null {
    return this.news
  }

  /** True once a downloaded version is waiting, so it's the one to offer instead of a link. */
  ready(): boolean {
    return this.news?.stage === 'ready' && !this.broken
  }

  /** Looks now, then every few hours while the app is open. */
  start(): void {
    void this.look()
    this.timer = setInterval(() => void this.look(), LOOK_EVERY_MS)
    this.timer.unref?.()
  }

  async look(): Promise<void> {
    if (!this.allowed() || this.news?.stage === 'ready') return
    this.broken = false
    try {
      await this.updater.checkForUpdates()
    } catch {
      this.broken = true
    }
  }

  /** Closes the app, puts the new version in place without asking again, and opens it. */
  restart(): boolean {
    if (!this.ready()) return false
    this.updater.quitAndInstall(true, true)
    return true
  }
}
