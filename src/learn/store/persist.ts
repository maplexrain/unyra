/**
 * Load / save facade: V4 `goals/` + `state.json` is the only on-disk layout.
 * The old flattened `docs/` paths and the V3 read fallback were removed (offline migration
 * is handled by boot step 5).
 */
import type { LearnStore } from '../types'
import { flushCommits, setUserScope } from '../../lib/storage'
import { currentDocsUid, rememberDocsUid } from './session'
import { hydrateV4Disk, saveV4Disk } from '../v4/disk'

let loaded: LearnStore | null = null

export async function hydrateLearnStore(uid: string | null): Promise<void> {
  rememberDocsUid(uid)
  loaded = null
  setUserScope(uid)
  if (!uid) return
  const v4 = await hydrateV4Disk(uid)
  loaded = v4?.store ?? null
}

export function loadLearnStore(): LearnStore | null {
  return loaded
}

export function saveLearnStore(store: LearnStore): void {
  const uid = currentDocsUid()
  if (!uid) return
  saveV4Disk(uid, store)
}

export async function flushLearnStore(): Promise<void> {
  await flushCommits()
}
