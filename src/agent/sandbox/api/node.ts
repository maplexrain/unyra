/**
 * `api.node.*` — the V4 **flat node channel**: 12 stateless, value-returning functions.
 *
 * Difference from the old v2 channel (this stage exists to eliminate the latter):
 * - No node object, no `invoke` proxy call, no one-off ceremony like `brief` / `finish`;
 * - No `object: true` manifest, and no two hand-written implementations ("host facade +
 *   Worker facade") — the receipt is pure JSON, structurally clonable across the Worker
 *   boundary;
 * - Target = workspace, no more "root document/home page": a new doc does not auto-grab
 *   root, `isRoot` is only a legacy-data compatibility display, business code keys off
 *   goalId.
 *
 * All read/write lands on `learn/v4/{ops,graph,registry}` (injected via `V4NodeHost`), so
 * "canvas / Agent / future UI" go through the **same set of operators**.
 */

import { childrenOf, inEdgesOf, isDetached, outEdgesOf, parentsOf } from '../../../learn/v4/graph'
import { ALL_NODE_KINDS, NODE_KIND_REGISTRY, getKindSpec, kindLabel } from '../../../learn/v4/registry'
import { addGroupMember, createNode, deleteNode, linkNodes, removeGroupMember, unlinkNodes, updateNode } from '../../../learn/v4/ops'
import { normalizeTags } from '../../../learn/v4/tags'
import { matchNodeFields } from '../nodeSearch'
// With no host the whole group is not registered (registerV4NodeApi returns on its first line), so no placeholder copy is referenced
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

/** List entry: only the fields needed to "find a node / see topology" */
interface NodeLite {
  id: string
  kind: NodeKind
  title: string
  /** Semantic tag list: searchable by node.search, carried out by node.list / node.get */
  tags?: string[]
  goalId: string
  /** Compatibility field: equivalent to isGoalRoot, kept for old callers; do not treat it as "current goal root" */
  isRoot: boolean
  /** true = this node is the root node of its own goalId's target, not "the currently active goal root" */
  isGoalRoot: boolean
  detached: boolean
  parentIds: string[]
  childIds: string[]
  /** Document-specific summary: lets list judge whether the body is empty without a per-entry get */
  teachingLength?: number
  hasTeaching?: boolean
}

function liteOf(state: V4GraphSlice, node: NodeRecord): NodeLite {
  const teaching = node.kind === 'doc' ? (node.data as { teaching?: unknown }).teaching : undefined
  return {
    id: node.id,
    kind: node.kind,
    title: node.title,
    ...(node.tags?.length ? { tags: node.tags } : {}),
    goalId: node.goalId,
    isRoot: isRootOf(state, node),
    isGoalRoot: isRootOf(state, node),
    detached: isDetached(state, node.id),
    parentIds: parentsOf(state, node.id),
    childIds: childrenOf(state, node.id),
    ...(typeof teaching === 'string'
      ? { teachingLength: teaching.length, hasTeaching: teaching.trim().length > 0 }
      : {}),
  }
}

/** Relation entry: keep only id / type / title */
function relationOf(state: V4GraphSlice, id: string) {
  const n = state.nodes[id]
  return n ? { id, kind: n.kind, title: n.title } : { id, kind: 'doc' as NodeKind, title: id }
}

/** Title path from the goal root to this node; used to write "goal / chapter / document" in the delivery ledger */
function pathOf(state: V4GraphSlice, node: NodeRecord): string[] {
  const titles: string[] = [node.title]
  const seen = new Set<string>([node.id])
  let current = node
  for (;;) {
    const parentId = parentsOf(state, current.id)[0]
    if (!parentId || seen.has(parentId)) break
    const parent = state.nodes[parentId]
    if (!parent) break
    titles.unshift(parent.title)
    seen.add(parentId)
    current = parent
  }
  const goal = state.goals.find((g) => g.id === node.goalId)
  if (goal?.title && titles[0] !== goal.title) titles.unshift(goal.title)
  return titles
}

type ApplyTeachingResult =
  | { ok: true; teaching: string; replaced: number }
  | { ok: false; error: string }

