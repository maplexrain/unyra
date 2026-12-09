/**
 * 画布通道的节点算子树（V4）：建 / 删 / 连 / 断 / 改名 / 大纲目标项增删改。
 *
 * 每个动作都是「现投影 → 算子 → 投影回 store」，与 agent 的 api.node.* 走同一条
 * `learn/v4` 路；这里只把算子回执翻成画布组件认的 `ChannelResult`。
 */

import type { LearnStore } from '../../../learn/types'
import { normalizeKey } from '../../../learn/v4/view'
import { outlineUuid } from '../../../learn/outlineId'
import { getV4Graph } from '../../../learn/v4/selectors'
import { commitGraphInStore, deleteNodeInStore } from '../../../learn/v4/storeOps'
import { createNode, linkNodes, unlinkNodes, updateNode } from '../../../learn/v4/ops'
import type { NodeKind, NodePatch, OutlineData, V4GraphSlice } from '../../../learn/v4/types'
import { kindLabel } from '../../../learn/v4/registry'
import type { ChannelResult } from '../structure/canvasTypes'

interface Ctx {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
}

/** 画布拖出来的空节点的默认标题（与 V3 的建卡口径一致） */
const DEFAULT_TITLE: Partial<Record<NodeKind, string>> = {
  doc: '新文档',
  outline: '大纲',
  note: '笔记',
  superdoc: '超级文档',
  exam: '试卷',
  video: '未命名视频',
  project: '项目',
  file: '文件',
  classroom: '课堂',
}

/** 建节点时的空业务数据交给类型自己的 blank 兜底；这里不再预填任何内容字段 */

