/**
 * 「把这份外部文件生成节点」：页面上的本地文件页签 → 拓扑图里的一张**文件卡**。
 *
 * 节点引用的是**目标 files 目录下的副本**，不是用户磁盘上的原文件：
 * - `data.url` 形如 `@files/{文件名}`（与文件节点的既有口径一致）；
 * - `data.sourcePath` 记原文件路径，只用于「同一份文件连点两次不建两张卡」；
 * - 节点上带着 PDF 阅览产生的 annotations / ocrCache，删掉原文件也不丢。
 *
 * 复制发生在调用方（useFileNodeFromTab）：纯函数不碰磁盘。
 */
import type { Annotation, LearnStore } from './types'
import type { FileOcrCache } from './v4/model'
import { createNodeInStore } from './v4/storeOps'
import type { NodeRecord } from './v4/types'
import { fileNameOf } from './tabs'
import { canonicalFileUrl } from './pathAliases'
import { replaceNodeAnnotations } from './knowledgeAnnotations'

export interface FileNodeRequest {
  /** 原文件路径（绝对路径或用户目录相对路径）：只用于去重与兜底标题 */
  path: string
  /** 已复制进目标文件区的节点内地址（`@files/{文件名}`） */
  storedUrl: string
  /** 卡名；缺省用文件名 */
  title?: string
  /** 归属目标（缺省用 activeGoalId）；复制期间用户切了目标也不该把卡挂错 */
  goalId?: string
  /** 建卡时把未绑定期间攒下的 PDF 标注 / OCR 缓存一并迁进节点 */
  annotations?: Annotation[]
  ocrCache?: FileOcrCache
  /** 建卡时刻（测试可注入） */
  now?: number
}

export type FileNodeResult =
  | { ok: true; store: LearnStore; nodeId: string; goalId: string; created: boolean }
  | { ok: false; error: string }

const normalizePath = (p: string): string => p.trim().replace(/\\/g, '/').toLowerCase()

export function makeFileNodeFromPath(
  store: LearnStore,
  { path, storedUrl, title, goalId: wantedGoalId, annotations, ocrCache, now }: FileNodeRequest,
): FileNodeResult {
  const source = path.trim()
  const url = storedUrl.trim()
  if (!source) return { ok: false, error: '这个页签还没有打开文件' }
  if (!url) return { ok: false, error: '文件还没有复制进目标目录' }

  const goalId = wantedGoalId ?? store.activeGoalId
  if (!goalId) return { ok: false, error: '先建一个学习目标，才有节点宇宙可看' }
  const goal = store.goals.find((g) => g.id === goalId)
  if (!goal) return { ok: false, error: '这个页签所属的目标已经不在了' }

  const sourceKey = normalizePath(source)
  const urlKey = normalizePath(canonicalFileUrl(url))
  const existing = Object.values(store.nodes).find((n) => {
    if (n.kind !== 'file' || n.goalId !== goalId) return false
    const data = (n as NodeRecord<'file'>).data
    if (data.fileKind !== 'local') return false
    return (
      (!!data.sourcePath && normalizePath(data.sourcePath) === sourceKey) ||
      normalizePath(canonicalFileUrl(data.url)) === urlKey
    )
  })
  if (existing) return { ok: true, store, nodeId: existing.id, goalId, created: false }

  const input = {
    kind: 'file' as const,
    goalId,
    title: (title ?? '').trim() || fileNameOf(source) || source,
    ...(goal.rootNodeId ? { parentId: goal.rootNodeId } : {}),
    ...(now ? { createdAt: now, updatedAt: now } : {}),
    data: {
      fileKind: 'local' as const,
      url,
      sourcePath: source,
      ...(ocrCache && Object.keys(ocrCache.pages).length ? { ocrCache } : {}),
    },
  }

  // 根节点不是文件/文档时挂不上去：退一步建游离卡，至少拓扑图里看得见
  let made = createNodeInStore(store, input)
  if (!made.ok && input.parentId) {
    const { parentId: _drop, ...detached } = input
    made = createNodeInStore(store, detached)
  }
  if (!made.ok) return { ok: false, error: made.error }
  const next = annotations?.length
    ? replaceNodeAnnotations(made.store, made.node.id, annotations)
    : made.store
  return { ok: true, store: next, nodeId: made.node.id, goalId, created: true }
}
