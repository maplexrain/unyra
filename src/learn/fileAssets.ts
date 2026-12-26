/**
 * Images / text attachments stored in the goal's single `files/` area.
 *
 * `static/` used to be a second asset root with its own UUID names and manifest. New writes go
 * to `files/` only: the bytes and the file manifest stay together, `@files/…` is the same alias
 * the rest of the app already uses, and one file area is visible in the file explorer. The old
 * `learn/static` module remains only as a read path for documents written before this change.
 */
import type { MessageFile, MessageImage } from '../agent/types'
import type { LearnStore } from './types'
import { MIME_EXT, rememberImage } from './images'
import { goalFilesDir } from './v4/paths'
import { uploadGoalFileWithHash } from './v4/fileOps'

export interface SavedGoalImage {
  ok: true
  image: MessageImage
  /** `@files/<fileName>`, ready for a document / chat attachment */
  url: string
  reused: boolean
}

export interface GoalImageInput {
  bytes: Uint8Array
  mime: string
  name: string
  /** The normalized data URL already in hand, so the image cache need not re-encode it */
  dataUrl: string
  width?: number
  height?: number
}

/** Strip a path / unsafe characters and keep one extension. */
function safeFileName(raw: string, ext: string): string {
  const base = (raw || 'image').replace(/[\\/]/g, '/').split('/').pop() ?? 'image'
  const cleaned = base.replace(/[<>:"|?*\x00-\x1f]/g, '_').trim() || 'image'
  return /\.[a-z0-9]+$/i.test(cleaned) ? cleaned : `${cleaned}.${ext}`
}

/**
 * Normalized image bytes -> one `files/` file + a MessageImage carrying the disk-relative `rel`.
 * Dedup is by SHA-256 inside the files manifest, so the same picture searched twice reuses one
 * file instead of growing the folder.
 */
export async function saveGoalImage(
  store: LearnStore,
  goalId: string,
  input: GoalImageInput,
): Promise<SavedGoalImage | { ok: false; error: string }> {
  const ext = MIME_EXT[input.mime] ?? 'png'
  const saved = await uploadGoalFileWithHash(store, goalId, {
    name: safeFileName(input.name, ext),
    data: input.bytes,
    mimeType: input.mime,
  })
  if ('error' in saved) return { ok: false, error: saved.error }

  const rel = `${goalFilesDir(goalId)}/${saved.fileName}`
  const comma = input.dataUrl.indexOf(',')
  if (comma >= 0) {
    rememberImage(rel, {
      mime: input.mime,
      data: input.dataUrl.slice(comma + 1),
      url: input.dataUrl,
    })
  }
  return {
    ok: true,
    reused: saved.isDuplicate,
    url: saved.url,
    image: {
      id: saved.fileName.replace(/\.[^.]+$/, ''),
      rel,
      name: input.name,
      mime: input.mime,
      bytes: input.bytes.byteLength,
      ...(input.width ? { width: input.width } : {}),
      ...(input.height ? { height: input.height } : {}),
    },
  }
}

/** Text attachment -> one `files/` file. The body is read back by `rel` at send time. */
export async function saveGoalTextFile(
  store: LearnStore,
  goalId: string,
  name: string,
  text: string,
): Promise<{ ok: true; file: MessageFile; url: string } | { ok: false; error: string }> {
  const bytes = new TextEncoder().encode(text)
  const fileName = /\.[a-z0-9]+$/i.test(name) ? name : `${name || 'attachment'}.txt`
  const saved = await uploadGoalFileWithHash(store, goalId, {
    name: fileName,
    data: bytes,
    mimeType: 'text/plain',
  })
  if ('error' in saved) return { ok: false, error: saved.error }
  return {
    ok: true,
    url: saved.url,
    file: {
      name,
      bytes: bytes.byteLength,
      uuid: saved.fileName,
      rel: `${goalFilesDir(goalId)}/${saved.fileName}`,
      chars: text.length,
    },
  }
}