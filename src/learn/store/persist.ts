/**
 * 载入 / 保存门面：V4 `goals/` + `state.json` 是唯一磁盘布局。
 * 旧的 `docs/` 摊平路径与 V3 读盘回退已移除（离线迁移由 boot 的 step 5 处理）。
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
