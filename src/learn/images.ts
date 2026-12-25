/**
 * Image byte fetching and cleanup. **Writing is not here** — attachment transfer goes through
 * learn/static's saveStaticImage, which writes the image into the `{goal}/static/{uuid}.{ext}`
 * asset library (see the file header note in learn/static).
 *
 * Three things live in this module:
 * 1. **Fetch**: before sending the request, read back images referenced in history and assemble
 *    neutral content fragments (see ai/content). The read-back base64 enters the cache — the same
 *    image is replayed every turn; without caching it would hit disk once per turn;
 * 2. **Shared**: this cache is the app's **only** copy of image bytes, keyed by rel. Chat
 *    bubbles, `moji:static` references in documents, and the Agent viewing images (api.see) all
 *    go through it (see loadImageByRel in learn/static);
 * 3. **Cleanup**: after deleting a message / conversation, delete images in `{goal}/images/`
 *    that nobody references anymore (pruneImages). That is the **legacy directory**: new
 *    attachments all transfer into the static/ asset library as goal assets, not following
 *    message add/remove. This cleanup is kept only for pre-migration old data.
 *
 * The cache is keyed by `rel`. Images are never rewritten once persisted (unique id, no
 * overwrite), so the cache cannot read stale content — this is also the premise for 'resending
 * with a different model, the prefix stays byte-identical'.
 */

import type { ConversationMessage, MessageImage, PendingImage } from '../agent/types'
import type { LearnStore } from './types'
import { IMAGES_DIR } from './v4/paths'
import { goalDir } from './v4/paths'
import { listUserDir, readUserImage, removeUserPath } from '../lib/storage'
import { t } from '../i18n'

/**
 * Max images per message: same number as the message bubble's 3×3 grid (9). More than that, the
 * model cannot take them in, and tokens suffer more; the UI also fills exactly 3×3.
 */
export const MAX_IMAGES = 9

/** Single original-image cap. Over it, reject rather than hard-compress — compressing a tens-of-megapixel image also takes seconds */
export const MAX_SOURCE_BYTES = 12 * 1024 * 1024

/**
 * Long-edge cap. 1568 is Anthropic's recommended cap, and the OpenAI route is in the same
 * range: a larger image adds no information, only charges more by resolution.
 */
const MAX_EDGE = 1568

/** Small images below this size are kept as-is: re-encoding once may actually make them larger */
const KEEP_ORIGINAL_BYTES = 900 * 1024

/** Extension table: used to fold mime back to an extension when transferring assets (see saveStaticImage in learn/static) */
export const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
}

/** Re-encoding uniformly uses webp: smaller than jpeg at the same quality, far smaller than png; all three protocol families accept it */
const REENCODE_MIME = 'image/webp'

/** Image directory for one goal: `goals/{goalId}/images` (V4 UUID path, unrelated to title) */
export function goalImagesDir(store: LearnStore, goalId: string): string | null {
  return store.goals.some((g) => g.id === goalId) ? `${goalDir(goalId)}/${IMAGES_DIR}` : null
}

export interface Loaded {
  mime: string
  /** base64 without the data: prefix */
  data: string
  /** Full data URL, used directly as src in the UI */
  url: string
}

/**
 * Read-back image cache. Cap 16 images: one image is a few hundred KB; keeping too many wastes
 * tens of MB of memory; past the cap, evict the oldest by insertion order (the oldest images in
 * history have usually rolled out of context anyway).
 */
const CACHE_MAX = 16
const cache = new Map<string, Loaded>()
const inflight = new Map<string, Promise<Loaded | null>>()
const listeners = new Set<() => void>()

