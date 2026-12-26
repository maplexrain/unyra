/**
 * This file transfers 'attachments not yet persisted' into the goal files area at the moment the
 * message is actually sent: images (transferPendingImages), text / binary files
 * (transferPendingFiles), and reading back text attachments used in the session (loadAttachTexts,
 * the pair of learn/images' loadImagesFor).
 *
 * Files, not the retired static library: every attachment becomes an `@files/…` entry in the
 * goal's single file manifest, so the message `rel` and the file explorer point at one file.
 * Split out of learn/useAgent (see docs/refactor-plan.md 3.8).
 */

import {
  type ConversationMessage,
  type MessageFile,
  type MessageImage,
  type PendingFile,
  type PendingImage,
} from '../../agent/types'
import type { LearnStore } from '../types'
import { saveGoalImage, saveGoalTextFile } from '../fileAssets'
import { readUserText, writeUserImage, writeUserText } from '../../lib/storage'
import { blobToDataUrl, MIME_EXT, normalizeImage, rememberImage } from '../images'
import { t } from '../../i18n'

/**
 * Transfer attachments **not yet persisted** in the input box into the goal files area.
 *
 * The timing is right here: the moment the message is confirmed to send and really enters the
 * context.
 * - Write image / text bytes into `{goal}/files/…` through saveGoalImage / saveGoalTextFile
 * - The same file manifest powers the file explorer and `@files/…` references (no second
 *   `static` root or UUID sidecar)
 *
 * Previously it was 'persist as soon as pasted into the input box'; the cost was images pasted
 * then deleted, ones that could not be sent without a configured key, and ones with the node
 * switched away mid-way — all leaving **orphan files nobody references** in the library, while
 * the library should only hold things that actually entered the context.
 *
 * One image failing does not affect the others: transfer as many as possible, and the failure
 * reason is reported back to the UI verbatim. If all fail, the store is untouched (no empty
 * manifest left).
 */
export async function transferPendingImages(
  getLatest: () => LearnStore,
  set: (store: LearnStore) => void,
  goalId: string,
  pending: PendingImage[],
): Promise<{ images: MessageImage[]; error?: string }> {
  void set
  const images: MessageImage[] = []
  let error: string | undefined
  for (const [i, p] of pending.entries()) {
    const norm = await normalizeImage(p.file)
    if ('error' in norm) {
      error = norm.error
      continue
    }
    let dataUrl: string
    try {
      dataUrl = await blobToDataUrl(norm.blob)
    } catch {
      error = t('Failed to read the image')
      continue
    }
    const bytes = new Uint8Array(await norm.blob.arrayBuffer())
    const saved = await saveGoalImage(getLatest(), goalId, {
      bytes,
      mime: norm.mime,
      name: p.name || 'Pasted image ' + (i + 1),
      dataUrl,
      ...(norm.width ? { width: norm.width } : {}),
      ...(norm.height ? { height: norm.height } : {}),
    })
    if (saved.ok) {
      images.push(saved.image)
    } else {
      error = saved.error
    }
  }
  return { images, error }
}

/**
 * Transfer **file** attachments not yet persisted in the input box into the asset library (same
 * timing, same principle as images).
 *
 * Text attachments go **into the library**, not into chat.json: the session file is rewritten in
 * full on every change; a few-hundred-KB attachment written in once costs tens of ms. Once stored
 * as an asset, the tutor can reference it through the library later and read the attachment again,
 * instead of only 'glancing at it this turn'.
 *
 * Binary attachments (the kind whose text cannot be read) do not enter the library: their bytes
 * are useless to the model, and copying one just wastes disk. Keeping a name and size so the model
 * knows 'they attached this kind of thing' is enough.
 */
