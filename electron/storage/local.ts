/**
 * Owns external files (those dragged in to browse): absolute-path allowlist validation, read/write,
 * per-directory fs.watch watching, and picking / revealing via system dialogs.
 *
 * The three module-level states (localWatchers / ownWriteAt / pendingLocalChange) and the functions
 * reading/writing them live here.
 */
import { BrowserWindow, dialog, shell } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { t } from '../i18n'
import { describeLocalWriteError } from './localWriteError'

/* ---------- External files (dragged in to browse) ---------- */

/**
 * External **text** file types allowed to read/write via local:read / local:write.
 *
 * The fundamental difference from storage:*: paths here are **absolute** — dragged-in files do not
 * live in the user's data directory to begin with, so the relative-path validation does not apply. Now
 * that this seam exists, keep its scope to "common text suffixes": this channel is for "drag in, take a
 * look, edit a line or two", not a general filesystem entry. Media files (image / audio / video) go
 * through readLocalMedia below.
 */
const LOCAL_TEXT_EXTS = new Set([
  '.md', '.markdown', '.txt', '.html', '.htm',
  '.json', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.css', '.scss', '.less',
  '.py', '.rb', '.php', '.java', '.kt', '.swift', '.c', '.h', '.cpp', '.hpp', '.cc', '.cs',
  '.rs', '.go', '.sh', '.bash', '.zsh', '.bat', '.cmd', '.ps1',
  '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf', '.properties',
  '.xml', '.csv', '.tsv', '.log', '.sql', '.vue', '.svelte', '.dart', '.lua', '.r', '.tex',
  '.graphql', '.gql', '.diff', '.patch', '.dockerfile', '.zig', '.hs', '.scala', '.ex',
])

/** **Media preview** extensions for local files: split from the MEDIA_EXTS table in learn/tabs (suffixes on one side, rendering on the other) */
const LOCAL_MEDIA_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif',
  '.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac', '.opus',
  '.mp4', '.webm', '.mkv', '.mov', '.m4v',
  '.pdf',
  // Dedicated tabs also use this binary read channel: the DOCX editor needs raw OOXML, the EPUB browser needs the raw archive.
  // They do not enter LOCAL_TEXT_EXTS — reading them as utf-8 yields only garbage.
  '.docx',
  '.epub',
  // The PPTX viewer also needs the raw OOXML package (JSZip unpacks and reads slides)
  '.pptx',
])

/** External binary file types allowed to write back: currently DOCX only (EPUB browser is read-only) */
const LOCAL_BINARY_WRITE_EXTS = new Set(['.docx'])

const MEDIA_MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.opus': 'audio/opus',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.epub': 'application/epub+zip',
}

/** Media preview size cap: a 45-minute lesson is about 200MB; anything bigger goes to the system player */
const MEDIA_MAX_BYTES = 200 * 1024 * 1024

/** Validate an external file path: must be absolute and its extension in the allowlist */
function localFile(raw: unknown): string | null {
  const p = typeof raw === 'string' ? raw.trim() : ''
  if (!p || !path.isAbsolute(p)) return null
  const base = path.basename(p).toLowerCase()
  if (base === '.vimrc' || base === '_vimrc' || base === 'vimrc') return p
  return LOCAL_TEXT_EXTS.has(path.extname(p).toLowerCase()) ? p : null
}

/** Validate an external binary path that can be written back: must be absolute and its extension in the allowlist */
function localBinaryWriteFile(raw: unknown): string | null {
  const p = typeof raw === 'string' ? raw.trim() : ''
  if (!p || !path.isAbsolute(p)) return null
  return LOCAL_BINARY_WRITE_EXTS.has(path.extname(p).toLowerCase()) ? p : null
}

/** Read a local media file: return a base64 data URL (used by media preview tabs; see the media view in LocalDoc) */
export async function readLocalMedia(
  raw: unknown,
): Promise<{ ok: boolean; mime?: string; dataUrl?: string; error?: string }> {
  const p = typeof raw === 'string' ? raw.trim() : ''
  const ext = p ? path.extname(p).toLowerCase() : ''
  if (!p || !path.isAbsolute(p) || !LOCAL_MEDIA_EXTS.has(ext)) {
    return { ok: false, error: t('This file type can\'t be previewed here') }
  }
  try {
    const stat = await fsp.stat(p)
    if (!stat.isFile()) return { ok: false, error: t('Not a file') }
    if (stat.size > MEDIA_MAX_BYTES) return { ok: false, error: t('The file is too large (over 200 MB); open it with your system app instead') }
    const mime = MEDIA_MIME[ext] ?? 'application/octet-stream'
    const buf = await fsp.readFile(p)
    return { ok: true, mime, dataUrl: `data:${mime};base64,${buf.toString('base64')}` }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return { ok: false, error: code === 'ENOENT' ? t('The file is gone (it may have been moved or deleted)') : t('Failed to read') }
  }
}

/**
 * Read raw bytes of any local file (**extension unrestricted**): for the "generate a node from this
 * file" copy.
 *
 * Separate from readLocalMedia: media preview allows only renderable kinds, while any file that can
 * open a tab (md / txt / tex / docx / pdf / image…) should be copyable into the target files. The
 * boundary is still absolute path + real file + 200MB cap; no directory enumeration or similar capability
 * is offered.
 */
