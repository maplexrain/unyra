/**
 * Temp-directory attachment mechanism for user-sent files.
 *
 * Instead of embedding file text / image bytes in the agent request, every file the user attaches
 * is first written to the goal's fixed temp directory (`goals/<goalId>/files/temp/<name>`, exposed
 * to tools as `@files/temp/<name>`) and the message only carries path / MIME / size / dimensions.
 * The agent reads content on demand via `api.files.read(path)` or `api.see(path)`.
 */
import type { MessageFile, MessageImage, PendingFile, PendingImage } from '../../agent/types'
import { writeUserBinary } from '../../lib/storage'
import { base64ToBytes, bytesToBase64, bytesToDataUrl, dataUrlToBase64 } from '../../lib/base64'
import { native } from '../../lib/native'
import { goalFilesDir } from '../v4/paths'

export const TEMP_ALIAS_PREFIX = '@files/temp/'
export const TEMP_DIR = 'temp'

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
}

const MIME_BY_EXT: Record<string, string> = {
  ...IMAGE_MIME_BY_EXT,
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  html: 'text/html',
  xml: 'application/xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

export function mimeFromName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
}

export function sanitizeTempFileName(name: string): string {
  const raw = (name || 'file').replace(/\\/g, '/')
  const base = (raw.split('/').pop() || 'file').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || 'file'
  const safe = base === '.' || base === '..' ? 'file' : base
  if (safe.length <= 80) return safe
  const dot = safe.lastIndexOf('.')
  const ext = dot > 0 && safe.length - dot <= 12 ? safe.slice(dot) : ''
  return safe.slice(0, 80 - ext.length) + ext
}

function uniqueTempName(original: string): string {
  const safe = sanitizeTempFileName(original)
  const stamp = Date.now().toString(36)
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 6)
  return `${stamp}-${rand}-${safe}`
}

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer())
}

async function imageDimensions(bytes: Uint8Array, mime: string): Promise<{ width?: number; height?: number }> {
  if (!mime.startsWith('image/') || mime === 'image/svg+xml') return {}
  try {
    if (typeof createImageBitmap === 'function') {
      const copy = new Uint8Array(bytes)
      const bmp = await createImageBitmap(new Blob([copy], { type: mime }))
      const dims = { width: bmp.width, height: bmp.height }
      bmp.close?.()
      if (dims.width > 0 && dims.height > 0) return dims
    }
  } catch {
    // fall through to the HTMLImageElement path
  }
  try {
    if (typeof Image !== 'undefined' && typeof URL !== 'undefined' && typeof document !== 'undefined') {
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }))
      try {
        const dims = await new Promise<{ width: number; height: number }>((resolve, reject) => {
          const img = new Image()
          // Decode can hang in some headless / restricted environments; never block a file save on it.
          const timer = setTimeout(() => reject(new Error('image decode timeout')), 1500)
          img.onload = () => {
            clearTimeout(timer)
            resolve({ width: img.naturalWidth, height: img.naturalHeight })
          }
          img.onerror = () => {
            clearTimeout(timer)
            reject(new Error('image decode failed'))
          }
          img.src = url
        })
        if (dims.width > 0 && dims.height > 0) return dims
      } finally {
        URL.revokeObjectURL(url)
      }
    }
  } catch {
    // dimensions are optional metadata
  }
  return {}
}

export interface TempSaveOutcome {
  images: MessageImage[]
  files: MessageFile[]
  error?: string
}

interface TempWriteResult {
  rel: string
  alias: string
  storedName: string
  name: string
  mime: string
  bytes: number
  width?: number
  height?: number
}

async function writeTempBytes(
  goalId: string,
  name: string,
  mime: string,
  bytes: Uint8Array,
  dims?: { width?: number; height?: number },
): Promise<{ ok: true; value: TempWriteResult } | { ok: false; error: string }> {
  const cleanName = name.trim() || 'file'
  const cleanMime = mime.trim() || mimeFromName(cleanName)
  const storedName = uniqueTempName(cleanName)
  const rel = `${goalFilesDir(goalId)}/${TEMP_DIR}/${storedName}`
  const ok = await writeUserBinary(rel, bytesToDataUrl(bytes, cleanMime))
  if (!ok) return { ok: false, error: `Could not save attachment: ${cleanName}` }
  const measured = dims?.width && dims?.height ? dims : await imageDimensions(bytes, cleanMime)
  return {
    ok: true,
    value: {
      rel,
      alias: TEMP_ALIAS_PREFIX + storedName,
      storedName,
      name: cleanName,
      mime: cleanMime,
      bytes: bytes.length,
      ...(measured.width && measured.height ? { width: measured.width, height: measured.height } : {}),
    },
  }
}

