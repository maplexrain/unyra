/**
 * `api.node.*` —— V4 的**扁平节点通道**：11 个无状态、值返回的函数。
 *
 * 与旧 v2 通道的区别（这正是本阶段要消灭的东西）：
 * - 没有节点对象、没有 `invoke` 代调用、没有 `brief` / `finish` 这类一次性仪式；
 * - 没有 `object: true` 的 manifest，也没有「宿主门面 + Worker 门面」两份手写实现——
 *   回执是纯 JSON，结构化克隆即可穿过 Worker 边界；
 * - 目标 = 工作区，不再有“根文档/首页”：新建 doc 不自动抢根，\`isRoot\` 仅作旧数据兼容展示，业务一律按 goalId。
 *
 * 一切读写都落在 `learn/v4/{ops,graph,registry}` 上（经 `V4NodeHost` 注入），
 * 所以「画布 / Agent / 未来的 UI」走的是**同一套算子**。
 */

import { childrenOf, inEdgesOf, isDetached, outEdgesOf, parentsOf } from '../../../learn/v4/graph'
import { ALL_NODE_KINDS, NODE_KIND_REGISTRY, getKindSpec, kindLabel } from '../../../learn/v4/registry'
import { addGroupMember, createNode, deleteNode, linkNodes, removeGroupMember, unlinkNodes, updateNode } from '../../../learn/v4/ops'
import { normalizeTags } from '../../../learn/v4/tags'
import { matchNodeFields } from '../nodeSearch'
// 无宿主时整组不注册（registerV4NodeApi 首行 return），故不引用占位文案
import type { NodeKind, NodeRecord, V4GraphSlice } from '../../../learn/v4/types'
import type { V4NodeHost } from '../../../learn/v4/nodeHost'
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { SandboxCall } from '../types'

const KINDS = new Set<string>(ALL_NODE_KINDS)

const kindOf = (raw: string): NodeKind | null => (KINDS.has(raw) ? (raw as NodeKind) : null)

function isRootOf(state: V4GraphSlice, node: NodeRecord): boolean {
  return state.goals.find((g) => g.id === node.goalId)?.rootNodeId === node.id
}

/** 列表项：只给「找节点 / 看拓扑」需要的字段 */
interface NodeLite {
  id: string
  kind: NodeKind
  title: string
  /** 语义标签列表：node.search 可搜，node.list / node.get 会带出 */
  tags?: string[]
  goalId: string
  isRoot: boolean
  detached: boolean
  parentIds: string[]
  childIds: string[]
  slots?: Array<{ key: string; label: string; occupied: boolean; childId?: string; childTitle?: string }>
}

function slotsOf(state: V4GraphSlice, node: NodeRecord): NodeLite['slots'] {
  const spec = getKindSpec(node.kind)
  const decls = spec.getSlots?.(node as never)
  if (!decls?.length) return undefined
  const out = outEdgesOf(state, node.id)
  return decls.map((d) => {
    const claim = out.find((e) => e.slot === d.key)
    const child = claim ? state.nodes[claim.to] : undefined
    return {
      key: d.key,
      label: d.label,
      occupied: !!child,
      ...(child ? { childId: child.id, childTitle: child.title } : {}),
    }
  })
}

function liteOf(state: V4GraphSlice, node: NodeRecord): NodeLite {
  const slots = slotsOf(state, node)
  return {
    id: node.id,
    kind: node.kind,
    title: node.title,
    ...(node.tags?.length ? { tags: node.tags } : {}),
    goalId: node.goalId,
    isRoot: isRootOf(state, node),
    detached: isDetached(state, node.id),
    parentIds: parentsOf(state, node.id),
    childIds: childrenOf(state, node.id),
    ...(slots ? { slots } : {}),
  }
}

/** 关系项：带上「认领的是上游哪条目标项」 */
function relationOf(state: V4GraphSlice, id: string, slot?: string) {
  const n = state.nodes[id]
  return n ? { id, kind: n.kind, title: n.title, ...(slot ? { slot } : {}) } : { id, kind: 'doc' as NodeKind, title: id }
}

