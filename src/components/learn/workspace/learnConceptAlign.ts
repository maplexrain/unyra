/**
 * `moji:learn` 链接的「对齐」落点：点击创建先落进节点宇宙，才允许开讲。
 *
 * 实现在 `learn/v4/storeOps` 的 `alignConceptInStore`：UI 只负责把结果转成
 * 旧调用方认识的形状，不再接触任何分池字段。
 */
import type { LearnStore } from '../../../learn/types'
import { getNode, getNodesByGoal } from '../../../learn/v4/selectors'
import { normalizeKey } from '../../../learn/v4/view'
import { alignConceptInStore } from '../../../learn/v4/storeOps'

export interface LearnAlignResult {
  store: LearnStore
  nodeId: string
  createdDoc: boolean
  entryTitle: string
}

export interface LearnHostResolution {
  /** 实际承载新文档的宿主；at 找不到时回落当前文档 */
  hostId: string
  /** at 写了却没落到 doc 上时保留原值，调用方用它提示并让 Agent 下次写准 */
  atMissed: string | null
}

/**
 * 解析 `unyra:learn?at=<节点标题>` 指定的宿主。
 *
 * `at` 是 AI 在正文里声明的节点标题，不是 id。旧实现从 `data.key` 读，
 * 但 v4 的展示 key 由 `viewOf` 在 KnowledgeNode 顶层现算，NodeRecord 上没有这个字段，
 * 所有 at 都会静默失效并挂到当前文档。这里直接按标题（含迁移期 legacyKey）归一化匹配；
 * 只有 doc 能当宿主（概念 doc 必须挂在另一篇 doc 下）。
 */
export function resolveLearnHost(store: LearnStore, parentId: string, at?: string): LearnHostResolution {
  const parent = getNode(store, parentId)
  const fallback = parentId
  const wanted = at?.trim()
  if (!parent || !wanted) return { hostId: fallback, atMissed: null }

  const normalized = normalizeKey(wanted)
  // getNodesByGoal 返回 NodeRecord；key 只存在于 viewOf 生成的 KnowledgeNode 顶层。
  // 这里直接按标题（以及迁移期保留的 legacyKey）归一化匹配，避免再读错层。
  const found = getNodesByGoal(store, parent.goalId).find(
    (n) => n.legacyKey === normalized || normalizeKey(n.legacyKey ?? n.title) === normalized || n.id === wanted,
  )
  if (!found || found.kind !== 'doc') return { hostId: fallback, atMissed: wanted }
  return { hostId: found.id, atMissed: null }
}

export function alignLearnToHostDoc(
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
    createdDoc: res.createdDoc,
    entryTitle: res.entryTitle,
  }
}
