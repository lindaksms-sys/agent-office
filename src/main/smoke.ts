import { app, type BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'

/** How long the window gets to come up before the check gives up. */
const GIVE_UP_MS = 90_000

/** What the check looks at in the window once it has loaded. Runs in the page. */
const LOOK = `({
  tabs: document.querySelectorAll('.tabs button').length,
  team: document.querySelectorAll('.roster .dot').length,
  office: document.querySelectorAll('canvas').length > 0,
  noOffice: !!document.querySelector('.scene-trouble')
})`

interface Seen {
  tabs: number
  team: number
  office: boolean
  noOffice: boolean
}

/**
 * A start-up check for a freshly built app, used by the build on GitHub: open the window, see that the
 * side panel and the team are there, write what was seen to `file` and quit. It runs on made-up work in a
 * throwaway folder, so it never touches a real office or calls Claude. A built app that can't start, for
 * example because something it needs was left out of the installer, fails here and not on someone's computer.
 */
export function startUpCheck(win: BrowserWindow, file: string): void {
  let over = false
  const finish = (ok: boolean, detail: Record<string, unknown>): void => {
    if (over) return
    over = true
    const report = { ok, version: app.getVersion(), installed: app.isPackaged, platform: process.platform, arch: process.arch, ...detail }
    try {
      writeFileSync(file, JSON.stringify(report, null, 2), 'utf8')
    } catch {
      // Nowhere to write: the exit code still says how it went.
    }
    app.exit(ok ? 0 : 1)
  }

  setTimeout(() => finish(false, { why: "The window didn't come up in time." }), GIVE_UP_MS)
  win.webContents.on('did-fail-load', (_e, _code, why) => finish(false, { why: `The window couldn't load: ${why}` }))
  win.webContents.on('render-process-gone', (_e, gone) => finish(false, { why: `The window stopped: ${gone.reason}` }))
  win.webContents.once('did-finish-load', async () => {
    // The page draws a moment after it loads. Look a few times before deciding it never will.
    let seen: Seen | null = null
    for (let i = 0; i < 40 && !over; i++) {
      try {
        seen = (await win.webContents.executeJavaScript(LOOK)) as Seen
      } catch {
        seen = null
      }
      // Either the 3D office or the message that stands in for it counts: both mean the app is usable.
      if (seen && seen.tabs >= 6 && seen.team >= 8 && (seen.office || seen.noOffice)) return finish(true, { ...seen })
      await new Promise((r) => setTimeout(r, 500))
    }
    finish(false, { why: "The window loaded but the app didn't appear in it.", ...(seen ?? {}) })
  })
}
