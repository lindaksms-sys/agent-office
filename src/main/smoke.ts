import { app, type BrowserWindow } from 'electron'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFolderFile } from './folder-files'
import { recorderReady } from './recorder'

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

/** A one-page PDF and Word document, so the check can see that documents in shared folders can be read. */
const TINY_PDF = 'JVBERi0xLjMKJZOMi54gUmVwb3J0TGFiIEdlbmVyYXRlZCBQREYgZG9jdW1lbnQgKG9wZW5zb3VyY2UpCjEgMCBvYmoKPDwKL0YxIDIgMCBSCj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9CYXNlRm9udCAvSGVsdmV0aWNhIC9FbmNvZGluZyAvV2luQW5zaUVuY29kaW5nIC9OYW1lIC9GMSAvU3VidHlwZSAvVHlwZTEgL1R5cGUgL0ZvbnQKPj4KZW5kb2JqCjMgMCBvYmoKPDwKL0NvbnRlbnRzIDcgMCBSIC9NZWRpYUJveCBbIDAgMCA1OTUuMjc1NiA4NDEuODg5OCBdIC9QYXJlbnQgNiAwIFIgL1Jlc291cmNlcyA8PAovRm9udCAxIDAgUiAvUHJvY1NldCBbIC9QREYgL1RleHQgL0ltYWdlQiAvSW1hZ2VDIC9JbWFnZUkgXQo+PiAvUm90YXRlIDAgL1RyYW5zIDw8Cgo+PiAKICAvVHlwZSAvUGFnZQo+PgplbmRvYmoKNCAwIG9iago8PAovUGFnZU1vZGUgL1VzZU5vbmUgL1BhZ2VzIDYgMCBSIC9UeXBlIC9DYXRhbG9nCj4+CmVuZG9iago1IDAgb2JqCjw8Ci9BdXRob3IgKGFub255bW91cykgL0NyZWF0aW9uRGF0ZSAoRDoyMDI2MTIxMjE4MzY1NSswMCcwMCcpIC9DcmVhdG9yIChhbm9ueW1vdXMpIC9LZXl3b3JkcyAoKSAvTW9kRGF0ZSAoRDoyMDI2MTIxMjE4MzY1NSswMCcwMCcpIC9Qcm9kdWNlciAoUmVwb3J0TGFiIFBERiBMaWJyYXJ5IC0gXChvcGVuc291cmNlXCkpIAogIC9TdWJqZWN0ICh1bnNwZWNpZmllZCkgL1RpdGxlICh1bnRpdGxlZCkgL1RyYXBwZWQgL0ZhbHNlCj4+CmVuZG9iago2IDAgb2JqCjw8Ci9Db3VudCAxIC9LaWRzIFsgMyAwIFIgXSAvVHlwZSAvUGFnZXMKPj4KZW5kb2JqCjcgMCBvYmoKPDwKL0ZpbHRlciBbIC9BU0NJSTg1RGVjb2RlIC9GbGF0ZURlY29kZSBdIC9MZW5ndGggMTIwCj4+CnN0cmVhbQpHYXBARGJtSF40J0YrPCdAWzotU0xvXm41YFQiT1xZJ1dVQl8jKjpCSTVRcHM0cz4xdSszYiJUJyI8SWdXJ2RqPTZUWjRaKlxXIkhVX0oqK0RZVz0wcFBbbj1gRTo/b0Y0YkpBVzdzKm49Iz48LkdXMC1RKFc2fj5lbmRzdHJlYW0KZW5kb2JqCnhyZWYKMCA4CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDA2MSAwMDAwMCBuIAowMDAwMDAwMDkyIDAwMDAwIG4gCjAwMDAwMDAxOTkgMDAwMDAgbiAKMDAwMDAwMDQwMiAwMDAwMCBuIAowMDAwMDAwNDcwIDAwMDAwIG4gCjAwMDAwMDA3MzEgMDAwMDAgbiAKMDAwMDAwMDc5MCAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9JRCAKWzw1ZGZjZjYxMzE1NDlhZGVlOGY3NGIyNTRmZmY2Yjk2Mz48NWRmY2Y2MTMxNTQ5YWRlZThmNzRiMjU0ZmZmNmI5NjM+XQolIFJlcG9ydExhYiBnZW5lcmF0ZWQgUERGIGRvY3VtZW50IC0tIGRpZ2VzdCAob3BlbnNvdXJjZSkKCi9JbmZvIDUgMCBSCi9Sb290IDQgMCBSCi9TaXplIDgKPj4Kc3RhcnR4cmVmCjEwMDAKJSVFT0YK'
const TINY_DOCX = 'UEsDBBQAAAAIAJuUjF3MVIwQ4AAAAJwBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbH2Qy07DMBBFf8XyFsUTukAIJekCyhJYlA+w7Eli4Zc8bil/z6QtXaDC0r6PM7rd+hC82GMhl2Ivb1UrBUaTrItTL9+3z829XA/d9isjCbZG6uVca34AIDNj0KRSxsjKmErQlZ9lgqzNh54QVm17BybFirE2demQQ/eEo975KjYH/j5hC3qS4vFkXFi91Dl7Z3RlHfbR/qI0Z4Li5NFDs8t0wwYJVwmL8jfgnHvlHYqzKN50qS86sAs+U7Fgk9kFTqr/a67cmcbRGbzkl7ZckkEiHjh4dVGCdvHnfjjOPXwDUEsDBBQAAAAIAJuUjF02V97cogAAABgBAAALAAAAX3JlbHMvLnJlbHONzzsOwjAMBuCrRN6pCwNCqGkXhNQVlQNEiZtGNA8l4XV7MjBQxMBo+/dnuekedmY3isl4x2Fd1cDISa+M0xzOw3G1g65tTjSLXBJpMiGxsuIShynnsEdMciIrUuUDuTIZfbQilzJqDEJehCbc1PUW46cBS5P1ikPs1RrY8Az0j+3H0Ug6eHm15PKPE1+JIouoKXO4+6hQvdtVYQHbBhcvti9QSwMEFAAAAAgAm5SMXReoDAOdAAAA0gAAABEAAAB3b3JkL2RvY3VtZW50LnhtbEWOMQ7CMAxFrxJlpykMCFVtEQsrC4g5JG4bqbEjJ1C4PUkZWJ5lfev5t8e3n8ULODrCTm6rWgpAQ9bh2Mnb9bw5yGPfLo0l8/SASeR7jM3SySml0CgVzQRex4oCYM4GYq9TXnlUC7ENTAZizDo/q11d75XXDmVRPsh+ygwFXJD601h+XIbBGRBGo2DQVtyzqFUlL+SVYeXPof79+i9QSwECFAMUAAAACACblIxdzFSMEOAAAACcAQAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUAxQAAAAIAJuUjF02V97cogAAABgBAAALAAAAAAAAAAAAAACAAREBAABfcmVscy8ucmVsc1BLAQIUAxQAAAAIAJuUjF0XqAwDnQAAANIAAAARAAAAAAAAAAAAAACAAdwBAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAwADALkAAACoAgAAAAA='

