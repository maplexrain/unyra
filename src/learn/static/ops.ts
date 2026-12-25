/** This file owns: pure-function read/write of the asset list — every add/delete/update/lookup returns a new store (this upholds the immutable-store convention). */

import type { LearnStore } from '../types'
import { typeOfExt } from './ext'
import type { ResourceType, StaticResource } from './types'

/* ---------- store read/write (pure functions) ---------- */

export function resourcesOf(store: LearnStore, goalId: string): StaticResource[] {
  return store.resources?.[goalId] ?? []
}

export function findResource(store: LearnStore, goalId: string, uuid: string): StaticResource | null {
  return resourcesOf(store, goalId).find((r) => r.uuid === uuid) ?? null
}

/** Overwrite one goal's asset list; an empty list takes no slot (same convention as tmp) */
export function withResources(
  store: LearnStore,
  goalId: string,
  list: StaticResource[],
): LearnStore {
  const resources = { ...(store.resources ?? {}) }
  if (list.length) resources[goalId] = list
  else delete resources[goalId]
  return { ...store, resources }
}

export const addResource = (store: LearnStore, goalId: string, res: StaticResource): LearnStore =>
  withResources(store, goalId, [...resourcesOf(store, goalId).filter((r) => r.uuid !== res.uuid), res])

export function patchResource(
  store: LearnStore,
  goalId: string,
  uuid: string,
  patch: Partial<Omit<StaticResource, 'uuid'>>,
): LearnStore {
  return withResources(
    store,
    goalId,
    resourcesOf(store, goalId).map((r) => (r.uuid === uuid ? { ...r, ...patch } : r)),
  )
}

export const dropResource = (store: LearnStore, goalId: string, uuid: string): LearnStore =>
  withResources(store, goalId, resourcesOf(store, goalId).filter((r) => r.uuid !== uuid))

/** New asset entry: the caller is responsible for writing the file to resourceRel */
export function makeResource(input: {
  uuid?: string
  name: string
  ext: string
  bytes: number
  hash?: string
  type?: ResourceType
  description?: string
  caption?: string
  order?: number
  now?: number
}): StaticResource {
  const now = input.now ?? Date.now()
  return {
    uuid: input.uuid ?? crypto.randomUUID(),
    name: input.name.trim() || 'Untitled',
    ext: input.ext.toLowerCase(),
    type: input.type ?? typeOfExt(input.ext),
    description: input.description ?? '',
    caption: input.caption?.trim() || undefined,
    order: typeof input.order === 'number' && Number.isFinite(input.order) ? input.order : undefined,
    createdAt: now,
    updatedAt: now,
    bytes: input.bytes,
    hash: input.hash ?? '',
  }
}