/** node.edit partial replacement: touch only the specified segment, no longer whole-document read-modify-write */
function applyTeachingEdit(current: string, input: Record<string, unknown>): ApplyTeachingResult {
  const shapes =
    'replace: { find, with, all? }（find 是旧串、with 是新串）；edits: [{ find, with, all? }]（最多 20 项）；' +
    'range: { start, end, text }（end 不含）；append / prepend: 字符串'
  const example = 'await api.node.edit(id, { replace: { find: "旧结论", with: "新结论" } })'
  const modes = ['replace', 'edits', 'range', 'append', 'prepend'].filter((k) => input[k] !== undefined)
  if (modes.length === 0) {
    return {
      ok: false,
      error: 'node.edit 要给 replace / edits / range / append / prepend 之一。正确形状：' + shapes + '。例：' + example,
    }
  }
  if (modes.length > 1) {
    return { ok: false, error: 'node.edit 一次只能用一种编辑方式：' + modes.join(' / ') }
  }

  const applyOne = (teaching: string, raw: unknown, label: string): ApplyTeachingResult => {
    const spec = asRecord(raw)
    const find = asText(spec.find)
    if (!find) {
      return {
        ok: false,
        error:
          label +
          ' 要给非空的 find（旧串）。' +
          (label === 'replace' || label.startsWith('edits[') ? '形状：{ find, with, all? }；例：' + example : ''),
      }
    }
    const withText = typeof spec.with === 'string' ? spec.with : typeof spec.to === 'string' ? spec.to : null
    if (withText === null) {
      return {
        ok: false,
        error:
          label +
          ' 要给 with（替换成什么；可为空字符串）。replace / edits 的形状是 { find, with, all? }，不是 content / replacement 字段。',
      }
    }
    const count = teaching.split(find).length - 1
    if (count === 0) return { ok: false, error: `${label} 没找到要替换的片段：${find.slice(0, 80)}` }
    if (count > 1 && spec.all !== true) {
      return { ok: false, error: `${label} 命中 ${count} 处，未写入；确认要全改就加 all: true，否则把 find 写得更精确` }
    }
    return { ok: true, teaching: teaching.split(find).join(withText), replaced: spec.all === true ? count : 1 }
  }

  if (input.replace !== undefined) return applyOne(current, input.replace, 'replace')

  if (input.edits !== undefined) {
    if (!Array.isArray(input.edits) || input.edits.length === 0) {
      return { ok: false, error: 'edits 要给非空数组，每项 { find, with, all? }' }
    }
    if (input.edits.length > 20) return { ok: false, error: 'edits 一次最多 20 项' }
    let teaching = current
    let replaced = 0
    for (let i = 0; i < input.edits.length; i++) {
      const one = applyOne(teaching, input.edits[i], `edits[${i}]`)
      if (!one.ok) return one
      teaching = one.teaching
      replaced += one.replaced
    }
    return { ok: true, teaching, replaced }
  }

  if (input.range !== undefined) {
    const spec = asRecord(input.range)
    const start = typeof spec.start === 'number' ? spec.start : NaN
    const end = typeof spec.end === 'number' ? spec.end : NaN
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > current.length) {
      return { ok: false, error: `range 的 start / end 不合法：start=${String(spec.start)} end=${String(spec.end)}，正文长度 ${current.length}` }
    }
    const text = typeof spec.text === 'string' ? spec.text : ''
    return { ok: true, teaching: current.slice(0, start) + text + current.slice(end), replaced: 1 }
  }

  if (input.append !== undefined) {
    if (typeof input.append !== 'string') return { ok: false, error: 'append 要给字符串' }
    return { ok: true, teaching: current + input.append, replaced: 1 }
  }

  if (typeof input.prepend !== 'string') return { ok: false, error: 'prepend 要给字符串' }
  return { ok: true, teaching: input.prepend + current, replaced: 1 }
}

