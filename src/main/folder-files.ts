import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { canRead, cleanRelPath, ending, FOLDER_LIMITS, type FolderEntry } from '@shared/folders'
import type { SharedFolder } from '@shared/types'

/**
 * Reading documents in the folders the user shared. Only ever reads: nothing here writes, moves or deletes.
 * Every path is checked to stay inside its folder, links that point elsewhere are never followed, and files
 * where keys are kept are never opened.
 */

/** Folders that are never worth listing: hidden ones, and ones full of things nobody wrote by hand. */
const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'venv', '.venv', 'dist', 'build', '$RECYCLE.BIN', 'System Volume Information'])

/** The real path of something inside the folder, or a thrown message when it's outside or missing. */
async function inside(folder: SharedFolder, rel: string): Promise<{ root: string; full: string }> {
  let root: string
  try {
    root = await realpath(folder.path)
  } catch {
    throw new Error(`The folder ${folder.name} isn't there any more. The user may have moved or renamed it.`)
  }
  const target = resolve(root, rel)
  let full: string
  try {
    full = await realpath(target)
  } catch {
    throw new Error(`There's no ${rel || 'such file'} in ${folder.name}. Call list_folder_files to see what's there.`)
  }
  // realpath follows links, so this also catches a link inside the folder that points outside it.
  if (full !== root && !full.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error('That is outside the shared folder.')
  return { root, full }
}

/** The readable documents in a folder (or one of its sub-folders), newest change first. */
export async function listFolder(folder: SharedFolder, subRaw = ''): Promise<{ entries: FolderEntry[]; more: boolean; sub: string }> {
  const sub = cleanRelPath(subRaw)
  if (sub === null) throw new Error('Name a sub-folder inside the shared folder, without "..".')
  const { root, full } = await inside(folder, sub)
  if (!(await stat(full)).isDirectory()) throw new Error(`${sub} is a file, not a folder. Read it with read_folder_file.`)
  const found: FolderEntry[] = []
  let more = false
  let looked = 0
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (more || depth > FOLDER_LIMITS.depth) return
    let items
    try {
      items = await readdir(dir, { withFileTypes: true })
    } catch {
      return // A folder the user's account can't open is skipped.
    }
    for (const item of items) {
      if (item.name.startsWith('.') || item.name.startsWith('~$')) continue
      // Links are never followed, so a link can't lead out of the folder.
      if (item.isSymbolicLink()) continue
      const path = join(dir, item.name)
      if (item.isDirectory()) {
        if (!SKIP_DIRS.has(item.name)) await walk(path, depth + 1)
      } else if (item.isFile()) {
        const rel = relative(root, path).split(sep).join('/')
        if (!canRead(rel)) continue
        if (++looked > 5000) {
          more = true
          return
        }
        try {
          const s = await stat(path)
          found.push({ path: rel, size: s.size, modified: s.mtimeMs })
        } catch {
          // Gone between listing and looking: leave it out.
        }
      }
      if (more) return
    }
  }
  await walk(full, 0)
  found.sort((a, b) => b.modified - a.modified)
  return { entries: found.slice(0, FOLDER_LIMITS.listed), more: more || found.length > FOLDER_LIMITS.listed, sub }
}

/** Turns a PDF into text. Passed in so tests don't need a real PDF reader. */
export type PdfReader = (data: Buffer) => Promise<{ text: string; pages: number; read: number }>
/** Turns a Word document into text. */
export type WordReader = (data: Buffer) => Promise<string>

const readPdf: PdfReader = async (data) => {
  const { PDFParse } = await import('pdf-parse')
  const parser = new PDFParse({ data: new Uint8Array(data) })
  try {
    const result = await parser.getText({ first: FOLDER_LIMITS.pdfPages })
    const pages = result.total
    return { text: result.text.replace(/\n-- \d+ of \d+ --\n/g, '\n'), pages, read: Math.min(pages, FOLDER_LIMITS.pdfPages) }
  } finally {
    await parser.destroy()
  }
}

const readWord: WordReader = async (data) => {
  const mammoth = await import('mammoth')
  return (await mammoth.extractRawText({ buffer: data })).value
}

/** One document's text. Throws with words for the agent when it can't or mustn't be read. */
export async function readFolderFile(
  folder: SharedFolder,
  relRaw: string,
  readers: { pdf?: PdfReader; word?: WordReader } = {}
): Promise<{ path: string; text: string; pagesNote: string }> {
  const rel = cleanRelPath(relRaw)
  if (!rel) throw new Error('Give the file\'s path as list_folder_files shows it.')
  if (!canRead(rel)) {
    throw new Error("Agents can only read text, Markdown, CSV, PDF and Word (.docx) documents, and never files where keys are kept.")
  }
  const { full } = await inside(folder, rel)
  const info = await lstat(full)
  if (!info.isFile()) throw new Error(`${rel} isn't a file.`)
  if (info.size > FOLDER_LIMITS.fileBytes) throw new Error(`${rel} is too big to read (over ${FOLDER_LIMITS.fileBytes / 1024 / 1024} MB).`)
  const data = await readFile(full)
  const kind = ending(rel)
  if (kind === 'pdf') {
    let pdf
    try {
      pdf = await (readers.pdf ?? readPdf)(data)
    } catch {
      throw new Error(`${rel} couldn't be read. It may be damaged or locked with a password.`)
    }
    if (!pdf.text.trim()) throw new Error(`${rel} has no text in it to read. It's probably scanned pages, which agents can't read.`)
    return { path: rel, text: pdf.text, pagesNote: pdf.read < pdf.pages ? `, pages 1 to ${pdf.read} of ${pdf.pages}` : '' }
  }
  if (kind === 'docx') {
    let text
    try {
      text = await (readers.word ?? readWord)(data)
    } catch {
      throw new Error(`${rel} couldn't be read as a Word document.`)
    }
    return { path: rel, text, pagesNote: '' }
  }
  const text = data.toString('utf8')
  if (text.includes('\u0000')) throw new Error(`${rel} isn't a text file.`)
  return { path: rel, text: text.replace(/^﻿/, ''), pagesNote: '' }
}
