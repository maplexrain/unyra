/**
 * Assembly: wire the ops of the groups above with the local 'document / node' group
 * into one AgentOps.
 *
 * Split out of learn/agentOps (see docs/refactor-plan.md 3.5): after agentOps.ts
 * shrank to a barrel, the wiring for 'how each api lands on the store' stays here;
 * the module overview stays at the barrel top.
 *
 * Since Phase 2 there is **no more NodeService / docOps**: the node channel
 * (api.node) is wired by `createV4NodeHost` onto
 * `learn/v4/{ops,graph,registry}` — canvas (switched only in Phase 3) and the Agent
 * go through the same operators.
 */

import type { ResolvedDocRef, ResolvedNodeRef, SandboxDocKind } from '../../agent/sandbox/refs'
import type { WrittenFileSync } from '../../agent/sandbox/types/options'
import type { NodeRef, DocRef } from '../../agent/tools'
import type { AgentOps, AgentOpsDeps } from './deps'
import { resolveDoc, resolveNode, type PathScope } from '../paths'
import { docPathOf, nodePathOf } from '../paths'
import { resolveFileUrlRef } from '../pathAliases'
import { userAbsPath } from '../../lib/storage'
import { syncExamFileNode } from '../v4/examFileSync'
import { syncLessonFileNode } from '../v4/lessonFileSync'
import { syncSuperdocFileNode } from '../v4/superdocFileSync'
import { withFileSyncLock } from '../v4/fileSyncMutex'
import { nodeFilePath } from '../v4/paths'
import { getNode } from '../v4/selectors'
import { createV4NodeHost } from '../v4/nodeHost'
import { mergeQuestionBankMaps } from '../questionBank'
import { applyGraph, graphOf } from '../v4/storeGraph'
import type { LearnStore } from '../types'
import { createMethodOps } from './method'
import { createUserInfoOps } from './userinfo'
import { createCompactOps } from './process'
import { createScheduleOps } from '../schedule'

/**
 * File sync parses/reads asynchronously and used to write back its whole start-of-call snapshot.
 * Rebase only the synced node onto the latest store so concurrent node writes are never rolled back.
 */
export function rebaseSyncedNode(latest: LearnStore, synced: LearnStore, nodeId: string): LearnStore | null {
  const node = getNode(synced, nodeId)
  if (!node || !latest.nodes[nodeId]) return null
  const rebased = applyGraph(latest, { ...graphOf(latest), nodes: { ...latest.nodes, [nodeId]: node } })
  // Exam sync also fills the goal question bank; keep those additions when rebasing onto a newer store.
  const bank = synced.questionBank ? mergeQuestionBankMaps(latest.questionBank, synced.questionBank) : latest.questionBank
  return bank ? { ...rebased, questionBank: bank } : rebased
}