function helpText(kind: NodeKind): Record<string, unknown> {
  const spec = NODE_KIND_REGISTRY[kind]
  return {
    kind,
    label: spec.label,
    summary: spec.agentDoc.summary,
    topology: '万能互联：任何类型都能互连；每个节点最多 1 个上游，下游不限。',
    get: 'node.get(id) 回扁平对象：{ ok, id, kind, goalId, title, tags?, isRoot, isGoalRoot, detached, data, parents, children, path, updatedAt }。doc 正文在 res.data.teaching，不是 res.node.data.teaching；path 是标题路径数组。',
    getExample:
      'const n = await api.node.get(id)\nconst teaching = n.data.teaching // ✅ doc 正文\nconst where = n.path.join(" / ") // 目标 / 章节 / 文档\n// ❌ n.node.data.teaching 是 undefined',
    rootMeaning:
      'isRoot / isGoalRoot 只表示「这个节点是不是它自己 goalId 对应目标的根节点」，不是「当前正在做的目标根」。**新目标没有入口文档，rootNodeId 为 null 是正常状态**；parentIds:[] 只表示它是目标下的顶层节点，不代表“已经挂到根”。node.list 的 rootPolicy 会说明这一点；不要为了挂根另建根文档。',
    listShape:
      'node.list() 回 { ok, goalId, goalTitle, rootNodeId, rootPolicy, count, nodes }；doc 节点带 teachingLength / hasTeaching，空正文不用再 get。rootNodeId 为 null 时按目标顶层节点处理，不是错误。',
    createFields: spec.agentDoc.createFields,
    updateFields: spec.agentDoc.updateFields,
    ...(kind === 'file'
      ? {
          viewerMeta:
            'file 节点的 data.viewerMeta 只有：chars（超级文档可见正文字符数，**不是 HTML 长度**）、scenes（课堂幕数）、questions / attempts（试卷题数与作答数）、examKind / level / minutes。没有 sources 字段；写了也会被忽略。files.write 写完 .exam.xml / .lesson.xml / 超级文档 HTML 后系统会自动同步这些值，不要手写。',
        }
      : {}),
    tags: '所有类型通用：可选字符串数组。node.create / node.update({ tags }) 可写；node.update({ tags: [] }) 清除；node.search 可按 tags 搜索。',
  }
}