export function canvasNodeOps({ getLatest, set }: Ctx) {
  const commit = (prev: LearnStore, next: V4GraphSlice): void => set(commitGraphInStore(prev, next))

  const update = (id: string, patch: NodePatch): ChannelResult => {
    const prev = getLatest()
    const r = updateNode(getV4Graph(prev), id, patch)
    if (!r.ok) return { error: r.error }
    commit(prev, r.state)
    return { ok: true }
  }

  const create = (
    kind: NodeKind,
    under: string | null,
    extra?: Record<string, unknown>,
  ): { uuid: string; title?: string } | { error: string } => {
    const prev = getLatest()
    const slice = getV4Graph(prev)
    const goalId = slice.nodes[under ?? '']?.goalId ?? prev.activeGoalId ?? ''
    const title = typeof extra?.title === 'string' ? extra.title : (DEFAULT_TITLE[kind] ?? kindLabel(kind))
    // 文档下补大纲 = 附身大纲（id 与宿主文档一对一，旧坐标表/旧树边才认得出它）
    const explicitId =
      kind === 'outline' && under && slice.nodes[under]?.kind === 'doc' ? outlineUuid(under) : undefined
    const r = createNode(slice, {
      kind,
      title,
      goalId,
      ...(explicitId ? { id: explicitId } : {}),
      ...(under ? { parentId: under } : {}),
      ...(typeof extra?.portKey === 'string' ? { slot: extra.portKey } : {}),
      data: extra?.data ?? {},
    })
    if (!r.ok) return { error: r.error }
    commit(prev, r.state)
    return { uuid: r.node.id, title: r.node.title }
  }

  return {
    create,

    delete(id: string): ChannelResult {
      /*
       * 画布删除必须走 storeOps 的完整写门面，不能在这里直捣 `deleteNode` 纯算子：
       * 纯算子只图里删节点，结构页签 / activeNodeId 仍指着它，页面就会渲染成空画布。
       * storeOps 会顺带收页签、改挂结构页、回退活动节点——与资源管理器那条删除流同口径。
       */
      const prev = getLatest()
      const r = deleteNodeInStore(prev, id)
      if (!r.ok) return { error: r.error }
      set(r.store)
      return { ok: true }
    },

    connect(from: string, to: string, slot?: string): ChannelResult {
      const prev = getLatest()
      const r = linkNodes(getV4Graph(prev), from, to, slot)
      if (!r.ok) return { error: r.error }
      commit(prev, r.state)
      return { ok: true }
    },

    disconnect(from: string, to: string): ChannelResult {
      const prev = getLatest()
      const next = unlinkNodes(getV4Graph(prev), from, to)
      commit(prev, next)
      return { ok: true }
    },

    renameNote(id: string, title: string): ChannelResult {
      const slice = getV4Graph(getLatest())
      if (slice.nodes[id]?.kind !== 'note') return { error: '这份笔记已经不在了' }
      return update(id, { title })
    },

    /** 大纲目标项：加一条 / 改一条（连带把认领边的 slot 改成新 key）/ 删一条（连带断边） */
    addOutlineEntry(id: string, title: string): ChannelResult {
      const prev = getLatest()
      const slice = getV4Graph(prev)
      const rec = slice.nodes[id]
      if (!rec || rec.kind !== 'outline') return { error: '这份大纲已经不在了' }
      const data = rec.data as OutlineData
      const children = data.children ?? []
      const r = updateNode(slice, id, {
        data: { intro: data.intro ?? '', children: [...children, { key: normalizeKey(title), title, summary: '' }] },
      })
      if (!r.ok) return { error: r.error }
      commit(prev, r.state)
      return { ok: true }
    },

    renameOutlineEntry(id: string, slotKey: string, nextTitle: string): ChannelResult {
      const trimmedTitle = nextTitle.trim()
      if (!trimmedTitle) return { ok: true }
      const prev = getLatest()
      const slice = getV4Graph(prev)
      const rec = slice.nodes[id]
      if (!rec || rec.kind !== 'outline') return { error: '这份大纲已经不在了' }
      const data = rec.data as OutlineData
      const children = data.children ?? []
      const target = children.find((c) => c.key === slotKey || normalizeKey(c.title) === slotKey || c.title === slotKey)
      if (!target || target.title === trimmedTitle) return { ok: true }
      const oldKey = target.key
      const newKey = normalizeKey(trimmedTitle)
      const nextChildren = children.map((c) => (c === target ? { ...c, title: trimmedTitle, key: newKey } : c))
      const r = updateNode(slice, id, { data: { intro: data.intro ?? '', children: nextChildren } })
      if (!r.ok) return { error: r.error }
      // 认领了旧 slot 的边同步换 slot，连线关系不丢
      const edges = r.state.edges.map((e) =>
        e.from === id && (e.slot === slotKey || e.slot === oldKey) ? { ...e, slot: newKey } : e,
      )
      commit(prev, { ...r.state, edges })
      return { ok: true }
    },

    deleteOutlineEntry(id: string, slotKey: string): ChannelResult {
      const prev = getLatest()
      const slice = getV4Graph(prev)
      const rec = slice.nodes[id]
      if (!rec || rec.kind !== 'outline') return { error: '这份大纲已经不在了' }
      const data = rec.data as OutlineData
      const children = data.children ?? []
      const target = children.find((c) => c.key === slotKey || normalizeKey(c.title) === slotKey || c.title === slotKey)
      if (!target) return { ok: true }
      const r = updateNode(slice, id, {
        data: { intro: data.intro ?? '', children: children.filter((c) => c !== target) },
      })
      if (!r.ok) return { error: r.error }
      commit(prev, {
        ...r.state,
        edges: r.state.edges.filter((e) => !(e.from === id && (e.slot === slotKey || e.slot === target.key))),
      })
      return { ok: true }
    },

    createChildDoc(ownerId: string, title: string, slot?: string): string | null {
      const r = create('doc', ownerId, { title, ...(slot ? { portKey: slot } : {}) })
      return 'uuid' in r ? r.uuid : null
    },

    bindVideo(id: string, videoId: string | null): ChannelResult {
      const slice = getV4Graph(getLatest())
      if (slice.nodes[id]?.kind !== 'video') return { error: '这个视频节点已经不在了' }
      return update(id, { data: { videoId } })
    },

    updateVideoNode(id: string, patch: { input?: string; title?: string; titleCustomized?: boolean }): ChannelResult {
      const slice = getV4Graph(getLatest())
      if (slice.nodes[id]?.kind !== 'video') return { error: '这个视频节点已经不在了' }
      const { title, ...data } = patch
      return update(id, { ...(title !== undefined ? { title } : {}), data })
    },

    setProjectPath(id: string, path: string): ChannelResult {
      const slice = getV4Graph(getLatest())
      if (slice.nodes[id]?.kind !== 'project') return { error: '这个项目节点已经不在了' }
      return update(id, { data: { path } })
    },

    bindFile(id: string, patch: { fileKind?: string; url?: string; title?: string; pathBound?: boolean; manualPath?: boolean }): ChannelResult {
      const slice = getV4Graph(getLatest())
      if (slice.nodes[id]?.kind !== 'file') return { error: '这个文件节点已经不在了' }
      const { title, ...data } = patch
      return update(id, { ...(title !== undefined ? { title } : {}), data })
    },
  }
}

