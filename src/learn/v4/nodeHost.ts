/**
 * Agent node host: wire the minimal node plane directly onto `v4/{ops,graph}` and the
 * current LearnStore. No longer through any V3 projection; write-back goes through
 * `storeGraph.applyGraph`.
 */
import type { LearnStore } from '../types'
import type { DocData, NodeKind, NodeRecord, V4GraphSlice } from './types'
import { parentsOf } from './graph'
import { updateNode } from './ops'
import { applyGraph, graphOf } from './storeGraph'
import { deleteFileOfNode } from './fileNodeDelete'
import type { ClaimActor } from './claims'

/** Document kinds: note node already deleted, teaching docs kept; `note` is legacy API parameter compat only. */
export type DocSlotKind = 'teaching' | 'note'

export interface DocWriteResult {
  ok: boolean
  content: string
}

/** Node capabilities injected by the host: all reads/writes land on `learn/v4/{ops,graph,registry}` */
export interface V4NodeHost {
  /** Read-only snapshot of the current slice (projected on each call; cache hits by store reference) */
  slice: () => V4GraphSlice
  /** New slice produced by the committed operator (the host projects it back to LearnStore and persists) */
  commit: (next: V4GraphSlice) => void
  /** Current goal (default ownership for node creation) */
  goalId: () => string
  /** The node the conversation is viewing right now (landing point when path omitted) */
  nodeId: () => string | null
  /** Agent identity on whose behalf the node API acts; absent = host/legacy (claim rules skipped) */
  actor?: () => ClaimActor | null
  /** Business gate (pre-question stage restriction, etc.): return a refusal reason or null to allow */
  guard?: (action: 'create' | 'update' | 'delete', kind: NodeKind, payload: unknown) => string | null
  /** Host action after a successful write (such as post-paper visual self-check) */
  afterEdit?: (id: string, kind: NodeKind) => void
  /** Goal asset-library manifest: real existence check for `moji:static` is done only when given */
  knownResourceIds?: () => ReadonlySet<string> | undefined
  /** Read one document's body (for ui.point's locating text / files mirror reconciliation) */
  readDoc: (nodeId: string, kind: DocSlotKind, note?: string) => string
  /** Write one document's body (for mirror sync after files.* persistence) */
  writeDoc: (nodeId: string, kind: DocSlotKind, note: string | undefined, content: string) => DocWriteResult
  /** Single node (classroom.check / ui.superdoc single-argument direct open) */
  getNode: (id: string) => V4GraphSlice['nodes'][string] | undefined
  /** Direct parent (ui.superdoc finds the host via it) */
  parentIds: (id: string) => string[]
  /** Clean up the real file after deleting a file node (async; failure does not block graph deletion) */
  purgeFile: (node: NodeRecord<'file'>) => void
}

/** Dependencies for `createV4NodeHost`: all from the existing `AgentOpsDeps` set */
export interface V4HostDeps {
  getLatest: () => LearnStore
  set: (next: LearnStore) => void
  goalId: () => string
  nodeId?: () => string | null
  actor?: () => ClaimActor | null
  guard?: (action: 'create' | 'update' | 'delete', kind: NodeKind, payload: unknown) => string | null
  afterEdit?: (id: string, kind: NodeKind) => void
  knownResourceIds?: () => ReadonlySet<string> | undefined
}

const NO_CONTENT = 'Content is empty; no changes were made'

export const NO_NODE_HOST = 'No node capability this turn (the host did not inject a node channel)'

export function createV4NodeHost(deps: V4HostDeps): V4NodeHost {
  const slice = (): V4GraphSlice => graphOf(deps.getLatest())
  const commit = (next: V4GraphSlice): void => {
    deps.set(applyGraph(deps.getLatest(), next))
  }
  const ctx = () => {
    const known = deps.knownResourceIds?.()
    return known ? { knownResourceIds: known } : undefined
  }

  return {
    slice,
    commit,
    goalId: deps.goalId,
    nodeId: () => deps.nodeId?.() ?? null,
    ...(deps.actor ? { actor: deps.actor } : {}),
    ...(deps.guard ? { guard: deps.guard } : {}),
    ...(deps.afterEdit ? { afterEdit: deps.afterEdit } : {}),
    ...(deps.knownResourceIds ? { knownResourceIds: deps.knownResourceIds } : {}),

    readDoc(nodeId: string, kind: DocSlotKind, _note?: string): string {
      const s = slice()
      const rec = s.nodes[nodeId]
      if (!rec) return ''
      if (kind === 'teaching') return rec.kind === 'doc' ? (rec.data as DocData).teaching ?? '' : ''
      // Note node already deleted: do not look for body in the old note child node anymore.
      return ''
    },

    writeDoc(nodeId: string, kind: DocSlotKind, _note: string | undefined, content: string) {
      if (!content.trim()) return { ok: false, content: NO_CONTENT }
      if (kind === 'note') {
        return {
          ok: false,
          content: 'Note nodes are removed: use file nodes (.md files under @files/…) or api.files.write instead; api.node(kind=note) no longer exists.',
        }
      }
      const prev = deps.getLatest()
      const s = graphOf(prev)
      const rec = s.nodes[nodeId]
      if (!rec) return { ok: false, content: 'Write failed: this node no longer exists' }
      const actor = deps.actor?.() ?? null
      if (actor) {
        if (!rec.claim) {
          return { ok: false, content: `Node "${rec.title}" has not been claimed yet: call api.node.claim(id="${nodeId}") before writing.` }
        }
        if (rec.claim.agentId !== actor.id) {
          return { ok: false, content: `Node "${rec.title}" is claimed by ${rec.claim.agentName} and cannot be written; contact that agent in private chat first.` }
        }
      }
      const reason = deps.guard?.('update', 'doc', { content })
      if (reason) return { ok: false, content: reason }

      const res = updateNode(s, nodeId, { data: { teaching: content } }, ctx())
      if (!res.ok) return { ok: false, content: res.error ?? 'Write rejected' }
      deps.set(applyGraph(prev, res.state))
      deps.afterEdit?.(nodeId, 'doc')
      return { ok: true, content: 'Teaching document written in full (' + content.length + ' chars)' }
    },

    getNode: (id: string) => slice().nodes[id],
    parentIds: (id: string) => parentsOf(slice(), id),
    purgeFile: (node: NodeRecord<'file'>) => {
      void deleteFileOfNode(deps.getLatest(), node)
    },
  }
}