/** Register the 12 `api.node.*` entries (order is registration order, matching the registry's display order) */
export function registerV4NodeApi(api: Record<string, unknown>, host: V4NodeHost | undefined, log: SandboxCall[]): void {
  if (!host) return
  const state = (): V4GraphSlice => host.slice()

  wrapApi(api, 'node.list', (args) => {
    const f = asRecord(args[0])
    const kind = typeof f.kind === 'string' ? kindOf(f.kind) : null
    const explicitGoal = typeof f.goalId === 'string' && f.goalId.trim() ? f.goalId.trim() : ''
    const goalId = explicitGoal || host.goalId()
    const wantDetached = typeof f.detached === 'boolean' ? f.detached : undefined
    const s = state()
    const goal = goalId ? s.goals.find((g) => g.id === goalId) : undefined
    // When a goalId is explicitly given but not found, cannot return an empty array and leave the caller to guess "goal empty" vs "id misspelled"
    if (explicitGoal && !goal) {
      return { ok: false, error: `目标 ${explicitGoal} 不存在；先 api.node.list() 不带 goalId 看当前目标` }
    }
    const nodes = Object.values(s.nodes)
      .filter((n) => (goalId ? n.goalId === goalId : true))
      .filter((n) => (kind ? n.kind === kind : true))
      .filter((n) => (wantDetached === undefined ? true : isDetached(s, n.id) === wantDetached))
      .map((n) => liteOf(s, n))
    return {
      ok: true,
      goalId: goalId || null,
      goalTitle: goal?.title ?? null,
      rootNodeId: goal?.rootNodeId ?? null,
      rootPolicy: 'goal-workspace: no auto root; null rootNodeId is normal',
      count: nodes.length,
      nodes,
    }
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
    // g / y carry lastIndex state; the search only checks "whether it matches", so strip them uniformly to keep this batch of node results from drifting.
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
    const parents = inEdgesOf(s, id).map((e) => relationOf(s, e.from))
    const children = outEdgesOf(s, id).map((e) => relationOf(s, e.to))
    const view = spec.toAgentView?.(node as never, s)
    return {
      ok: true,
      id: node.id,
      kind: node.kind,
      goalId: node.goalId,
      title: node.title,
      ...(node.tags?.length ? { tags: node.tags } : {}),
      isRoot: isRootOf(s, node),
      isGoalRoot: isRootOf(s, node),
      detached: isDetached(s, node.id),
      data: view ?? node.data,
      parents,
      children,
      path: pathOf(s, node),
      updatedAt: node.updatedAt,
    }
  }, log)

  wrapApi(api, 'node.create', (args) => {
    const input = asRecord(args[0])
    const kind = typeof input.kind === 'string' ? kindOf(input.kind) : null
    if (!kind) return { ok: false, error: 'kind 必须是：' + ALL_NODE_KINDS.join(' / ') }
    if (kind === 'superdoc' || kind === 'classroom') {
      return {
        ok: false,
        error:
          kind === 'superdoc'
            ? '超级文档已改为 files 里的 .html + file 节点。先 api.files.write 写 HTML（含 <meta name="unyra-viewer" content="superdoc">），再 node.create({ kind:"file", data:{ fileKind:"local", url:"@files/superdocs/…", viewer:"superdoc" } })'
            : '课堂已改为 files 里的 .lesson.xml + file 节点。先 api.classroom.xml(course) 拿 XML，api.files.write 落盘，再 node.create({ kind:"file", data:{ fileKind:"local", url:"@files/classrooms/….lesson.xml", viewer:"classroom" } })',
      }
    }
    if (kind === 'exam') {
      return {
        ok: false,
        error:
          '试卷已改为 files 里的 .exam.xml + file 节点。直接 api.exam.create({ title, kind, level, minutes, questions }) 一次落卷；它会把 XML 写在目标 files 下并复用画布上的空试卷壳。',
      }
    }
    const title = asText(input.title).trim()
    const reason = host.guard?.('create', kind, input)
    if (reason) return { ok: false, error: reason }
    const goalId = typeof input.goalId === 'string' && input.goalId.trim() ? input.goalId.trim() : host.goalId()
    if (!goalId) return { ok: false, error: '还没有学习目标，无法建节点' }
    const tags = normalizeTags(input.tags)
    const payload = input as { data?: unknown; parentId?: string }
    const res = createNode(state(), {
      kind,
      title,
      goalId,
      ...(tags.length ? { tags } : {}),
      data: payload.data,
      ...(typeof payload.parentId === 'string' && payload.parentId ? { parentId: payload.parentId } : {}),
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
      placement: parentsOf(res.state, res.node.id).length ? 'attached' : 'goal-top-level',
      parentIds: parentsOf(res.state, res.node.id),
      detached: isDetached(res.state, res.node.id),
      rootPolicy: 'goal-workspace: no auto root',
      ...(res.diagnostics ? { diagnostics: res.diagnostics } : {}),
      ...(res.diagnostics?.length ? { warnings: res.diagnostics } : {}),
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
      ...(res.diagnostics?.length ? { warnings: res.diagnostics } : {}),
    }
  }, log)

  wrapApi(api, 'node.edit', (args) => {
    const id = asText(args[0]).trim()
    if (!id) return { ok: false, error: 'node.edit 要给文档节点 id' }
    const s = state()
    const node = s.nodes[id]
    if (!node) return { ok: false, error: '没有 id 为「' + id + '」的节点（可能刚被删除）' }
    if (node.kind !== 'doc') return { ok: false, error: 'node.edit 只支持 doc 文档节点；其他类型请用 node.update' }
    const input = asRecord(args[1])
    const current = (node.data as { teaching?: unknown }).teaching
    const teaching = typeof current === 'string' ? current : ''
    const applied = applyTeachingEdit(teaching, input)
    if (!applied.ok) return applied
    const reason = host.guard?.('update', node.kind, { data: { teaching: applied.teaching } })
    if (reason) return { ok: false, error: reason }
    const known = host.knownResourceIds?.()
    const res = updateNode(s, id, { data: { teaching: applied.teaching } }, known ? { knownResourceIds: known } : undefined)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    host.afterEdit?.(id, node.kind)
    return {
      ok: true,
      id,
      replaced: applied.replaced,
      teachingLength: applied.teaching.length,
      ...(res.diagnostics ? { diagnostics: res.diagnostics } : {}),
      ...(res.diagnostics?.length ? { warnings: res.diagnostics } : {}),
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
    // Purge real files only after the graph is cleaned up; purgeFile rejects itself when the same URL is still referenced by another file
    if (node.kind === 'file') host.purgeFile(node as NodeRecord<'file'>)
    const detachedChildIds = kids.filter((kid) => isDetached(res.state, kid))
    return { ok: true, deletedId: id, detachedChildIds }
  }, log)

  wrapApi(api, 'node.link', (args) => {
    const fromId = asText(args[0]).trim()
    const toId = asText(args[1]).trim()
    if (!fromId || !toId) return { ok: false, error: 'node.link 要给两个节点 id：node.link(上游id, 下游id)' }
    const s = state()
    const reason = host.guard?.('update', s.nodes[fromId]?.kind ?? 'doc', { fromId, toId })
    if (reason) return { ok: false, error: reason }
    const res = linkNodes(s, fromId, toId)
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
        usage: 'node.help(kind) 看某一种类型的字段与通用拓扑规则；api.node.list({ kind }) 只列这一种；api.node.search(pattern) 按正则搜标题 / 正文 / tags。',
      }
    }
    const kind = kindOf(raw)
    if (!kind) return { ok: false, error: '没有「' + raw + '」这种类型。可用：' + ALL_NODE_KINDS.join(' / ') }
    return { ok: true, ...helpText(kind) }
  }, log)
}



