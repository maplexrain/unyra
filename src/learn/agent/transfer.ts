/**
 * This file transfers 'attachments not yet persisted' into the asset library at the moment the
 * message is actually sent: images (transferPendingImages), text / binary files
 * (transferPendingFiles), and reading back text attachments used in the session (loadAttachTexts,
 * the pair of learn/images' loadImagesFor).
 *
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
import { addResource, extOf, saveStaticImage, saveStaticText } from '../static'
import { readUserText, writeUserImage, writeUserText } from '../../lib/storage'
import { blobToDataUrl, MIME_EXT, normalizeImage, rememberImage } from '../images'
import { t } from '../../i18n'

/**
 * Transfer attachments **not yet persisted** in the input box into the asset library.
 *
 * The timing is right here: the moment the message is confirmed to send and really enters the
 * context.
 * - Write the file (`{goal}/static/{uuid}.{ext}`; scaling and content fingerprint both live in
 *   saveStaticImage)
 * - Register in the manifest (addResource -> store, persisted alongside the document)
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
  const images: MessageImage[] = []
  let error: string | undefined
  for (const [i, p] of pending.entries()) {
    const res = await saveStaticImage(getLatest(), goalId, p.file, i)
    if (res.ok) {
      images.push(res.image)
      // Two images with identical content in the same batch (same fingerprint) get one shared resource; addResource overwrites by uuid.
      // Re-read latest after the await: accumulating an old snapshot would roll back concurrent agent/work nodes.
      set(addResource(getLatest(), goalId, res.resource))
    } else {
      error = res.error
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
  const files: MessageFile[] = []
  let error: string | undefined
  for (const p of pending) {
    if (p.image) continue
    if (p.text === undefined || p.binary) {
      files.push({ name: p.name, bytes: p.bytes, binary: true, ...(p.path ? { path: p.path } : {}) })
      continue
    }
    const res = await saveStaticText(getLatest(), goalId, p.name, p.text)
    if (!res.ok) {
      error = res.error
      continue
    }
    // Sending the same content again yields the same resource (fingerprint dedup); addResource overwrites by uuid.
    // Apply to the latest store each iteration (do not write an old snapshot back).
    set(addResource(getLatest(), goalId, res.resource))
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
    const ext = extOf(p.name) || 'txt'
    const uuid = crypto.randomUUID()
    const rel = `free/static/${uuid}.${ext}`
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
    const rel = `free/static/${uuid}.${ext}`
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