/** True when the installed app can read a PDF and a Word document, which need parts that must be packed in. */
async function canReadDocuments(): Promise<{ documents: boolean; documentsWhy?: string }> {
  try {
    const dir = mkdtempSync(join(tmpdir(), 'agent-office-docs-'))
    writeFileSync(join(dir, 'a.pdf'), Buffer.from(TINY_PDF, 'base64'))
    writeFileSync(join(dir, 'a.docx'), Buffer.from(TINY_DOCX, 'base64'))
    const folder = { id: 'check', path: dir, name: 'check', addedAt: 0 }
    const pdf = await readFolderFile(folder, 'a.pdf')
    const word = await readFolderFile(folder, 'a.docx')
    const ok = pdf.text.includes('can read PDFs') && word.text.includes('can read Word')
    return ok ? { documents: true } : { documents: false, documentsWhy: 'The documents read back wrong.' }
  } catch (err) {
    return { documents: false, documentsWhy: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * A start-up check for a freshly built app, used by the build on GitHub: open the window, see that the
 * side panel and the team are there, write what was seen to `file` and quit. It runs on made-up work in a
 * throwaway folder, so it never touches a real office or calls Claude. A built app that can't start, for
 * example because something it needs was left out of the installer, fails here and not on someone's computer.
 * It also reads a tiny PDF and Word document and runs ffmpeg for the video recorder, since those are easy to
 * leave out of an installer.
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
      if (seen && seen.tabs >= 6 && seen.team >= 8 && (seen.office || seen.noOffice)) {
        const docs = await canReadDocuments()
        // The video recorder needs ffmpeg and its music, which have to be packed in beside the app.
        const rec = recorderReady()
        return finish(docs.documents && rec.recorder, { ...seen, ...docs, ...rec })
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    finish(false, { why: "The window loaded but the app didn't appear in it.", ...(seen ?? {}) })
  })
}
