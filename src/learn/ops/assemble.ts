/**
 * 组装：把上面各组的 ops 与「文档 / 节点」这一组本地实现接成一个 AgentOps。
 *
 * 从 learn/agentOps 拆出来（见 docs/refactor-plan.md 3.5）：agentOps.ts 退成 barrel 之后，
 * 「每个 api 怎么落到 store 上」的接线留在这里；模块总说明仍留在 barrel 顶部。
 *
 * Phase 2 起**不再有 NodeService / docOps**：节点通道（api.node）由 `createV4NodeHost`
 * 接到 `learn/v4/{ops,graph,registry}` 上——画布（Phase 3 才切）与 Agent 走同一套算子。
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
import { nodeFilePath } from '../v4/paths'
import { getNode } from '../v4/selectors'
import { createV4NodeHost } from '../v4/nodeHost'
import { createMethodOps } from './method'
import { createUserInfoOps } from './userinfo'
import { createCompactOps } from './process'
import { createScheduleOps } from '../schedule'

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

  /** 单个节点在数据根下的磁盘落点（files.* 空路径兜底用；V4 一个节点一个 UUID 文件） */
  const nodeDiskPath = (nodeId: string): string | null => {
    const node = getNode(store0(), nodeId)
    return node ? nodeFilePath(node.goalId, nodeId) : null
  }

  /*
   * 节点宇宙（api.node）：8 条扁平值通道，全部落在 learn/v4 的算子上。
   * 出题阶段闸门与出卷后的视觉自检由界面层经 deps 注入（纯模型之外的事）。
   */
  const nodes = createV4NodeHost({
    getLatest: deps.getLatest,
    set: deps.set,
    goalId: deps.goalId,
    nodeId: deps.nodeId,
    // 旧闸门的动作词只有 create / edit；delete 不在它的语义里（Phase 3 随 UI 一起补）
    guard: (action, kind, payload) => (action === 'delete' ? null : (deps.nodeGuard?.(action === 'update' ? 'edit' : 'create', kind, payload) ?? null)),
    ...(deps.afterNodeEdit ? { afterEdit: deps.afterNodeEdit } : {}),
    knownResourceIds: () => {
      const goalId = deps.goalId()
      const list = store0().resources?.[goalId] ?? []
      return new Set(list.map((r) => r.uuid))
    },
  })

  /*
   * files.write / files.edit 之后把 .exam.xml / .lesson.xml / 超级文档 HTML 立刻同步进节点：
   * 此前只有界面层 useFileContentHydration 在 store 变化后补这一步，agent 同一轮
   * 写完立刻 classroom.check / exam.read 时读到的还是 0 幕 / 0 题。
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
      const ref = resolveFileUrlRef(url, { goalId: node.goalId, nodeId: node.id })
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
      const r =
        kind === 'exam'
          ? await syncExamFileNode(store0(), node.id)
          : kind === 'classroom'
            ? await syncLessonFileNode(store0(), node.id)
            : await syncSuperdocFileNode(store0(), node.id)
      if (!r.ok) {
        // 普通 .html 不是超级文档：这不是失败，只是没有需要同步的摘要。
        if (kind === 'superdoc' && /unyra-viewer/.test(r.error)) return null
        return { nodeId: node.id, kind, changed: false, title: node.title, error: r.error }
      }
      if (r.changed) deps.set(r.store)
      const after = getNode(r.store, node.id)
      const afterUrl = String((after?.data as { url?: unknown } | undefined)?.url ?? '') || undefined
      return {
        nodeId: node.id,
        kind,
        changed: r.changed,
        title: after?.title ?? node.title,
        url: afterUrl,
        // 旧 url 与同步后的 url 不同就是这次同步改的名：回执要如实说，agent 好判断能不能直接用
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

    // 目标级持久化函数：纯 store 逻辑，总是可用（见 learn/methods）
    methods: createMethodOps(deps),
    // 日程：用户级的提醒清单（见 learn/schedule）——agent 能排、能改，响铃在宿主那边
    schedule: createScheduleOps({ getLatest: deps.getLatest, set: deps.set, goalId: deps.goalId }),
    ...(deps.userInfo ? { userInfo: createUserInfoOps(deps.userInfo) } : {}),
    ...(deps.tmp ? { tmp: deps.tmp } : {}),
    ...(deps.exam ? { exam: deps.exam } : {}),
    // 上下文压缩：纯 store 逻辑，总是可用（见 learn/compact）
    compact: createCompactOps(deps),
    // role-work：role 的 agent / work / chat 面，work 的 host 面（由宿主按层注入）
    ...(deps.agent ? { agent: deps.agent } : {}),
    ...(deps.work ? { work: deps.work } : {}),
    ...(deps.chat ? { chat: deps.chat } : {}),
    ...(deps.host ? { host: deps.host } : {}),
    // 读网页：实现整个由界面层给（见 learn/webDocs），这里只接线
    ...(deps.web ? { web: deps.web } : {}),
    // 看图（顶层 api.see）：实现由界面层给（见 learn/see），这里只接线
    ...(deps.see ? { see: deps.see } : {}),
    // role 的工作流只读面：必须原样透传给 execute，否则 apiAllow 有 workflow 组、
    // 沙箱里却装不出 workflow.list/get（模型会报「没有开放 workflow api」）
    ...(deps.workflow ? { workflow: deps.workflow } : {}),
    // execute 通道的 api 组放行面（智能体团队分工，见 agent/agentProfile）：
    // 不给 = 不设限（子代理 / 超级文档桥的老口径）
    ...(deps.apiAllow ? { apiAllow: [...deps.apiAllow] } : {}),
    ...(deps.apiMethods ? { apiMethods: deps.apiMethods } : {}),
    ...(deps.foreground ? { foreground: true } : {}),
    // 应用路径名册的料（api.pathlist）：宿主每轮现填，不给就没有 pathlist
    ...(deps.paths ? { paths: deps.paths } : {}),
    // MCP 服务器配置（api.mcp）：同样是函数，只有 work 层的沙箱会拿到服务器清单
    ...(deps.mcp ? { mcp: deps.mcp } : {}),
  }
}
