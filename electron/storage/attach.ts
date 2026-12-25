/**
 * Channel for "attachments to send to the super tutor": no extension allowlist; only size limits,
 * text-vs-binary detection, and handing the content back verbatim (see the note below).
 */
import { BrowserWindow, dialog } from 'electron'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { t } from '../i18n'

/* ---------- Attachments (files to send to the super tutor) ---------- */

/**
 * Attachment channel: **any extension**, separate from the local:* channels above.
 *
 * The above channels are for "drag in to take a look and tweak a line or two" — they only accept
 * text the model itself can open (md / txt / html). This one is "send this file to the tutor":
 * source, csv, json, logs, images should all be sendable, so there is no extension allowlist. What is
 * opened up is **read** access, and only to the file the user hand-picked in the system dialog; so
 * this file only does three things: size limit, text/binary detection, and returning the content
 * verbatim. "Read any path" is not exposed to the model running in the sandbox — the renderer only
 * hands the result to it.
 */
const ATTACH_MAX_BYTES = 32 * 1024 * 1024
/**
 * Maximum bytes read for a text attachment.
 *
 * 2 MB already far exceeds any model's context (~a million characters); reading further only makes
 * IPC carry bytes for nothing. Beyond this it is truncated, and the result carries a truncated note —
 * the UI states honestly that only the opening part was attached.
 */
const ATTACH_TEXT_MAX_BYTES = 2 * 1024 * 1024
const ATTACH_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.heic'])
const ATTACH_IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.heic': 'image/heic',
}

/** Looks binary: a NUL in the first 4 KB means binary (text files almost never contain NUL) */
function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 4096)
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true
  return false
}

export interface AttachRead {
  ok: boolean
  name?: string
  bytes?: number
  kind?: 'image' | 'text' | 'binary'
  text?: string
  dataUrl?: string
  truncated?: boolean
  error?: string
}

export async function readAttach(raw: unknown): Promise<AttachRead> {
  const p = typeof raw === 'string' ? raw.trim() : ''
  if (!p || !path.isAbsolute(p)) return { ok: false, error: t('Invalid path') }
  try {
    const stat = await fsp.stat(p)
    if (!stat.isFile()) return { ok: false, error: t('Not a file') }
    if (stat.size > ATTACH_MAX_BYTES) return { ok: false, error: t('The file is over 32MB; make it smaller before sending') }
    const name = path.basename(p)
    const ext = path.extname(p).toLowerCase()
    const buf = await fsp.readFile(p)
    const bytes = buf.length

    let isImage = ATTACH_IMAGE_EXTS.has(ext)
    let mime = ATTACH_IMAGE_MIME[ext] ?? 'image/png'
    if (!isImage && bytes >= 4) {
      if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        isImage = true
        mime = 'image/jpeg'
      } else if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        isImage = true
        mime = 'image/png'
      } else if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
        isImage = true
        mime = 'image/gif'
      } else if (bytes >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
        isImage = true
        mime = 'image/webp'
      } else if (buf[0] === 0x42 && buf[1] === 0x4d) {
        isImage = true
        mime = 'image/bmp'
      }
    }
    if (isImage) {
      return { ok: true, name, bytes, kind: 'image', dataUrl: `data:${mime};base64,${buf.toString('base64')}` }
    }
    if (looksBinary(buf)) return { ok: true, name, bytes, kind: 'binary' }
    const truncated = buf.length > ATTACH_TEXT_MAX_BYTES
    return {
      ok: true,
      name,
      bytes,
      kind: 'text',
      text: buf.subarray(0, ATTACH_TEXT_MAX_BYTES).toString('utf-8'),
      truncated,
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return { ok: false, error: code === 'ENOENT' ? t('The file is gone (it may have been moved or deleted)') : t('Failed to read') }
  }
}

/** Pick attachments to send: **no extension filter** (see above); multi-select allowed */
export async function pickAttach(): Promise<{ ok: boolean; canceled?: boolean; paths?: string[] }> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? undefined
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
    title: t('Choose files to send to Super Tutor'),
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: t('All files'), extensions: ['*'] }],
  })
  if (canceled || !filePaths?.length) return { ok: false, canceled: true }
  return { ok: true, paths: filePaths }
}
