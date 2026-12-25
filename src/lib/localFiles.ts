/**
 * Read/write entry for external files (the text, DOCX, EPUB, and media files dragged into normalized
 * browsing).
 *
 * Why not lib/storage: that API's paths are all relative to the data root, validated segment by
 * segment by the main process, with out-of-bounds blocked — but dropped files already live in the
 * user's own directories and cannot be fitted in. The main process therefore opens a separate set of
 * local:* channels (see electron/storage LOCAL_TEXT_EXTS / LOCAL_MEDIA_EXTS), which accept only
 * absolute paths and admit text, preview media, and dedicated DOCX/EPUB by extension.
 *
 * This file does only three things: forwarding, collapsing environment errors such as 'bridge not
 * obtained' into one failure shape, and converting a File from a drag event to a path. Callers
 * always get { ok, error }, never an exception.
 */
import { t } from '../i18n'
import { native } from './native'

/** Read result: on failure, error is a message ready to show the user directly */
export interface LocalReadResult {
  ok: boolean
  content: string
  error?: string
}

type LocalFileWrittenListener = (path: string) => void
const localFileWrittenListeners = new Set<LocalFileWrittenListener>()

/**
 * Subscribe to 'external text file written successfully'. prompts/*.xml in the data directory
 * (legacy .md tolerated) are also edited as local files and need to know the save happened to reread
 * the content (see agent/promptFileStore).
 */
export function onLocalFileWritten(listener: LocalFileWrittenListener): () => void {
  localFileWrittenListeners.add(listener)
  return () => localFileWrittenListeners.delete(listener)
}

/** Read all text of one external file */
export async function readLocalFile(path: string): Promise<LocalReadResult> {
  try {
    const r = await native().local.read(path)
    return r.ok ? { ok: true, content: r.content } : { ok: false, content: '', error: r.error }
  } catch {
    return { ok: false, content: '', error: t('Cannot read this file: the app is not running inside Electron') }
  }
}

/** Result of reading a local media file (used by the media preview tab, see LocalDoc's media view) */
export interface LocalMediaRead {
  ok: boolean
  mime?: string
  dataUrl?: string
  error?: string
}

/** Read one external media file (image / audio / video): returns mime and dataUrl; the main process caps 200MB */
export async function readLocalMediaFile(path: string): Promise<LocalMediaRead> {
  try {
    const r = await native().local.readMedia(path)
    return r.ok ? { ok: true, mime: r.mime, dataUrl: r.dataUrl } : { ok: false, error: r.error }
  } catch {
    return { ok: false, error: t('Cannot read this file: the app is not running inside Electron') }
  }
}

/**
 * Read raw bytes of an external file (used when copying the file into a target files directory).
 * Goes through local:readBytes: **no extension restriction** — any file that can open a tab
 * (md / tex / docx / pdf…) should be able to produce a node; the media-preview local:readMedia
 * admits only the renderable kinds.
 */
export async function readLocalFileBytes(
  path: string,
): Promise<{ ok: true; bytes: Uint8Array; mime?: string } | { ok: false; error?: string }> {
  const media = await native().local.readBytes(path)
  if (!media.ok) return { ok: false, error: media.error }
  if (!media.dataUrl) return { ok: false, error: t('Could not read this file') }
  const comma = media.dataUrl.indexOf(',')
  if (comma === -1) return { ok: false, error: t('Could not read this file') }
  try {
    const bin = atob(media.dataUrl.slice(comma + 1))
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return { ok: true, bytes, mime: media.mime }
  } catch {
    return { ok: false, error: t('Could not read this file') }
  }
}

/**
 * Read an image next to an external local doc (absolute path): image returns a data URL; unreadable /
 * not an image returns null.
 *
 * Goes through the local:readAttach channel: it already accepts any absolute path (read-back of
 * attachment picks), image extensions yield dataUrl directly, with a 32MB size cap. The storage set
 * cannot do this — its paths must stay inside the data directory, and images of external docs
 * (outside it) are rejected as 'invalid path'. Used only by lib/docImages' LocalDoc parser (boundary
 * clamped within the doc's own directory).
 */
export async function readLocalImage(path: string): Promise<string | null> {
  try {
    const r = await native().local.readAttach(path)
    if (!r.ok) return null
    return r.kind === 'image' && r.dataUrl ? r.dataUrl : null
  } catch {
    return null
  }
}

/** Write back to an external file; null on success, an error message on failure */
export async function writeLocalFile(path: string, content: string): Promise<string | null> {
  try {
    const r = await native().local.write(path, content)
    if (!r.ok) return r.error ?? t('Save failed')
    for (const listener of localFileWrittenListeners) listener(path)
    return null
  } catch {
    return t('Save failed: the app is not running inside Electron')
  }
}

/**
 * Write back an external binary file (built-in DOCX editor save).
 * Must go through writeBytes: DOCX is a ZIP; writing it as text corrupts the archive.
 */
export async function writeLocalFileBytes(path: string, bytes: Uint8Array): Promise<string | null> {
  try {
    const r = await native().local.writeBytes(path, bytes)
    if (!r.ok) return r.error ?? t('Save failed')
    for (const listener of localFileWrittenListeners) listener(path)
    return null
  } catch {
    return t('Save failed: the app is not running inside Electron')
  }
}

/** Locate this file in the system file explorer */
export async function revealLocalFile(path: string): Promise<boolean> {
  try {
    const r = await native().local.reveal(path)
    return r.ok
  } catch {
    return false
  }
}

/** Pick several local files from the system dialog; cancel returns an empty array */
export async function pickLocalFiles(): Promise<string[]> {
  try {
    const r = await native().local.pick()
    return r.ok ? (r.paths ?? []) : []
  } catch {
    return []
  }
}

/**
 * File in a drag event → absolute path on disk; returns an empty string when not a disk file
 * (image in a web page, virtual file).
 *
 * Goes through preload's webUtils: since Electron 32 File.path is gone (see lib/native note).
 */
export function droppedFilePath(file: File): string {
  try {
    return native().pathForFile(file)
  } catch {
    return ''
  }
}

/**
 * Resolve a relative path against baseFile's directory (`[x](./docs/a.md)` in an external md).
 *
 * Why hand-written rather than the path module: the renderer has no Node path (browser environment),
 * and this logic is only a dozen lines — split on both `/` and `\` (Windows absolute paths may carry
 * either separator), consume `.` and `..` segment by segment, and reassemble with base's separator.
 * `..` beyond the root stays at the root (clamp up or down).
 */
export function resolveLocalPath(baseFile: string, rel: string): string {
  const sep = baseFile.includes('\\') ? '\\' : '/'
  // The drive letter (C:) counts as a root segment and does not eat `..`: C:\a\.. rolls back to C:\, and further rollback must not remove the drive letter
  const isWinDrive = (seg: string) => /^[a-zA-Z]:$/.test(seg)
  const dir = baseFile.slice(0, Math.max(baseFile.lastIndexOf('/'), baseFile.lastIndexOf('\\')))
  const out: string[] = []
  const push = (seg: string) => {
    if (seg === '' || seg === '.') return
    if (seg === '..') {
      // Roll up one level; stop at the root (drive letter, first segment, empty stack)
      if (out.length > 1 || (out.length === 1 && !isWinDrive(out[0]))) out.pop()
      return
    }
    out.push(seg)
  }
  for (const seg of dir.split(/[\\/]/)) push(seg)
  if (isWinDrive(out[0] ?? '') && out.length === 1) return out[0] + sep
  for (const seg of rel.split(/[\\/]/)) push(seg)
  return out.join(sep)
}
