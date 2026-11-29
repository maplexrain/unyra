/**
 * Agent 节点宿主：把最小节点面直接接到 `v4/{ops,graph}` 与当前 LearnStore。
 * 不再经过任何 V3 投影；写回走 `storeGraph.applyGraph`。
 */
import type { LearnStore } from '../types'
import type { DocData, NodeKind, NoteData, V4GraphSlice } from './types'
import { childrenOf, parentsOf } from './graph'
import { createNode, updateNode } from './ops'
import { applyGraph, graphOf } from './storeGraph'

/** 文档种类（与 `agent/sandbox/refs` 的 SandboxDocKind 同形；这里复制一份以免反向依赖） */
export type DocSlotKind = 'teaching' | 'note'

export interface DocWriteResult {
  ok: boolean
  content: string
}

/** 宿主注入的节点能力：全部读写都落在 `learn/v4/{ops,graph,registry}` 上 */
export interface V4NodeHost {
  /** 当前切片的只读快照（每次调用现投影，缓存按 store 引用命中） */
  slice: () => V4GraphSlice
  /** 提交算子产出的新切片（宿主负责投影回 LearnStore 并落盘） */
  commit: (next: V4GraphSlice) => void
  /** 当前目标（创建节点的默认归属） */
  goalId: () => string
  /** 会话此刻在看的节点（path 省略时的落点） */
  nodeId: () => string | null
  /** 业务闸门（出题阶段限制等）：回一句拒绝原因或 null 放行 */
  guard?: (action: 'create' | 'update' | 'delete', kind: NodeKind, payload: unknown) => string | null
  /** 写入成功后的宿主动作（出卷后的视觉自检一类） */
  afterEdit?: (id: string, kind: NodeKind) => void
  /** 目标资源库清单：给了才做 `moji:static` 的真实存在性校验 */
  knownResourceIds?: () => ReadonlySet<string> | undefined
  /** 读一份文档的正文（ui.point 的定位文本 / files 镜像对账用） */
  readDoc: (nodeId: string, kind: DocSlotKind, note?: string) => string
  /** 写一份文档的正文（files.* 落盘后的镜像同步用） */
  writeDoc: (nodeId: string, kind: DocSlotKind, note: string | undefined, content: string) => DocWriteResult
  /** 单个节点（classroom.check / ui.superdoc 单参直开用） */
  getNode: (id: string) => V4GraphSlice['nodes'][string] | undefined
  /** 直接上级（ui.superdoc 找宿主用） */
  parentIds: (id: string) => string[]
}

/** `createV4NodeHost` 的依赖：全部来自 `AgentOpsDeps` 已有的那一套 */
export interface V4HostDeps {
  getLatest: () => LearnStore
  set: (next: LearnStore) => void
  goalId: () => string
  nodeId?: () => string | null
  guard?: (action: 'create' | 'update' | 'delete', kind: NodeKind, payload: unknown) => string | null
  afterEdit?: (id: string, kind: NodeKind) => void
  knownResourceIds?: () => ReadonlySet<string> | undefined
}

const NO_CONTENT = '内容为空，未做修改'

export const NO_NODE_HOST = '这一轮没有节点能力（宿主未注入节点通道）'

export function createV4NodeHost(deps: V4HostDeps): V4NodeHost {
  const slice = (): V4GraphSlice => graphOf(deps.getLatest())
  const commit = (next: V4GraphSlice): void => {
    deps.set(applyGraph(deps.getLatest(), next))
  }
  const ctx = () => {
    const known = deps.knownResourceIds?.()
    return known ? { knownResourceIds: known } : undefined
  }

  const noteChildren = (s: V4GraphSlice, docId: string) =>
    childrenOf(s, docId)
      .map((id) => s.nodes[id])
      .filter((r): r is NonNullable<typeof r> => !!r && r.kind === 'note')

  const findNote = (s: V4GraphSlice, docId: string, note?: string) => {
    const list = noteChildren(s, docId)
    return note ? list.find((r) => r.title.toLowerCase() === note.toLowerCase()) : list[0]
  }

  return {
    slice,
    commit,
    goalId: deps.goalId,
    nodeId: () => deps.nodeId?.() ?? null,
    ...(deps.guard ? { guard: deps.guard } : {}),
    ...(deps.afterEdit ? { afterEdit: deps.afterEdit } : {}),
    ...(deps.knownResourceIds ? { knownResourceIds: deps.knownResourceIds } : {}),

    readDoc(nodeId: string, kind: DocSlotKind, note?: string): string {
      const s = slice()
      const rec = s.nodes[nodeId]
      if (!rec) return ''
      if (kind === 'teaching') return rec.kind === 'doc' ? (rec.data as DocData).teaching ?? '' : ''
      const hit = findNote(s, nodeId, note)
      return hit ? ((hit.data as NoteData).content ?? '') : ''
    },

    writeDoc(nodeId: string, kind: DocSlotKind, note: string | undefined, content: string) {
      if (!content.trim()) return { ok: false, content: NO_CONTENT }
      const prev = deps.getLatest()
      const s = graphOf(prev)
      if (!s.nodes[nodeId]) return { ok: false, content: '写入失败：这个节点已经不在了' }
      const reason = deps.guard?.('update', kind === 'teaching' ? 'doc' : 'note', { content })
      if (reason) return { ok: false, content: reason }

      if (kind === 'teaching') {
        const res = updateNode(s, nodeId, { data: { teaching: content } }, ctx())
        if (!res.ok) return { ok: false, content: res.error ?? '写入被拒绝' }
        deps.set(applyGraph(prev, res.state))
        deps.afterEdit?.(nodeId, 'doc')
        return { ok: true, content: '教学文档已整体写入（' + content.length + ' 字）' }
      }

      const existing = findNote(s, nodeId, note)
      if (existing) {
        const prevData = existing.data as NoteData
        const res = updateNode(s, existing.id, { data: { content, ...(prevData.format ? { format: prevData.format } : {}) } }, ctx())
        if (!res.ok) return { ok: false, content: res.error ?? '写入被拒绝' }
        deps.set(applyGraph(prev, res.state))
        deps.afterEdit?.(existing.id, 'note')
        return { ok: true, content: '笔记「' + existing.title + '」已整体写入（' + content.length + ' 字）' }
      }
      const res = createNode(s, {
        kind: 'note',
        title: note || '笔记',
        goalId: s.nodes[nodeId].goalId,
        data: { content },
        parentId: nodeId,
      })
      if (!res.ok) return { ok: false, content: res.error ?? '新建笔记失败' }
      deps.set(applyGraph(prev, res.state))
      deps.afterEdit?.(res.node.id, 'note')
      return { ok: true, content: '笔记「' + res.node.title + '」已新建并写入（' + content.length + ' 字）' }
    },

    getNode: (id: string) => slice().nodes[id],
    parentIds: (id: string) => parentsOf(slice(), id),
  }
}

