/** This file owns: reading files — text-resource content, image bytes (shared cache with chat bubbles), and whether the asset directory holds free-floating files. */

import type { LearnStore } from '../types'
import { MANIFEST_FILE } from '../v4/paths'
import { listUserDir, readUserImage, readUserText } from '../../lib/storage'
import { loadedImage, rememberImage, subscribeImages, type Loaded } from '../images'
import { goalStaticDir, resourceRel } from './location'
import { resourcesOf } from './ops'
import type { StaticResource } from './types'

/* ---------- Read files ---------- */

/** Text-resource content; null when unreadable */
export async function readResourceText(
  store: LearnStore,
  goalId: string,
  res: StaticResource,
): Promise<string | null> {
  const rel = resourceRel(store, goalId, res)
  if (!rel) return null
  return readUserText(rel)
}

/**
 * Image-resource bytes (cached).
 *
 * The cache is **shared** with chat bubbles (learn/images rememberImage/loadedImage,
 * keyed by rel): the same image may appear in a message or be referenced by a
 * document, and reading it twice is pointless.
 */
export async function loadResourceImage(
  store: LearnStore,
  goalId: string,
  res: StaticResource,
): Promise<Loaded | null> {
  const rel = resourceRel(store, goalId, res)
  return rel ? loadImageByRel(rel) : null
}

/** Read one image's bytes by relative path (shared cache with chat bubbles); null when unreadable */
export async function loadImageByRel(rel: string): Promise<Loaded | null> {
  const hit = loadedImage(rel)
  if (hit) return hit
  const url = await readUserImage(rel)
  if (!url) return null
  const comma = url.indexOf(',')
  const loaded = {
    mime: url.slice(5, comma).replace(/;base64$/, '') || 'image/png',
    data: url.slice(comma + 1),
    url,
  }
  rememberImage(rel, loaded)
  return loaded
}

/** Data URL already in cache (fetched synchronously at render; if absent, wait for subscribeImages notification then redraw) */
export function cachedResourceUrl(store: LearnStore, goalId: string, res: StaticResource): string | null {
  const rel = resourceRel(store, goalId, res)
  return rel ? (loadedImage(rel)?.url ?? null) : null
}

export { subscribeImages as subscribeResources }

/** Whether the asset directory holds free-floating files (not registered in the manifest): the UI shows 'N unregistered files' */
export async function listUntracked(store: LearnStore, goalId: string): Promise<string[]> {
  const dir = goalStaticDir(store, goalId)
  if (!dir) return []
  const known = new Set(
    resourcesOf(store, goalId).map((r) => r.uuid + (r.ext ? '.' + r.ext : '')),
  )
  const entries = await listUserDir(dir)
  return entries
    .filter((e) => !e.dir && e.name !== MANIFEST_FILE && !known.has(e.name))
    .map((e) => e.name)
}