function helpText(kind: NodeKind): Record<string, unknown> {
  const spec = NODE_KIND_REGISTRY[kind]
  return {
    kind,
    label: spec.label,
    summary: spec.agentDoc.summary,
    maxParents: spec.maxParents === Infinity ? null : spec.maxParents,
    allowedChildren: spec.allowedChildren.map((k) => ({ kind: k, label: kindLabel(k) })),
    createFields: spec.agentDoc.createFields,
    updateFields: spec.agentDoc.updateFields,
    tags: '所有类型通用：可选字符串数组。node.create / node.update({ tags }) 可写；node.update({ tags: [] }) 清除；node.search 可按 tags 搜索。',
  }
}

/** 注册 11 条 `api.node.*`（顺序即注册顺序，与注册表里的展示顺序一致） */
export function registerV4NodeApi(api: Record<string, unknown>, host: V4NodeHost | undefined, log: SandboxCall[]): void {
  if (!host) return
  const state = (): V4GraphSlice => host.slice()

  wrapApi(api, 'node.list', (args) => {
    const f = asRecord(args[0])
    const kind = typeof f.kind === 'string' ? kindOf(f.kind) : null
    const goalId = typeof f.goalId === 'string' && f.goalId.trim() ? f.goalId.trim() : host.goalId()
    const wantDetached = typeof f.detached === 'boolean' ? f.detached : undefined
    const s = state()
    const nodes = Object.values(s.nodes)
      .filter((n) => (goalId ? n.goalId === goalId : true))
      .filter((n) => (kind ? n.kind === kind : true))
      .filter((n) => (wantDetached === undefined ? true : isDetached(s, n.id) === wantDetached))
      .map((n) => liteOf(s, n))
    return { goalId: goalId || null, count: nodes.length, nodes }
  }, log)

  wrapApi(api, 'node.search', (args) => {
    const first = args[0]
    const f =
      typeof first === 'string' || first instanceof RegExp
        ? asRecord(args[1])
        : asRecord(first)
    const pattern =
      first instanceof RegExp
        ? first.source
        : typeof first === 'string'
          ? first
          : asText(f.pattern ?? f.regex ?? f.query).trim()
    if (!pattern) {
      return { ok: false, error: 'node.search 要给正则表达式：node.search(\'极限|导数\', { kind: \'doc\' })' }
    }
    const rawFlags = first instanceof RegExp ? first.flags : (typeof f.flags === 'string' ? f.flags : 'i')
    // g / y 会带 lastIndex 状态，搜索只做「是否命中」，统一剥掉，避免同一批节点结果飘。
    const flags = [...new Set(rawFlags.replace(/[gy]/g, '').split(''))].join('')
    let re: RegExp
    try {
      re = new RegExp(pattern, flags)
    } catch (e) {
      return { ok: false, error: '正则表达式无效：' + (e instanceof Error ? e.message : String(e)) }
    }
    const kindRaw = typeof f.kind === 'string' ? f.kind.trim() : ''
    const kind = kindRaw ? kindOf(kindRaw) : null
    if (kindRaw && !kind) {
      return { ok: false, error: 'kind 必须是：' + ALL_NODE_KINDS.join(' / ') }
    }
    const goalId = typeof f.goalId === 'string' && f.goalId.trim() ? f.goalId.trim() : host.goalId()
    const wantDetached = typeof f.detached === 'boolean' ? f.detached : undefined
    const s = state()
    const nodes = Object.values(s.nodes)
      .filter((n) => (goalId ? n.goalId === goalId : true))
      .filter((n) => (kind ? n.kind === kind : true))
      .filter((n) => (wantDetached === undefined ? true : isDetached(s, n.id) === wantDetached))
      .map((n) => ({ node: n, match: matchNodeFields(n, re) }))
      .filter(({ match }) => match.fields.length > 0)
      .sort((a, b) => b.node.updatedAt - a.node.updatedAt || a.node.title.localeCompare(b.node.title, 'zh'))
      .map(({ node, match }) => ({
        ...liteOf(s, node),
        matchedFields: match.fields,
        ...(match.snippet ? { snippet: match.snippet } : {}),
      }))
    return { ok: true, goalId: goalId || null, pattern, flags, count: nodes.length, nodes }
  }, log)

  wrapApi(api, 'node.get', (args) => {
    const id = asText(args[0]).trim()
    if (!id) return { ok: false, error: 'node.get 要给节点 id（api.node.list() 里查）' }
    const s = state()
    const node = s.nodes[id]
    if (!node) return { ok: false, error: '没有 id 为「' + id + '」的节点；先 api.node.list() 查清楚' }
    const spec = getKindSpec(node.kind)
    const parents = inEdgesOf(s, id).map((e) => relationOf(s, e.from, e.slot))
    const children = outEdgesOf(s, id).map((e) => relationOf(s, e.to, e.slot))
    const slots = slotsOf(s, node)
    const view = spec.toAgentView?.(node as never, s)
    return {
      ok: true,
      id: node.id,
      kind: node.kind,
      goalId: node.goalId,
      title: node.title,
      ...(node.tags?.length ? { tags: node.tags } : {}),
      isRoot: isRootOf(s, node),
      detached: isDetached(s, node.id),
      data: view ?? node.data,
      parents,
      children,
      ...(slots ? { slots } : {}),
      updatedAt: node.updatedAt,
    }
  }, log)

  wrapApi(api, 'node.create', (args) => {
    const input = asRecord(args[0])
    const kind = typeof input.kind === 'string' ? kindOf(input.kind) : null
    if (!kind) return { ok: false, error: 'kind 必须是：' + ALL_NODE_KINDS.join(' / ') }
    const title = asText(input.title).trim()
    const reason = host.guard?.('create', kind, input)
    if (reason) return { ok: false, error: reason }
    const goalId = typeof input.goalId === 'string' && input.goalId.trim() ? input.goalId.trim() : host.goalId()
    if (!goalId) return { ok: false, error: '还没有学习目标，无法建节点' }
    const tags = normalizeTags(input.tags)
    const payload = input as { data?: unknown; parentId?: string; slot?: string }
    const res = createNode(state(), {
      kind,
      title,
      goalId,
      ...(tags.length ? { tags } : {}),
      data: payload.data,
      ...(typeof payload.parentId === 'string' && payload.parentId ? { parentId: payload.parentId } : {}),
      ...(typeof payload.slot === 'string' && payload.slot ? { slot: payload.slot } : {}),
    })
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    return {
      ok: true,
      id: res.node.id,
      node: {
        id: res.node.id,
        kind: res.node.kind,
        title: res.node.title,
        goalId: res.node.goalId,
        ...(res.node.tags?.length ? { tags: res.node.tags } : {}),
      },
      ...(res.diagnostics ? { diagnostics: res.diagnostics } : {}),
    }
  }, log)

  wrapApi(api, 'node.update', (args) => {
    const id = asText(args[0]).trim()
    if (!id) return { ok: false, error: 'node.update 要给节点 id' }
    const s = state()
    const node = s.nodes[id]
    if (!node) return { ok: false, error: '没有 id 为「' + id + '」的节点（可能刚被删除）' }
    const patch = asRecord(args[1])
    const reason = host.guard?.('update', node.kind, patch)
    if (reason) return { ok: false, error: reason }
    const known = host.knownResourceIds?.()
    const res = updateNode(s, id, {
      ...(typeof patch.title === 'string' ? { title: patch.title } : {}),
      ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
      ...(patch.data !== undefined ? { data: patch.data } : {}),
    }, known ? { knownResourceIds: known } : undefined)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    host.afterEdit?.(id, node.kind)
    return {
      ok: true,
      node: {
        id: res.node.id,
        kind: res.node.kind,
        title: res.node.title,
        goalId: res.node.goalId,
        ...(res.node.tags?.length ? { tags: res.node.tags } : {}),
      },
      ...(res.diagnostics ? { diagnostics: res.diagnostics } : {}),
    }
  }, log)

  wrapApi(api, 'node.delete', (args) => {
    const id = asText(args[0]).trim()
    if (!id) return { ok: false, error: 'node.delete 要给节点 id' }
    const s = state()
    const node = s.nodes[id]
    if (!node) return { ok: false, error: '没有 id 为「' + id + '」的节点' }
    const reason = host.guard?.('delete', node.kind, null)
    if (reason) return { ok: false, error: reason }
    const kids = childrenOf(s, id)
    const res = deleteNode(s, id)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    const detachedChildIds = kids.filter((kid) => isDetached(res.state, kid))
    return { ok: true, deletedId: id, detachedChildIds }
  }, log)

  wrapApi(api, 'node.link', (args) => {
    const fromId = asText(args[0]).trim()
    const toId = asText(args[1]).trim()
    const slot = asText(args[2]).trim()
    if (!fromId || !toId) return { ok: false, error: 'node.link 要给两个节点 id：node.link(上游id, 下游id, slot?)' }
    const s = state()
    const reason = host.guard?.('update', s.nodes[fromId]?.kind ?? 'doc', { fromId, toId, slot })
    if (reason) return { ok: false, error: reason }
    const res = linkNodes(s, fromId, toId, slot || undefined)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    return { ok: true }
  }, log)

  wrapApi(api, 'node.unlink', (args) => {
    const fromId = asText(args[0]).trim()
    const toId = asText(args[1]).trim()
    if (!fromId || !toId) return { ok: false, error: 'node.unlink 要给两个节点 id：node.unlink(上游id, 下游id)' }
    host.commit(unlinkNodes(state(), fromId, toId))
    return { ok: true }
  }, log)

  wrapApi(api, 'node.groupAdd', (args) => {
    const groupId = asText(args[0]).trim()
    const memberId = asText(args[1]).trim()
    if (!groupId || !memberId) return { ok: false, error: 'node.groupAdd 要给两个节点 id：node.groupAdd(归纳节点id, 兄弟节点id)' }
    const s = state()
    const group = s.nodes[groupId]
    const reason = group ? host.guard?.('update', group.kind, { memberId }) : null
    if (reason) return { ok: false, error: reason }
    const res = addGroupMember(s, groupId, memberId)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    return { ok: true, groupId, memberId }
  }, log)

  wrapApi(api, 'node.groupRemove', (args) => {
    const groupId = asText(args[0]).trim()
    const memberId = asText(args[1]).trim()
    if (!groupId || !memberId) return { ok: false, error: 'node.groupRemove 要给两个节点 id：node.groupRemove(归纳节点id, 兄弟节点id)' }
    const s = state()
    const group = s.nodes[groupId]
    const reason = group ? host.guard?.('update', group.kind, { memberId }) : null
    if (reason) return { ok: false, error: reason }
    const res = removeGroupMember(s, groupId, memberId)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    return { ok: true, groupId, memberId }
  }, log)

  wrapApi(api, 'node.help', (args) => {
    const raw = asText(args[0]).trim()
    if (!raw) {
      return {
        ok: true,
        kinds: ALL_NODE_KINDS.map((k) => ({ kind: k, label: kindLabel(k), summary: NODE_KIND_REGISTRY[k].agentDoc.summary })),
        usage: 'node.help(kind) 看某一种类型的字段、允许的子类型与上级上限；api.node.list({ kind }) 只列这一种；api.node.search(pattern) 按正则搜标题 / 正文 / tags。',
      }
    }
    const kind = kindOf(raw)
    if (!kind) return { ok: false, error: '没有「' + raw + '」这种类型。可用：' + ALL_NODE_KINDS.join(' / ') }
    return { ok: true, ...helpText(kind) }
  }, log)
}