export function createAgentOps(deps: AgentOpsDeps): AgentOps {
  const store0 = () => deps.getLatest()
  const scope = (): PathScope => ({ goalId: deps.goalId(), currentNodeId: deps.nodeId() })

  const toNodeRef = (node: { id: string; title: string }): NodeRef => ({
    id: node.id,
    title: node.title,
    label: nodePathOf(store0(), deps.goalId(), node.id),
  })
  const toDocRef = (node: { id: string; title: string }, kind: SandboxDocKind, note?: string): DocRef => {
    const base = toNodeRef(node)
    return {
      ...base,
      kind,
      ...(note ? { note } : {}),
      docLabel: docPathOf(store0(), deps.goalId(), node.id, kind, note),
    }
  }
  const resolveNodeRef = (path: string): ResolvedNodeRef => {
    const r = resolveNode(store0(), scope(), path)
    return r.ok ? { ok: true, ref: toNodeRef(r.value) } : { ok: false, message: r.message }
  }
  const resolveDocRef = (path: string): ResolvedDocRef => {
    const r = resolveDoc(store0(), scope(), path)
    return r.ok ? { ok: true, ref: toDocRef(r.value.node, r.value.kind, r.value.note) } : { ok: false, message: r.message }
  }

  /** One node's disk landing under the data root (fallback for files.* empty path; V4 one node one UUID file) */
  const nodeDiskPath = (nodeId: string): string | null => {
    const node = getNode(store0(), nodeId)
    return node ? nodeFilePath(node.goalId, nodeId) : null
  }

  /*
   * Node universe (api.node): 8 flat-value channels, all landing on learn/v4
   * operators.
   * The pre-question stage gate and post-paper visual self-check are injected by the UI
   * layer via deps (things beyond the pure model).
   */
  const nodes = createV4NodeHost({
    getLatest: deps.getLatest,
    set: deps.set,
    goalId: deps.goalId,
    nodeId: deps.nodeId,
    ...(deps.nodeActor ? { actor: deps.nodeActor } : {}),
    // The legacy gate's action verbs are only create / edit; delete is not in its semantics (added together with the UI in Phase 3)
    guard: (action, kind, payload) => (action === 'delete' ? null : (deps.nodeGuard?.(action === 'update' ? 'edit' : 'create', kind, payload) ?? null)),
    ...(deps.afterNodeEdit ? { afterEdit: deps.afterNodeEdit } : {}),
    knownResourceIds: () => {
      const goalId = deps.goalId()
      const list = store0().resources?.[goalId] ?? []
      return new Set(list.map((r) => r.uuid))
    },
  })

  /*
   * After files.write / files.edit, immediately sync the .exam.xml / .lesson.xml /
   * superdoc HTML into the node: previously only the UI layer's
   * useFileContentHydration patched this after store changes; when the agent finishes
   * writing in the same turn and immediately calls classroom.check / exam.read, it
   * still read 0 scenes / 0 questions.
   */
  const syncWrittenFile = async (absPath: string): Promise<WrittenFileSync | null> => {
    const target = absPath.replace(/\\/g, '/')
    for (const node of Object.values(store0().nodes ?? {})) {
      if (!node || node.kind !== 'file') continue
      const fileData = node.data as {
        url?: unknown
        viewer?: unknown
        viewerMeta?: Record<string, number | string | undefined>
      }
      const url = String(fileData.url ?? '')
      if (!url) continue
      const ref = resolveFileUrlRef(url, { goalId: node.goalId })
      if (!ref) continue
      const abs = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
      if (!abs) continue
      const nodeAbs = abs.replace(/\\/g, '/')
      if (nodeAbs.toLowerCase() !== target.toLowerCase()) continue

      const lower = target.toLowerCase()
      const kind: WrittenFileSync['kind'] | null = lower.endsWith('.exam.xml')
        ? 'exam'
        : lower.endsWith('.lesson.xml')
          ? 'classroom'
          : lower.endsWith('.html')
            ? 'superdoc'
            : null
      if (!kind) return null
      type SyncResult =
        | Awaited<ReturnType<typeof syncExamFileNode>>
        | Awaited<ReturnType<typeof syncLessonFileNode>>
        | Awaited<ReturnType<typeof syncSuperdocFileNode>>
      const r = await withFileSyncLock<SyncResult | { ok: false; error: string }>(node.id, async () => {
        if (!store0().nodes[node.id]) {
          return Promise.resolve({ ok: false as const, error: 'Node was removed while its file was syncing' })
        }
        return kind === 'exam'
          ? syncExamFileNode(store0(), node.id)
          : kind === 'classroom'
            ? syncLessonFileNode(store0(), node.id)
            : syncSuperdocFileNode(store0(), node.id)
      })
      if (!r.ok) {
        // A plain .html is not a superdoc: this is not a failure, there is just no summary to sync.
        if (kind === 'superdoc' && /unyra-viewer/.test(r.error)) return null
        return { nodeId: node.id, kind, changed: false, title: node.title, error: r.error }
      }
      if (r.changed) {
        const rebased = rebaseSyncedNode(store0(), r.store, node.id)
        if (!rebased) {
          return { nodeId: node.id, kind, changed: false, title: node.title, error: 'Node was removed while its file was syncing' }
        }
        deps.set(rebased)
      }
      const after = getNode(store0(), node.id)
      const afterUrl = String((after?.data as { url?: unknown } | undefined)?.url ?? '') || undefined
      return {
        nodeId: node.id,
        kind,
        changed: r.changed,
        title: after?.title ?? node.title,
        url: afterUrl,
        // If the old url differs from the synced url, this sync is what renamed it: the receipt must say so truthfully so the agent can judge whether it can use it directly
        renamed: Boolean(afterUrl && afterUrl !== url),
        viewerMeta: (after?.data as { viewerMeta?: Record<string, number | string | undefined> } | undefined)?.viewerMeta,
        ...(r.warnings?.length ? { warnings: r.warnings } : {}),
      }
    }
    return null
  }

  return {
    nodeId: deps.nodeId,
    resolveNode: resolveNodeRef,
    resolveDoc: resolveDocRef,
    nodes,
    docPath: nodeDiskPath,
    fileSync: syncWrittenFile,

    // Goal-level persistence functions: pure store logic, always available (see learn/methods)
    methods: createMethodOps(deps),
    // Schedule: user-level reminder list (see learn/schedule) — the agent can schedule and edit; the ringing happens on the host side
    schedule: createScheduleOps({ getLatest: deps.getLatest, set: deps.set, goalId: deps.goalId }),
    ...(deps.userInfo ? { userInfo: createUserInfoOps(deps.userInfo) } : {}),
    ...(deps.relay ? { relay: deps.relay } : {}),
    ...(deps.exam ? { exam: deps.exam } : {}),
    // Context compaction: pure store logic, always available (see learn/compact)
    compact: createCompactOps(deps),
    // role-work: role's agent / work / chat plane, work's host plane (injected layer by the host)
    ...(deps.agent ? { agent: deps.agent } : {}),
    ...(deps.work ? { work: deps.work } : {}),
    ...(deps.chat ? { chat: deps.chat } : {}),
    ...(deps.host ? { host: deps.host } : {}),
    // Read web pages: implementation comes entirely from the UI layer (see learn/webDocs); this file only wires
    ...(deps.web ? { web: deps.web } : {}),
    // Read images (top-level api.see): implementation from the UI layer (see learn/see); this file only wires
    ...(deps.see ? { see: deps.see } : {}),
    // execute channel's api group allow plane (agent-team division of labor, see agent/agentProfile):
    // not given = no limit (legacy convention for sub-agents / superdoc bridge)
    ...(deps.apiAllow ? { apiAllow: [...deps.apiAllow] } : {}),
    ...(deps.apiMethods ? { apiMethods: deps.apiMethods } : {}),
    ...(deps.foreground ? { foreground: true } : {}),
    // Material for the app path roster (api.pathlist): the host fills it each turn; no pathlist when not given
    ...(deps.paths ? { paths: deps.paths } : {}),
    // MCP server config (api.mcp): also a function; only the work-layer sandbox receives the server list
    ...(deps.mcp ? { mcp: deps.mcp } : {}),
    ...(deps.capabilityContext ? { capabilityContext: deps.capabilityContext } : {}),
  }
}