export async function transferPendingFiles(
  getLatest: () => LearnStore,
  set: (store: LearnStore) => void,
  goalId: string,
  pending: PendingFile[],
): Promise<{ files: MessageFile[]; error?: string }> {
  void set
  const files: MessageFile[] = []
  let error: string | undefined
  for (const p of pending) {
    if (p.image) continue
    if (p.text === undefined || p.binary) {
      files.push({ name: p.name, bytes: p.bytes, binary: true, ...(p.path ? { path: p.path } : {}) })
      continue
    }
    const res = await saveGoalTextFile(getLatest(), goalId, p.name, p.text)
    if (!res.ok) {
      error = res.error
      continue
    }
    files.push({
      ...res.file,
      ...(p.truncated ? { truncated: true } : {}),
      ...(p.path ? { path: p.path } : {}),
    })
  }
  return { files, error }
}

/**
 * Read back text attachments used in the session (uuid -> body).
 *
 * The pair of loadImagesFor: that reads image bytes, this reads text bodies. Attachment content
 * lives in the library and must be read back into the context on every turn, so results are
 * deduped by rel and read concurrently — the same attachment may appear on several messages in
 * one turn (the user often follows up on the same file).
 */
export async function loadAttachTexts(messages: ConversationMessage[]): Promise<Map<string, string>> {
  const rels = new Map<string, string>()
  for (const m of messages) {
    for (const f of m.files ?? []) {
      if (f.uuid && f.rel && !rels.has(f.uuid)) rels.set(f.uuid, f.rel)
    }
  }
  const out = new Map<string, string>()
  await Promise.all(
    [...rels].map(async ([uuid, rel]) => {
      const text = await readUserText(rel)
      if (text !== null) out.set(uuid, text)
    }),
  )
  return out
}

/**
 * File attachment transfer for fixed chat (free session).
 *
 * Free chat has no specific study goal directory (goalId), so everything is stored under
 * `free/static/{uuid}.{ext}` in the user directory. After a text attachment is persisted, the
 * message carries uuid and rel so loadAttachTexts can read it into the model context and echo it;
 * binary attachments write no body, only recording name, size, and path.
 */
export async function transferFreePendingFiles(
  pending: PendingFile[],
): Promise<{ files: MessageFile[]; error?: string }> {
  const files: MessageFile[] = []
  let error: string | undefined
  for (const p of pending) {
    if (p.image) continue
    if (p.text === undefined || p.binary) {
      files.push({ name: p.name, bytes: p.bytes, binary: true, ...(p.path ? { path: p.path } : {}) })
      continue
    }
    const ext = p.name.match(/\.([^.]+)$/)?.[1]?.toLowerCase() || 'txt'
    const uuid = crypto.randomUUID()
    const rel = `free/files/${uuid}.${ext}`
    const ok = await writeUserText(rel, p.text)
    if (!ok) {
      error = t('Failed to save the attachment')
      continue
    }
    files.push({
      name: p.name,
      bytes: p.bytes,
      uuid,
      rel,
      chars: p.text.length,
      ...(p.truncated ? { truncated: true } : {}),
      ...(p.path ? { path: p.path } : {}),
    })
  }
  return { files, error }
}

/**
 * Image attachment transfer for fixed chat (free session).
 * Stored uniformly under `free/static/{uuid}.{ext}` and cached in memory for loadImagesFor to
 * restore.
 */
export async function transferFreePendingImages(
  pending: PendingImage[],
): Promise<{ images: MessageImage[]; error?: string }> {
  const images: MessageImage[] = []
  let error: string | undefined
  for (const [i, p] of pending.entries()) {
    const norm = await normalizeImage(p.file)
    if ('error' in norm) {
      error = norm.error
      continue
    }
    const ext = MIME_EXT[norm.mime] ?? 'png'
    let url: string
    try {
      url = await blobToDataUrl(norm.blob)
    } catch {
      error = t('Failed to read the image')
      continue
    }
    const uuid = crypto.randomUUID()
    const rel = `free/files/${uuid}.${ext}`
    const ok = await writeUserImage(rel, url)
    if (!ok) {
      error = t('Failed to save the image')
      continue
    }
    const comma = url.indexOf(',')
    rememberImage(rel, { mime: norm.mime, data: url.slice(comma + 1), url })
    images.push({
      id: uuid,
      rel,
      name: p.name || 'Pasted image ' + (i + 1),
      mime: norm.mime,
      bytes: norm.blob.size,
      width: norm.width,
      height: norm.height,
    })
  }
  return { images, error }
}
