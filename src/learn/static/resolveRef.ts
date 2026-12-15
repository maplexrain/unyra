/** Resolve a resource reference such as `moji:static/<uuid>` back to the real path (docs/{goal}/static/{uuid}.{ext}). */
import type { LearnStore } from '../types'
import type { StaticResource } from './types'
import { resourceRel } from './location'

export interface ResolvedStaticResource {
  goalId: string
  resource: StaticResource
  rel: string
}

const STATIC_PREFIX = 'moji:static/'

function uuidOfKey(key: string): string {
  const base = key.split(/[\\/]/).pop() ?? key
  return base.replace(/\.[a-z0-9]+$/i, '')
}

/**
 * Resolve one static resource reference. All three spellings are accepted:
 * - `moji:static/<uuid>` (short reference returned by api.browser.screenshot / see);
 * - `moji:static/docs/…/static/<uuid>.<ext>` (old spelling with a full relative path);
 * - bare `<uuid>` (a broken reference whose path was dropped in an old message).
 *
 * Look up only against the resource manifest; do not guess the extension: guessing wrong
 * decodes a webp as png and still ends up empty. Return null when not found; the caller
 * should report / drop it explicitly rather than persist an empty reference that can never
 * be read.
 */
export function resolveStaticResource(
  store: LearnStore,
  ref: string,
  goalId?: string,
): ResolvedStaticResource | null {
  const key = ref.trim().replace(new RegExp('^' + STATIC_PREFIX), '')
  if (!key) return null
  const uuid = uuidOfKey(key)
  const goals = goalId ? [goalId] : Object.keys(store.resources ?? {})
  for (const gid of goals) {
    const resource = (store.resources?.[gid] ?? []).find((r) => r.uuid === uuid || r.uuid === key)
    if (!resource) continue
    const rel = resourceRel(store, gid, resource)
    if (rel) return { goalId: gid, resource, rel }
  }
  return null
}
