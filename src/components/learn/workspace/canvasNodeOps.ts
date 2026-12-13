/**
 * 画布通道的节点算子树（V4）：建 / 删 / 连 / 断 / 改名 / 分组 / 绑定。
 *
 * 每个动作都是「现投影 → 算子 → 投影回 store」，与 agent 的 api.node.* 走同一条
 * `learn/v4` 路；这里只把算子回执翻成画布组件认的 `ChannelResult`。
 */

import type { LearnStore } from '../../../learn/types'
import { getV4Graph } from '../../../learn/v4/selectors'
import { commitGraphInStore, deleteNodeInStore } from '../../../learn/v4/storeOps'
import { addGroupMember, createNode, linkNodes, removeGroupMember, reorderGroupMember, unlinkNodes, updateNode } from '../../../learn/v4/ops'
import type { NodeKind, NodePatch, NodeRecord, V4GraphSlice } from '../../../learn/v4/types'
import { kindLabel } from '../../../learn/v4/registry'
import type { ChannelResult } from '../structure/canvasTypes'
import { renameFileNodeInStore } from '../../../learn/v4/fileRename'

interface Ctx {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
}

/** 画布拖出来的空节点的默认标题（与 V3 的建卡口径一致） */
const DEFAULT_TITLE: Partial<Record<NodeKind, string>> = {
  doc: '新文档',
  superdoc: '超级文档',
  exam: '试卷',
  video: '未命名视频',
  directory: '目录',
  file: '文件',
  classroom: '课堂',
  group: '归纳',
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
    const r = createNode(slice, {
      kind,
      title,
      goalId,
      ...(under ? { parentId: under } : {}),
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

    connect(from: string, to: string): ChannelResult {
      const prev = getLatest()
      const r = linkNodes(getV4Graph(prev), from, to)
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

    /** 把一张非归纳节点收进归纳卡（只写引用 + 必要的同父边，不动业务数据/连线） */
    addToGroup(groupId: string, memberId: string): ChannelResult {
      const prev = getLatest()
      const r = addGroupMember(getV4Graph(prev), groupId, memberId)
      if (!r.ok) return { error: r.error }
      commit(prev, r.state)
      return { ok: true }
    },

    /** 从归纳卡里移除引用（不动层级与连线） */
    removeFromGroup(groupId: string, memberId: string): ChannelResult {
      const prev = getLatest()
      const r = removeGroupMember(getV4Graph(prev), groupId, memberId)
      if (!r.ok) return { error: r.error }
      commit(prev, r.state)
      return { ok: true }
    },

    /** 拖拽归纳行手动排序：只改 memberIds 顺序 */
    reorderGroupMember(groupId: string, memberId: string, toIndex: number): ChannelResult {
      const prev = getLatest()
      const r = reorderGroupMember(getV4Graph(prev), groupId, memberId, toIndex)
      if (!r.ok) return { error: r.error }
      commit(prev, r.state)
      return { ok: true }
    },

    renameNote(_id: string, _title: string): ChannelResult {
      return { error: '笔记节点已删除；文件节点改名请直接改节点标题' }
    },

    /**
     * 通用改名：文件节点连同真实文件 / manifest / 已开页签一起改；其它类型只改标题。
     * 文件改名要走磁盘，因此是 async——调用方必须等回执再判定成败。
     */
    async renameNode(id: string, title: string): Promise<ChannelResult> {
      const slice = getV4Graph(getLatest())
      const node = slice.nodes[id]
      if (!node) return { error: '这个节点已经不在了' }
      const value = title.trim()
      if (!value) return { error: '节点标题不能为空' }
      if (node.kind === 'file') {
        const file = node as NodeRecord<'file'>
        /* 网页卡与还没绑路径的空文件卡：没有磁盘文件可搬，只改卡面标题 */
        if (file.data.fileKind === 'web' || !file.data.url) {
          return update(id, { title: value, data: { titleCustomized: true } })
        }
        const r = await renameFileNodeInStore(getLatest(), id, value)
        if (!r.ok) return { error: r.error }
        set(r.store)
        return { ok: true }
      }
      if (node.kind === 'video' || node.kind === 'web') {
        return update(id, { title: value, data: { titleCustomized: true } })
      }
      return update(id, { title: value })
    },

    createChildDoc(ownerId: string, title: string): string | null {
      const r = create('doc', ownerId, { title })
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
      if (slice.nodes[id]?.kind !== 'directory') return { error: '这个目录节点已经不在了' }
      return update(id, { data: { path } })
    },

    bindFile(id: string, patch: { fileKind?: string; url?: string; title?: string; pathBound?: boolean; manualPath?: boolean; contentEmpty?: boolean; viewerMeta?: Record<string, number> }): ChannelResult {
      const slice = getV4Graph(getLatest())
      if (slice.nodes[id]?.kind !== 'file') return { error: '这个文件节点已经不在了' }
      const { title, ...data } = patch
      return update(id, { ...(title !== undefined ? { title } : {}), data })
    },
  }
}

