/**
 * `moji:learn` 链接的「对齐」落点：点击创建先落进节点宇宙，才允许开讲。
 *
 * 实现在 `learn/v4/storeOps` 的 `alignConceptInStore`：UI 只负责把结果转成
 * 旧调用方认识的形状，不再接触任何分池字段。
 *
 * 宿主有两级：链接写了的 `at` 优先；没写时先问「上一层的路线声明过这个概念吗」
 * （见 resolveDeclaredHost），都没命中才回落点击时正打开的文档。
 */
import type { LearnStore } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { getNode, getNodesByGoal, getParent } from '../../../learn/v4/selectors'
import { normalizeKey } from '../../../learn/v4/view'
import { alignConceptInStore } from '../../../learn/v4/storeOps'
import { learnLinksInMarkdown } from '../../../lib/nodeLink'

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

/**
 * 链接没写 `at` 时，先问「上一层的路线声明过这个概念吗」。
 *
 * 学习路线文档把章节写成 learn 入口，那一节就是这个概念在知识树里的家；而章节文档
 * 正文里的「下一站」往往只是顺手一提，不会重复写 at。于是「极限」里提到「连续」时
 * 会落回「高等数学」那一层的章节列表里，而不是在「极限」下面另开一个家
 * （同一概念全目标只有一个家，见提示词里那条）。
 *
 * 只沿祖先往上找、不扫全目标：跨分支的同名概念仍由 at 指明，
 * 免得点一下把节点搬去别的枝上。从最近的父文档开始，命中即返回。
 */
export function resolveDeclaredHost(store: LearnStore, parentId: string, term: string): string | null {
  const wanted = normalizeKey(term)
  if (!wanted) return null
  const seen = new Set<string>([parentId])
  let cur: string | null = parentId
  while (cur) {
    const up = getParent(store, cur)
    if (!up || seen.has(up.id)) break
    seen.add(up.id)
    if (up.kind === 'doc') {
      const text = (up as NodeRecord<'doc'>).data.teaching ?? ''
      if (learnLinksInMarkdown(text).some((e) => normalizeKey(e.term) === wanted)) return up.id
    }
    cur = up.id
  }
  return null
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
