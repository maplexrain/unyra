/** This file owns: persistence and cleanup — attachments saved as resources (images / text), body writes, file deletion, locating in the explorer. */

import type { MessageFile, MessageImage } from '../../agent/types'
import type { LearnStore } from '../types'
import { removeUserPath, revealUserPath, writeUserImage, writeUserText } from '../../lib/storage'
import {
  blobToDataUrl,
  formatBytes,
  loadedImage,
  MIME_EXT,
  MAX_SOURCE_BYTES,
  normalizeImage,
  rememberImage,
} from '../images'
import { baseNameOf, extOf } from './ext'
import { findByHash, hashBytes } from './hash'
import { goalStaticDir, resourceRel } from './location'
import { makeResource } from './ops'
import type { StaticResource } from './types'
import { t } from '../../i18n'

export { formatBytes }

/* ---------- Write file ---------- */

export type SaveResourceResult =
  | {
      ok: true
      resource: StaticResource
      image: MessageImage
      /** Content matches an existing copy in the library; that resource is reused directly (no second file written) */
      reused?: boolean
    }
  | { ok: false; error: string }

/** Cap matches the binary channel on the electron side; reject on the spot when exceeded, do not wait for an IPC error */
export const MAX_RESOURCE_BYTES = 32 * 1024 * 1024

/**
 * **Save** an image as a resource: write to {goal}/static/{uuid}.{ext}, and return the
 * reference (image) used in the message.
 *
 * **The call timing is the moment "this message is actually going out"** (see
 * transferPendingImages in learn/useAgent), not when pasted into the input box — the
 * resource library should only receive things that entered context: images pasted then
 * deleted, or ones that cannot send without a Key, must not leave unreferenced orphan
 * files in the goal.
 *
 * Normalization follows the chat-image pipeline (scale and re-encode when the long
 * edge exceeds 1568 or size is large, see images.ts): the saved original is both the
 * resource and the image sent to the model this turn, so the two resolution
 * requirements agree.
 */
export async function saveStaticImage(
  store: LearnStore,
  goalId: string,
  file: File,
  index: number,
): Promise<SaveResourceResult> {
  if (!file.type.startsWith('image/')) return { ok: false, error: t('Only image files can be added') }
  if (file.size > MAX_SOURCE_BYTES) return { ok: false, error: t('The image is over 12MB; compress it first') }
  const dir = goalStaticDir(store, goalId)
  if (!dir) return { ok: false, error: t('The folder for this goal could not be found') }
  const normalized = await normalizeImage(file)
  if ('error' in normalized) return { ok: false, error: normalized.error }
  const ext = MIME_EXT[normalized.mime] ?? 'png'
  let url: string
  try {
    url = await blobToDataUrl(normalized.blob)
  } catch {
    return { ok: false, error: t('Failed to read the image') }
  }
  // Content fingerprint: the same image pasted again should not be stored a second copy in the library
  const bytes = new Uint8Array(await normalized.blob.arrayBuffer())
  const hash = await hashBytes(bytes)
  const existing = findByHash(store, goalId, hash)
  if (existing) {
    const rel = resourceRel(store, goalId, existing)
    // Already in cache: also recognize this path along the way (same bytes, two rels pointing at the same file should not be read from disk twice)
    if (rel && !loadedImage(rel)) {
      const comma = url.indexOf(',')
      rememberImage(rel, { mime: normalized.mime, data: url.slice(comma + 1), url })
    }
    return {
      ok: true,
      resource: existing,
      reused: true,
      image: {
        id: existing.uuid,
        rel: rel ?? '',
        name: existing.name,
        mime: normalized.mime,
        bytes: existing.bytes,
        width: normalized.width,
        height: normalized.height,
      },
    }
  }
  const uuid = crypto.randomUUID()
  const rel = dir + '/' + uuid + '.' + ext
  if (!(await writeUserImage(rel, url))) return { ok: false, error: t('Failed to save the image') }

  const name = baseNameOf(file.name) || 'Pasted image ' + (index + 1)
  const resource = makeResource({
    uuid,
    name,
    ext,
    bytes: normalized.blob.size,
    hash,
    type: 'binary',
  })
  const image: MessageImage = {
    id: uuid,
    rel,
    name,
    mime: normalized.mime,
    bytes: normalized.blob.size,
    width: normalized.width,
    height: normalized.height,
  }
  // The just-saved image is already in hand: put it in the cache; thumbnail and this turn's request need no disk read again
  const comma = url.indexOf(',')
  rememberImage(rel, { mime: normalized.mime, data: url.slice(comma + 1), url })
  return { ok: true, resource, image }
}

/**
 * Save a **text** attachment as a resource (files the user sends the mentor go through
 * here, see learn/attachments).
 *
 * A pair with saveStaticImage: that one stores bytes (images), this stores body text
 * (source, csv, logs…). Dedup by content fingerprint the same way — the same file sent
 * twice keeps one copy in the library, two messages point at the same uuid. Stored in
 * the resource library instead of stuffed into chat.json has two benefits: the session
 * file is not bloated by attachments (every change rewrites the whole file), and the
 * mentor can read the attachment again later via res.read.
 */
export async function saveStaticText(
  store: LearnStore,
  goalId: string,
  name: string,
  text: string,
): Promise<{ ok: true; resource: StaticResource; rel: string; file: MessageFile; reused?: boolean } | { ok: false; error: string }> {
  const dir = goalStaticDir(store, goalId)
  if (!dir) return { ok: false, error: t('The folder for this goal could not be found') }
  const ext = extOf(name) || 'txt'
  const bytes = new TextEncoder().encode(text)
  const hash = await hashBytes(bytes)
  const existing = findByHash(store, goalId, hash)
  if (existing) {
    const rel = resourceRel(store, goalId, existing)
    if (rel) return { ok: true, resource: existing, rel, reused: true, file: messageFileOf(existing, rel, name, text) }
  }
  const uuid = crypto.randomUUID()
  const rel = dir + '/' + uuid + '.' + ext
  if (!(await writeUserText(rel, text))) return { ok: false, error: t('Failed to save the attachment') }
  const resource = makeResource({ uuid, name: baseNameOf(name) || 'Attachment', ext, bytes: bytes.length, hash, type: 'text' })
  return { ok: true, resource, rel, file: messageFileOf(resource, rel, name, text) }
}

/** The attachment's reference in the message: name, size, word count, and path for reading / writing */
export function messageFileOf(resource: StaticResource, rel: string, name: string, text: string): MessageFile {
  return { name, bytes: resource.bytes, uuid: resource.uuid, rel, chars: text.length }
}

/** Write a new text resource (the Agent goes through here when using res.new) */
export async function writeResourceText(
  store: LearnStore,
  goalId: string,
  res: StaticResource,
  content: string,
): Promise<boolean> {
  const rel = resourceRel(store, goalId, res)
  return rel ? writeUserText(rel, content) : false
}

/** Delete the resource file itself (removing the list entry is the store layer's job) */
export async function removeResourceFile(
  store: LearnStore,
  goalId: string,
  res: StaticResource,
): Promise<boolean> {
  const rel = resourceRel(store, goalId, res)
  return rel ? removeUserPath(rel) : false
}

/** Locate this resource in the system file manager (the path prefix is filled at this layer; the caller gives only the uuid) */
export async function revealResource(
  store: LearnStore,
  goalId: string,
  res: StaticResource,
): Promise<boolean> {
  const rel = resourceRel(store, goalId, res)
  return rel ? revealUserPath(rel) : false
}
