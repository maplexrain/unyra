/**
 * Canvas-channel node operator tree (V4): create / delete / connect / disconnect /
 * rename / group / bind.
 *
 * Each action is 'project now → operator → project back into the store', going
 * through the same `learn/v4` path as the agent's api.node.*; here we only turn the
 * operator receipt into the `ChannelResult` the canvas components recognize.
 */

import type { LearnStore } from '../../../learn/types'
import { getV4Graph } from '../../../learn/v4/selectors'
import { commitGraphInStore, deleteNodeInStore } from '../../../learn/v4/storeOps'
import { addGroupMember, createNode, linkNodes, removeGroupMember, reorderGroupMember, unlinkNodes, updateNode } from '../../../learn/v4/ops'
import type { NodeKind, NodePatch, NodeRecord, V4GraphSlice } from '../../../learn/v4/types'
import { kindLabel } from '../../../learn/v4/registry'
import type { ChannelResult } from '../structure/canvasTypes'
import { renameFileNodeInStore } from '../../../learn/v4/fileRename'
import { t } from '../../../i18n'

interface Ctx {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
}

/** Default title for an empty node dragged out of the canvas (same card-creation convention as V3) */
const DEFAULT_TITLE: Partial<Record<NodeKind, string>> = {
  doc: 'New document',
  superdoc: 'Super document',
  exam: 'Exam',
  video: 'Untitled video',
  directory: 'Folder',
  file: 'File',
  classroom: 'Classroom',
  group: 'Group node',
}

/** Empty business data on node creation is left to the type's own blank fallback; no content field is pre-filled here */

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
    const title = typeof extra?.title === 'string' ? extra.title : t(DEFAULT_TITLE[kind] ?? kindLabel(kind))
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
       * Canvas deletion must go through storeOps's full write facade, not directly into the
       * pure `deleteNode` operator here: the pure operator only deletes the node from the
       * graph, while the structure tab / activeNodeId still point at it, and the page would
       * render an empty canvas. storeOps also cleans up the tab, reattaches the structure
       * page, and rolls back the active node — same convention as the explorer delete flow.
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

    /** Fold a non-summary node into a summary card (write only the reference + necessary same-parent edge; no business data / edges touched) */
    addToGroup(groupId: string, memberId: string): ChannelResult {
      const prev = getLatest()
      const r = addGroupMember(getV4Graph(prev), groupId, memberId)
      if (!r.ok) return { error: r.error }
      commit(prev, r.state)
      return { ok: true }
    },

    /** Remove the reference from the summary card (hierarchy and edges untouched) */
    removeFromGroup(groupId: string, memberId: string): ChannelResult {
      const prev = getLatest()
      const r = removeGroupMember(getV4Graph(prev), groupId, memberId)
      if (!r.ok) return { error: r.error }
      commit(prev, r.state)
      return { ok: true }
    },

    /** Manual sort by dragging a summary row: only the memberIds order changes */
    reorderGroupMember(groupId: string, memberId: string, toIndex: number): ChannelResult {
      const prev = getLatest()
      const r = reorderGroupMember(getV4Graph(prev), groupId, memberId, toIndex)
      if (!r.ok) return { error: r.error }
      commit(prev, r.state)
      return { ok: true }
    },

    renameNote(_id: string, _title: string): ChannelResult {
      return { error: t('Note node has been deleted; to rename a file node, edit its title directly') }
    },

    /**
     * Generic rename: a file node is renamed together with its real file / manifest / open
     * tab; other types only rename the title. File rename goes through disk, so it is
     * async — the caller must wait for the receipt before judging success.
     */
    async renameNode(id: string, title: string): Promise<ChannelResult> {
      const slice = getV4Graph(getLatest())
      const node = slice.nodes[id]
      if (!node) return { error: t('This node no longer exists') }
      const value = title.trim()
      if (!value) return { error: t('Node title cannot be empty') }
      if (node.kind === 'file') {
        const file = node as NodeRecord<'file'>
        /* Web cards and empty file cards with no bound path: no disk file to move, only the card title changes */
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
      if (slice.nodes[id]?.kind !== 'video') return { error: t('This video node no longer exists') }
      return update(id, { data: { videoId } })
    },

    updateVideoNode(id: string, patch: { input?: string; title?: string; titleCustomized?: boolean }): ChannelResult {
      const slice = getV4Graph(getLatest())
      if (slice.nodes[id]?.kind !== 'video') return { error: t('This video node no longer exists') }
      const { title, ...data } = patch
      return update(id, { ...(title !== undefined ? { title } : {}), data })
    },

    setProjectPath(id: string, path: string): ChannelResult {
      const slice = getV4Graph(getLatest())
      if (slice.nodes[id]?.kind !== 'directory') return { error: t('This folder node no longer exists') }
      return update(id, { data: { path } })
    },

    bindFile(id: string, patch: { fileKind?: string; url?: string; title?: string; pathBound?: boolean; manualPath?: boolean; contentEmpty?: boolean; viewerMeta?: Record<string, number> }): ChannelResult {
      const slice = getV4Graph(getLatest())
      if (slice.nodes[id]?.kind !== 'file') return { error: t('This file node no longer exists') }
      const { title, ...data } = patch
      return update(id, { ...(title !== undefined ? { title } : {}), data })
    },
  }
}

