/**
 * `moji:learn` 链接的「对齐」落点：点击创建先落进节点宇宙，才允许开讲。
 *
 * 实现在 `learn/v4/storeOps` 的 `alignConceptInStore`：UI 只负责把结果转成
 * 旧调用方认识的形状，不再接触任何分池字段。
 */
import type { LearnStore } from '../../../learn/types'
import { getNode } from '../../../learn/v4/selectors'
import { alignConceptInStore } from '../../../learn/v4/storeOps'

export interface LearnAlignResult {
  store: LearnStore
  nodeId: string
  createdOutline: boolean
  createdEntry: boolean
  createdDoc: boolean
  entryTitle: string
}

export function alignLearnToOutline(
  store: LearnStore,
  hostId: string,
  term: string,
  hint?: string,
): LearnAlignResult | { error: string } {
  const host = getNode(store, hostId)
  if (!host) return { error: '宿主文档不存在' }
  const res = alignConceptInStore(store, hostId, term, hint)
  if (!res.ok) return { error: res.error }
  return {
    store: res.store,
    nodeId: res.nodeId,
    createdOutline: res.createdOutline,
    createdEntry: res.createdEntry,
    createdDoc: res.createdDoc,
    entryTitle: res.entryTitle,
  }
}