function imageFromWrite(value: TempWriteResult): MessageImage {
  return {
    id: value.storedName,
    rel: value.rel,
    name: value.name,
    mime: value.mime,
    bytes: value.bytes,
    ...(value.width && value.height ? { width: value.width, height: value.height } : {}),
    path: value.alias,
  }
}

function fileFromWrite(value: TempWriteResult, binary: boolean): MessageFile {
  return {
    name: value.name,
    bytes: value.bytes,
    rel: value.rel,
    path: value.alias,
    mime: value.mime,
    ...(value.width && value.height ? { width: value.width, height: value.height } : {}),
    ...(binary ? { binary: true } : {}),
  }
}

/** Save a single raw upload (already base64 encoded) into the goal temp directory. */
export async function saveUploadToTemp(
  goalId: string,
  item: { name: string; mime: string; base64: string },
): Promise<{ image?: MessageImage; file?: MessageFile } | { error: string }> {
  let raw = item.base64.trim()
  if (raw.startsWith('data:')) raw = dataUrlToBase64(raw) ?? raw.slice(raw.indexOf(',') + 1)
  let bytes: Uint8Array
  try {
    bytes = base64ToBytes(raw)
  } catch {
    return { error: `Invalid attachment data: ${item.name}` }
  }
  if (!bytes.length) return { error: `Attachment is empty: ${item.name}` }
  if (bytes.length > 32 * 1024 * 1024) return { error: `Attachment exceeds 32MB: ${item.name}` }
  const mime = item.mime.trim() || mimeFromName(item.name)
  const saved = await writeTempBytes(goalId, item.name, mime, bytes)
  if (!saved.ok) return { error: saved.error }
  if (mime.startsWith('image/')) return { image: imageFromWrite(saved.value) }
  return { file: fileFromWrite(saved.value, true) }
}

async function bytesOfPendingFile(p: PendingFile): Promise<Uint8Array | null> {
  if (p.blob) return blobBytes(p.blob)
  if (p.path) {
    try {
      const res = await native().local.readBytes(p.path)
      if (res.ok) {
        const raw = dataUrlToBase64(res.dataUrl)
        if (raw) return base64ToBytes(raw)
      }
    } catch {
      // fall back to the staged text body below
    }
  }
  if (p.text !== undefined) return new TextEncoder().encode(p.text)
  return null
}

/** Save desktop composer pending images/files into the temp directory as metadata-only attachments. */
export async function savePendingToTemp(
  goalId: string,
  pendingImages: PendingImage[],
  pendingFiles: PendingFile[],
): Promise<TempSaveOutcome> {
  const images: MessageImage[] = []
  const files: MessageFile[] = []
  let error: string | undefined

  for (const p of pendingImages) {
    try {
      const bytes = await blobBytes(p.file)
      const mime = p.file.type || mimeFromName(p.name || p.file.name)
      const dims = await imageDimensions(bytes, mime)
      const saved = await writeTempBytes(goalId, p.name || p.file.name || 'image', mime, bytes, dims)
      if (saved.ok) images.push(imageFromWrite(saved.value))
      else error = saved.error
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
  }

  for (const p of pendingFiles) {
    try {
      if (p.image) {
        const bytes = await blobBytes(p.image)
        const mime = p.image.type || mimeFromName(p.name)
        const dims = await imageDimensions(bytes, mime)
        const saved = await writeTempBytes(goalId, p.name, mime, bytes, dims)
        if (saved.ok) images.push(imageFromWrite(saved.value))
        else error = saved.error
        continue
      }
      const bytes = await bytesOfPendingFile(p)
      if (!bytes) {
        error = `Could not read attachment: ${p.name}`
        continue
      }
      const mime = p.blob?.type || mimeFromName(p.name)
      if (mime.startsWith('image/')) {
        const dims = await imageDimensions(bytes, mime)
        const saved = await writeTempBytes(goalId, p.name, mime, bytes, dims)
        if (saved.ok) images.push(imageFromWrite(saved.value))
        else error = saved.error
        continue
      }
      const saved = await writeTempBytes(goalId, p.name, mime, bytes)
      if (saved.ok) files.push(fileFromWrite(saved.value, !mime.startsWith('text/')))
      else error = saved.error
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
  }

  return { images, files, ...(error ? { error } : {}) }
}

/** Base64 bytes of a temp file (used by tests / debugging helpers). */
export function base64OfBytes(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
}