export async function readLocalBytes(
  raw: unknown,
): Promise<{ ok: boolean; mime?: string; dataUrl?: string; error?: string }> {
  const p = typeof raw === 'string' ? raw.trim() : ''
  if (!p || !path.isAbsolute(p)) return { ok: false, error: t('This file type can\'t be previewed here') }
  try {
    const stat = await fsp.stat(p)
    if (!stat.isFile()) return { ok: false, error: t('Not a file') }
    if (stat.size > MEDIA_MAX_BYTES) return { ok: false, error: t('The file is too large (over 200 MB); open it with your system app instead') }
    const ext = path.extname(p).toLowerCase()
    const mime = MEDIA_MIME[ext] ?? 'application/octet-stream'
    const buf = await fsp.readFile(p)
    return { ok: true, mime, dataUrl: `data:${mime};base64,${buf.toString('base64')}` }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return { ok: false, error: code === 'ENOENT' ? t('The file is gone (it may have been moved or deleted)') : t('Failed to read') }
  }
}

export async function readLocal(raw: unknown): Promise<{ ok: boolean; content?: string; error?: string }> {
  const p = localFile(raw)
  if (!p) return { ok: false, error: t('This file type can\'t be edited here (text files like md / txt / code; media files open in preview automatically)') }
  try {
    return { ok: true, content: await fsp.readFile(p, 'utf-8') }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return { ok: false, error: code === 'ENOENT' ? t('The file is gone (it may have been moved or deleted)') : t('Failed to read') }
  }
}

export async function writeLocal(
  raw: unknown,
  content: unknown,
  onWritten?: (p: string) => void,
): Promise<{ ok: boolean; error?: string }> {
  const p = localFile(raw)
  if (!p) return { ok: false, error: t('This file type can\'t be saved here') }
  try {
    await fsp.writeFile(p, typeof content === 'string' ? content : '', 'utf-8')
    // Written by the app itself: record it, and the watcher ignores this file's changes for a short window,
    // otherwise "save → receive our own external-change notification → tab remount" chases itself
    markLocalOwnWrite(p)
    onWritten?.(p)
    return { ok: true }
  } catch {
    return { ok: false, error: t('Save failed (the file may be locked, or you lack write permission)') }
  }
}

/**
 * Write raw bytes back to an external DOCX (for the built-in DOCX editor save).
 * .docx is a ZIP package; it cannot go through writeLocal's utf-8 text write, otherwise the file is
 * corrupted on the spot.
 */
export async function writeLocalBytes(
  raw: unknown,
  bytes: unknown,
  onWritten?: (p: string) => void,
): Promise<{ ok: boolean; error?: string }> {
  const p = localBinaryWriteFile(raw)
  if (!p) return { ok: false, error: t('This file type can\'t be saved here') }
  try {
    let buf: Buffer
    if (bytes instanceof Uint8Array) buf = Buffer.from(bytes)
    else if (bytes instanceof ArrayBuffer) buf = Buffer.from(bytes)
    else if (typeof bytes === 'string') buf = Buffer.from(bytes, 'base64')
    else return { ok: false, error: t('Save failed: the document content wasn\'t received') }
    if (buf.length > MEDIA_MAX_BYTES) return { ok: false, error: t('The file is too large (over 200 MB); save failed') }
    await fsp.writeFile(p, buf)
    markLocalOwnWrite(p)
    onWritten?.(p)
    return { ok: true }
  } catch (err) {
    console.warn('[local] Write-back failed:', p, err)
    const failure = describeLocalWriteError(err)
    return { ok: false, error: t(failure.key, ...(failure.params ?? [])) }
  }
}

/* ---------- External-file change watch (syncs external changes to open local-file tabs) ---------- */

/**
 * Watch external files for changes (the renderer pushes the list of open-tab paths; see local:watch).
 *
 * Implemented by mounting fs.watch **per directory**, not per file: on Windows editors often save with
 * the atomic "write temp file + rename replace" pattern; a watcher directly on the file dies with the
 * replacement. Watching the directory stays alive and filters by filename only. Several files in the
 * same directory share one watcher.
 */
const localWatchers = new Map<string, { watcher: fs.FSWatcher; files: Set<string> }>()
/** Files we just wrote ourselves: changes whose timestamp falls in this window do not count as "external changes" */
const ownWriteAt = new Map<string, number>()
const OWN_WRITE_WINDOW_MS = 1500
/** Debounce changes to the same file: one editor save often triggers several events */
const pendingLocalChange = new Map<string, ReturnType<typeof setTimeout>>()

/** Record "this file was written by the app" (both local:write and file:saveText go through here) */
export function markLocalOwnWrite(raw: unknown): void {
  const p = typeof raw === 'string' ? path.normalize(raw.trim()) : ''
  if (p) ownWriteAt.set(p, Date.now())
}

function broadcastLocalChange(p: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('local:changed', p)
  }
}