/** Subscribe to 'an image was read back'; the UI redraws thumbnails from this; returns an unsubscribe function */
export function subscribeImages(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** data URL already in the cache; null if absent (UI shows a placeholder, waits for subscribeImages notice) */
export function cachedImageUrl(image: MessageImage): string | null {
  return cache.get(image.rel)?.url ?? null
}

export function rememberImage(rel: string, loaded: Loaded): void {
  cache.delete(rel)
  cache.set(rel, loaded)
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
  for (const cb of listeners) cb()
}

/** The image already in the cache (synchronous read, for rendering); null if absent */
export function loadedImage(rel: string): Loaded | null {
  return cache.get(rel) ?? null
}

/** Read one image (with cache and concurrency dedup). Returns null if the file is gone — the message still sends, just without this image */
export function loadImageData(image: MessageImage): Promise<Loaded | null> {
  const hit = cache.get(image.rel)
  if (hit) return Promise.resolve(hit)
  const pending = inflight.get(image.rel)
  if (pending) return pending
  const task = (async (): Promise<Loaded | null> => {
    // image.rel is the 'relative to current user' path (docs/…); the prefix is added by the storage layer
    const url = await readUserImage(image.rel)
    if (!url) return null
    const comma = url.indexOf(',')
    const header = url.slice(5, comma)
    const loaded: Loaded = {
      mime: header.replace(/;base64$/, '') || image.mime,
      data: url.slice(comma + 1),
      url,
    }
    rememberImage(image.rel, loaded)
    return loaded
  })()
  inflight.set(image.rel, task)
  void task.finally(() => inflight.delete(image.rel))
  return task
}

/**
 * Read every image referenced in a history segment into the cache, return an id -> fragment data
 * table. Called before sending to the model (see runTurn in learn/useAgent): only when the whole
 * history carries images can the model see the image chatted about a few turns back.
 */
export async function loadImagesFor(
  messages: ConversationMessage[],
): Promise<Map<string, { mime: string; data: string }>> {
  const all: MessageImage[] = []
  for (const m of messages) {
    // Temp-directory attachments (`path` alias present) are read on demand via tools; do not
    // pre-load their bytes into the model history table.
    for (const img of m.images ?? []) if (!img.path) all.push(img)
    /**
     * Images attached back by tools (the one the Agent views with res.read) must be read back too:
     * on history restore they are likewise image fragments in the 'user message after the tool
     * result'.
     */
    for (const p of m.parts) {
      if (p.type === 'tool' && p.images) all.push(...p.images)
    }
  }
  return loadImagesById(all)
}

/** Read bytes back by reference (with cache and concurrency dedup); entries unreadable do not appear in results */
export async function loadImagesById(
  images: MessageImage[],
): Promise<Map<string, { mime: string; data: string }>> {
  const wanted = new Map<string, MessageImage>()
  for (const img of images) wanted.set(img.id, img)
  const out = new Map<string, { mime: string; data: string }>()
  await Promise.all(
    [...wanted.values()].map(async (img) => {
      const loaded = await loadImageData(img)
      if (loaded) out.set(img.id, { mime: loaded.mime, data: loaded.data })
    }),
  )
  return out
}

/* ---------- Normalization (called by learn/static on transfer) ---------- */

/**
 * Normalize one image: scale and re-encode when the long edge exceeds MAX_EDGE or the size is
 * large; otherwise keep as-is.
 *
 * Keeping as-is is not laziness: text in a screenshot gets fuzzy after one re-encode, and
 * screenshots are usually already well compressed.
 */
export async function normalizeImage(
  file: Blob,
): Promise<{ blob: Blob; mime: string; width: number; height: number } | { error: string }> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return { error: t('This file is not a recognizable image') }
  }
  const width = bitmap.width
  const height = bitmap.height
  const mime = file.type || 'image/png'
  const longest = Math.max(width, height)
  if (longest <= MAX_EDGE && file.size <= KEEP_ORIGINAL_BYTES) {
    bitmap.close()
    return { blob: file, mime, width, height }
  }
  const scale = Math.min(1, MAX_EDGE / longest)
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close()
    return { error: t('Images cannot be scaled in this environment') }
  }
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, REENCODE_MIME, 0.92),
  )
  // Re-encoding makes it larger (a small image already well compressed): use the original
  if (!blob || blob.size >= file.size) return { blob: file, mime, width, height }
  return { blob, mime: REENCODE_MIME, width: w, height: h }
}

export const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error(t('Failed to read the image')))
    reader.readAsDataURL(blob)
  })

/* ---------- Cleanup ---------- */

/**
 * Delete images in this goal that nobody references anymore.
 *
 * Called after deleting a message / conversation: images are independent files; only one
 * reference follows the message, and without it the file does not disappear on its own. The
 * criterion is 'does any conversation in the whole store still reference this rel', not 'does this
 * message still have images' — if the same image was copied elsewhere, it must not be wrongly
 * deleted.
 */
export async function pruneImages(store: LearnStore, goalId: string): Promise<number> {
  const dir = goalImagesDir(store, goalId)
  if (!dir) return 0
  const alive = new Set<string>()
  for (const conv of store.conversations) {
    for (const m of conv.messages) for (const img of m.images ?? []) alive.add(img.rel)
  }
  const entries = await listUserDir(dir)
  let removed = 0
  for (const entry of entries) {
    if (entry.dir) continue
    const rel = `${dir}/${entry.name}`
    if (alive.has(rel)) continue
    if (await removeUserPath(rel)) removed++
  }
  // Remove the directory once empty: no empty shell should be left in the data directory
  if (removed && (await listUserDir(dir)).length === 0) await removeUserPath(dir)
  return removed
}

/** Size label for an image, used on both bubbles and attachment lists (KB / MB) */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/*
 * The paired actions for a pending-to-send image: create one (when pasted), release one (on
 * remove / clear / send / unmount).
 *
 * They live here rather than in the input component (originally agent/panel/imagePending.ts): the
 * **pending-to-send queue** needs them too — a message queued waiting to run holds the same
 * PendingImage; on withdraw the address is released, on send it counts as handed off. The queue
 * lives in learn/ (see agentQueue), and the component directory must not be imported back by it,
 * so this moved down one layer.
 */

/** One pasted image: memory only, transferred on send (see PendingImage in agent/types) */
export function makePendingImage(file: File, index: number): PendingImage {
  return {
    id: crypto.randomUUID(),
    name: file.name?.trim() || t('Pasted image {0}', index + 1),
    bytes: file.size,
    file,
    previewUrl: URL.createObjectURL(file),
  }
}

/** Release a pending image's preview address: remove, clear, send, and unmount all go through it, otherwise object URLs pile up forever */
export function releasePending(list: PendingImage[]): void {
  for (const p of list) URL.revokeObjectURL(p.previewUrl)
}


