/**
 * Mobile → desktop attachment uploads: decode base64 payloads from the authenticated link send
 * request, save every file into the goal's fixed temp directory (`@files/temp/...`) and return
 * metadata-only MessageImage / MessageFile entries (path alias + MIME + bytes + dimensions).
 * The agent reads the content on demand via api.files.read(path) / api.see(path).
 */
import type { MessageFile, MessageImage } from '../../agent/types'
import type { LinkChatUpload } from '../../../shared/link'
import { saveUploadToTemp } from '../agent/tempFiles'
import { liveLearnStore } from '../store/live'
import { t } from '../../i18n'

const MAX_UPLOADS = 6
const MAX_FILE_BYTES = 6 * 1024 * 1024
const MAX_TOTAL_BYTES = 10 * 1024 * 1024
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i

export interface MobileUploadsResult {
  ok: boolean
  images: MessageImage[]
  files: MessageFile[]
  error?: string
}

function fail(error: string): MobileUploadsResult {
  return { ok: false, images: [], files: [], error }
}

function cleanName(name: string, mime: string): string {
  const base = name.split(/[\\/]/).pop()?.trim() || 'file'
  const clipped = base.slice(0, 180)
  if (IMAGE_EXT_RE.test(clipped) || /\.[A-Za-z0-9]{1,8}$/.test(clipped)) return clipped
  const mimeExt: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/bmp': 'bmp',
    'image/avif': 'avif',
  }
  const ext = mimeExt[mime.toLowerCase()]
  return ext ? `${clipped}.${ext}` : clipped
}

function readItems(raw: unknown): LinkChatUpload[] | string {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) return t('Invalid attachment data — please choose again')
  if (raw.length > MAX_UPLOADS) return t('Attachments are too large or too many')
  const items: LinkChatUpload[] = []
  for (const value of raw) {
    if (!value || typeof value !== 'object') return t('Invalid attachment data — please choose again')
    const v = value as Record<string, unknown>
    const base64 = typeof v.base64 === 'string' ? v.base64 : ''
    if (!base64) return t('Invalid attachment data — please choose again')
    items.push({
      name: typeof v.name === 'string' ? v.name : 'file',
      mime: typeof v.mime === 'string' ? v.mime : '',
      size: typeof v.size === 'number' ? v.size : 0,
      base64,
    })
  }
  return items
}

function decodedLength(base64: string): number | null {
  const clean = base64.replace(/\s+/g, '')
  if (!clean || clean.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
  return Math.floor((clean.length * 3) / 4) - padding
}

export async function resolveMobileUploads(raw: unknown, goalId: string): Promise<MobileUploadsResult> {
  const items = readItems(raw)
  if (typeof items === 'string') return fail(items)
  if (!items.length) return { ok: true, images: [], files: [] }

  let total = 0
  for (const item of items) {
    const len = decodedLength(item.base64)
    if (len === null) return fail(t('Invalid attachment data — please choose again'))
    if (len > MAX_FILE_BYTES) return fail(t('Attachments are too large or too many'))
    total += len
    if (total > MAX_TOTAL_BYTES) return fail(t('Attachments are too large or too many'))
  }

  const store = liveLearnStore()
  if (!store) return fail(t('Desktop learning data is not loaded yet'))
  const targetGoalId = goalId || liveLearnStore()?.activeGoalId || ''
  if (!targetGoalId) return fail(t('Desktop could not find the goal for this group chat'))

  const images: MessageImage[] = []
  const files: MessageFile[] = []
  let lastError: string | undefined
  for (const item of items) {
    const mime = item.mime || 'application/octet-stream'
    const name = cleanName(item.name, mime)
    const saved = await saveUploadToTemp(targetGoalId, { name, mime, base64: item.base64 })
    if ('error' in saved) {
      lastError = saved.error
      continue
    }
    if ('image' in saved && saved.image) images.push(saved.image)
    else if ('file' in saved && saved.file) files.push(saved.file)
  }
  if (!images.length && !files.length) {
    return fail(t('Failed to process the attachment — please try again') + (lastError ? `：${lastError}` : ''))
  }
  return { ok: true, images, files }
}