function onWatchedDirEvent(dir: string, filename: string | null): void {
  if (!filename) return
  const entry = localWatchers.get(dir)
  if (!entry) return
  if (!entry.files.has(filename.toLowerCase())) return
  const p = path.join(dir, filename)
  const mine = ownWriteAt.get(p)
  if (mine && Date.now() - mine < OWN_WRITE_WINDOW_MS) return
  const prev = pendingLocalChange.get(p)
  if (prev) clearTimeout(prev)
  pendingLocalChange.set(
    p,
    setTimeout(() => {
      pendingLocalChange.delete(p)
      broadcastLocalChange(p)
    }, 200),
  )
}

function watchLocalPath(p: string): void {
  const dir = path.dirname(p)
  const base = path.basename(p).toLowerCase()
  let entry = localWatchers.get(dir)
  if (!entry) {
    let watcher: fs.FSWatcher
    try {
      watcher = fs.watch(dir, { persistent: false }, (_event, filename) => onWatchedDirEvent(dir, filename))
    } catch {
      // Directory unreadable (file may have been deleted): simply do not watch; the renderer has another fallback for "file gone"
      return
    }
    // On watcher error (directory deleted, permission change), tear it all down; the next list sync rebuilds it
    watcher.on('error', () => {
      watcher.close()
      localWatchers.delete(dir)
    })
    entry = { watcher, files: new Set() }
    localWatchers.set(dir, entry)
  }
  entry.files.add(base)
}

function unwatchLocalPath(p: string): void {
  const dir = path.dirname(p)
  const base = path.basename(p).toLowerCase()
  const entry = localWatchers.get(dir)
  if (!entry) return
  entry.files.delete(base)
  if (!entry.files.size) {
    entry.watcher.close()
    localWatchers.delete(dir)
  }
}

/** Renderer-pushed "which local files are open now": diff against the watched list; attach new ones, remove missing ones */
export function setLocalWatchList(raw: unknown): { ok: boolean } {
  const list = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  const next = new Set<string>()
  for (const item of list) {
    /*
     * Only the "absolute path" condition applies; **LOCAL_TEXT_EXTS is not checked**: this list is only
     * used to mount watchers per directory (read / write have their own allowlist guard), and media files
     * should follow external changes too — when an image changes or audio/video is deleted, the tab should
     * refresh / close as well.
     */
    const p = item.trim()
    if (p && path.isAbsolute(p)) next.add(path.normalize(p))
  }
  const current = new Set<string>()
  for (const [dir, entry] of localWatchers) {
    for (const base of entry.files) current.add(path.join(dir, base))
  }
  for (const p of next) if (!current.has(p)) watchLocalPath(p)
  for (const p of current) if (!next.has(p)) unwatchLocalPath(p)
  return { ok: true }
}

/**
 * Reveal an external file in the system file manager.
 *
 * **LOCAL_TEXT_EXTS is not checked**: that allowlist governs "read in, write back"; here we only open
 * the folder and place the cursor on a file — it neither reads nor writes content. The real need is
 * export: the user just picked a path in the system dialog themselves (maybe .pdf, .png), then clicks
 * "open containing folder"; refusing here because the suffix is not in the allowlist only makes them
 * think the export failed.
 */
export async function revealLocal(raw: unknown): Promise<{ ok: boolean; error?: string }> {
  const p = typeof raw === 'string' ? raw.trim() : ''
  if (!p || !path.isAbsolute(p)) return { ok: false, error: t('Invalid path') }
  shell.showItemInFolder(p)
  return { ok: true }
}

/** Pick local files from a system dialog (the second entry besides drag): no extension filter; text / media both allowed */
export async function pickLocal(): Promise<{ ok: boolean; canceled?: boolean; paths?: string[] }> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? undefined
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
    title: t('Open local file'),
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: t('All files'), extensions: ['*'] }],
  })
  if (canceled || !filePaths?.length) return { ok: false, canceled: true }
  return { ok: true, paths: filePaths }
}


/** Check or create the .vimrc config file under the user home directory */
export async function ensureVimConfig(): Promise<{ ok: boolean; path: string; created: boolean; error?: string }> {
  try {
    const home = os.homedir()
    const vimrcPath = path.join(home, '.vimrc')
    let created = false
    try {
      await fsp.access(vimrcPath)
    } catch {
      const template = `" ============================================================================
" Vim configuration template (.vimrc)
" ============================================================================

" Basic settings
set number              " Show line numbers
set relativenumber      " Relative line numbers (optional)
set tabstop=2           " Tab width in spaces
set shiftwidth=2        " Indent width in spaces
set expandtab           " Expand Tab to spaces automatically
set smartindent         " Smart indent
set ignorecase          " Ignore case when searching
set smartcase           " Case-sensitive when the search has uppercase
set incsearch           " Highlight matches incrementally

" Example key mappings
" Map jk to exit Insert mode
" inoremap jk <Esc>
`
      await fsp.writeFile(vimrcPath, template, 'utf-8')
      created = true
    }
    return { ok: true, path: vimrcPath, created }
  } catch (err) {
    return { ok: false, path: '', created: false, error: (err as Error).message }
  }
}
