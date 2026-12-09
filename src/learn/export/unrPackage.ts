/**
 * 本文件负责：归一总目标导出与导入（.unr 格式）。
 *
 * ## 契约规范
 * - 导出文件为二进制文件，魔数前缀为 `UNR1` (4 字节 ASCII: 0x55, 0x4E, 0x52, 0x31)；
 * - 第 5 字节为格式版本号 (当前为 0x01)；
 * - 后续负载为经过标准 Gzip 压缩的 UTF-8 JSON 文本流；
 * - 扩展名为 `.unr`；
 * - 隐私安全保证：导出的数据严格排除会话历史 (conversations/messages)、个人作答记录 (attempts)、
 *   用户习惯与记忆 (memory)、临时变量 (tmp)、未保存草稿 (drafts)、本地绝对路径 (projects/localFiles)、
 *   个人排程 (schedule) 以及阅读打卡足迹 (lastStudiedAt)。
 */

import type { NodeEdge, NodeRecord } from '../v4/types'
import type {
  KnowledgeNode,
  LearningGoal,
  LearnStore,
  MethodEntry,
} from '../types'
import type { DependencyEdge, DetachedPool, OutlineEntity } from './unrTypes'
import type { Exam } from '../exam'
import type { CardPos, StructureMap } from '../structure'
import { fileBaseName } from '../../lib/exportDoc'
import { isElectron, native } from '../../lib/native'
import { nodesOf } from '../v4/view'
import { getNode, getNodesByKind, getParent } from '../v4/selectors'
import { toExam } from '../v4/examOps'

/** .unr 二进制文件魔数头：ASCII "UNR1" */
export const UNR_MAGIC = new Uint8Array([0x55, 0x4e, 0x52, 0x31])
/** 当前目标包格式版本号 */
export const UNR_VERSION = 1

/** 归一目标包 JSON 结构体 */
export interface UnrGoalPackage {
  format: 'unyra-goal'
  version: 1
  exportedAt: number
  generator: string
  goal: LearningGoal
  nodes: KnowledgeNode[]
  edges: DependencyEdge[]
  outlines?: OutlineEntity[]
  exams?: Exam[]
  structure?: StructureMap
  detached?: DetachedPool
  methods?: MethodEntry[]
}

/** Gzip 压缩：优先使用 Web 标准 CompressionStream，回退到 Node.js zlib */
export async function gzipCompress(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))
    const buffer = await new Response(stream).arrayBuffer()
    return new Uint8Array(buffer)
  }
  const zlib = await import('node:zlib')
  return new Uint8Array(zlib.gzipSync(bytes))
}

/** Gzip 解压：优先使用 Web 标准 DecompressionStream，回退到 Node.js zlib */
export async function gzipDecompress(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
    const buffer = await new Response(stream).arrayBuffer()
    return new Uint8Array(buffer)
  }
  const zlib = await import('node:zlib')
  return new Uint8Array(zlib.gunzipSync(bytes))
}

/**
 * 将总目标及其关联的教学内容脱敏净化为分享包数据结构。
 * 绝不包含任何对话记录、考试作答历史或个人隐私数据。
 */
export function sanitizeGoalForExport(store: LearnStore, goalId: string): UnrGoalPackage {
  const goal = store.goals.find((g) => g.id === goalId)
  if (!goal) {
    throw new Error(`目标不存在: ${goalId}`)
  }

  // 1. 净化该目标下的所有知识节点
  const nodes = nodesOf(store).filter((n) => n.goalId === goalId && getNode(store, n.id)?.kind === 'doc')
  const sanitizedNodes: KnowledgeNode[] = nodes.map((n) => ({
    id: n.id,
    title: n.title,
    key: n.key,
    description: n.description,
    docs: { teaching: n.docs?.teaching ?? '' },
    notes: (n.notes ?? []).map((note) => ({
      id: note.id,
      name: note.name,
      content: note.content,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    })),
    superdocs: (n.superdocs ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      html: s.html,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    })),
    outline: n.outline
      ? {
          intro: n.outline.intro ?? '',
          children: (n.outline.children ?? []).map((c) => ({
            key: c.key,
            title: c.title,
            summary: c.summary,
          })),
          updatedAt: n.outline.updatedAt ?? Date.now(),
        }
      : undefined,
    annotations: (n.annotations ?? []).map((a) => ({
      term: a.term,
      body: a.body,
      kind: a.kind,
      style: a.style ? { ...a.style } : undefined,
      occurrence: a.occurrence,
    })),
    tint: n.tint,
    // 状态重置为待学习，新学习者从头开始；清除打卡时间与足迹
    status: 'learning',
    lastStudiedAt: undefined,
    origin: n.origin ?? 'ai',
    goalId: n.goalId,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  }))

  // 2. 游离大纲（没有宿主文档的大纲节点）
  const outlines: OutlineEntity[] = getNodesByKind(store, 'outline')
    .filter((o) => o.goalId === goalId)
    .filter((o) => {
      const host = getParent(store, o.id)
      return !host || o.id !== `o:${host.id}`
    })
    .map((o) => ({
      id: o.id.startsWith('o:') ? o.id.slice(2) : o.id,
      goalId: o.goalId,
      title: o.title,
      intro: o.data.intro,
      children: o.data.children.map((c) => ({ key: c.key, title: c.title, summary: c.summary })),
      ...(o.data.guide ? { guide: o.data.guide } : {}),
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    }))

  // 3. 依赖边（旧包语义：文档之间直连、游离大纲挂在最近的文档祖先上）
  const docAncestorOf = (id: string): string | null => {
    let cur = getParent(store, id)
    while (cur) {
      if (cur.kind === 'doc') return cur.id
      cur = getParent(store, cur.id)
    }
    return null
  }
  const rootDoc = store.goals.find((g) => g.id === goalId)?.rootNodeId ?? null
  const nodeEdges = nodes
    .filter((n) => n.id !== rootDoc)
    .map((n) => ({
      from: docAncestorOf(n.id) ?? rootDoc ?? n.id,
      to: n.id,
      createdAt: n.createdAt,
      portKey: undefined,
    }))
  const outlineEdges = outlines.map((o) => ({
    from: docAncestorOf('o:' + o.id) ?? rootDoc ?? '',
    to: 'o:' + o.id,
    createdAt: o.createdAt,
    portKey: undefined,
  }))
  const edges = [...nodeEdges, ...outlineEdges].filter((e) => !!e.from)

  // 4. 试卷：保留题目、考查范围与时限，但强制剔除 attempts 作答记录以保护隐私
  const exams = getNodesByKind(store, 'exam')
    .map((r) => toExam(store, r))
    .filter((e) => e.goalId === goalId || nodes.some((n) => n.id === e.nodeId))
    .map((e) => ({
      id: e.id,
      nodeId: e.nodeId,
      goalId: e.goalId,
      title: e.title,
      kind: e.kind,
      level: e.level,
      minutes: e.minutes,
      questions: e.questions.map((q) => ({
        id: q.id,
        type: q.type,
        stem: q.stem,
        options: q.options?.map((opt) => ({ id: opt.id, text: opt.text })),
        answer: q.answer ? [...q.answer] : undefined,
        rubric: q.rubric,
        image: q.image,
        points: q.points,
      })),
      createdAt: e.createdAt,
      attempts: [], // 隐私安全：作答记录一律清空
    }))

  // 5. 结构图（坐标）
  const rawStructure = store.structure?.[goalId]
  let structure: StructureMap | undefined
  if (rawStructure) {
    const validKeys = new Set<string>(Object.values(store.nodes).filter((n) => n.goalId === goalId).map((n) => n.id))
    const positions: Record<string, CardPos> = {}
    for (const [k, pos] of Object.entries(rawStructure.positions ?? {})) {
      const id = k.replace(/^[oe]:/, '')
      if (validKeys.has(id)) {
        const card = pos as CardPos
        positions[id] = { x: card.x, y: card.y, note: card.note }
      }
    }
    structure = {
      version: 2,
      positions,
      edgeStyle: rawStructure.edgeStyle,
      ...(rawStructure.layoutMode ? { layoutMode: rawStructure.layoutMode } : {}),
    }
  }

  // 6. 游离挂件池（无宿主的笔记 / 超级文档）
  const freeNotes = getNodesByKind(store, 'note')
    .filter((n) => n.goalId === goalId && !getParent(store, n.id))
    .map((n) => ({
      id: n.id,
      name: n.title,
      content: n.data.content,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    }))
  const freeSupers = getNodesByKind(store, 'superdoc')
    .filter((n) => n.goalId === goalId && !getParent(store, n.id))
    .map((n) => ({ id: n.id, name: n.title, html: n.data.html, createdAt: n.createdAt, updatedAt: n.updatedAt }))
  const detached = freeNotes.length || freeSupers.length ? { notes: freeNotes, superdocs: freeSupers } : undefined
  // 7. 目标级持久化方法
  const methods = store.methods?.[goalId]

  return {
    format: 'unyra-goal',
    version: 1,
    exportedAt: Date.now(),
    generator: 'Unyra',
    goal: {
      id: goal.id,
      title: goal.title,
      rootNodeId: goal.rootNodeId,
      question: goal.question,
      createdAt: goal.createdAt,
      updatedAt: goal.updatedAt,
    },
    nodes: sanitizedNodes,
    edges,
    outlines: outlines.length ? outlines : undefined,
    exams: exams.length ? exams : undefined,
    structure,
    detached: detached ? JSON.parse(JSON.stringify(detached)) : undefined,
    methods: methods ? JSON.parse(JSON.stringify(methods)) : undefined,
  }
}

/** 将脱敏后的目标包打包为二进制 .unr 字节流 */
export async function packUnrPackage(pkg: UnrGoalPackage): Promise<Uint8Array> {
  const jsonStr = JSON.stringify(pkg)
  const jsonBytes = new TextEncoder().encode(jsonStr)
  const compressed = await gzipCompress(jsonBytes)

  const out = new Uint8Array(5 + compressed.length)
  out.set(UNR_MAGIC, 0)
  out[4] = UNR_VERSION
  out.set(compressed, 5)
  return out
}

/** 将总目标导出为二进制 .unr 文件字节 */
export async function exportGoalToUnr(store: LearnStore, goalId: string): Promise<Uint8Array> {
  const pkg = sanitizeGoalForExport(store, goalId)
  return packUnrPackage(pkg)
}

/** 解析并解压 .unr 二进制文件字节，严格校验头部魔数与版本 */
export async function parseUnrPackage(bytes: Uint8Array): Promise<UnrGoalPackage> {
  if (bytes.length < 5) {
    throw new Error('不是有效的归一目标包 (.unr) 文件：文件损坏或过短')
  }
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== UNR_MAGIC[i]) {
      throw new Error('不是有效的归一目标包 (.unr) 文件：文件头标识不匹配')
    }
  }
  const version = bytes[4]
  if (version !== UNR_VERSION) {
    throw new Error(`不支持的目标包格式版本: v${version}`)
  }

  const compressed = bytes.subarray(5)
  const decompressed = await gzipDecompress(compressed)
  const jsonStr = new TextDecoder('utf-8').decode(decompressed)
  const data = JSON.parse(jsonStr) as UnrGoalPackage

  if (!data || data.format !== 'unyra-goal' || !data.goal || typeof data.goal.id !== 'string') {
    throw new Error('目标包损坏或缺少必要的根目标数据')
  }
  if (!Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
    throw new Error('目标包损坏：节点或边数据不是合法列表')
  }

  // 严格确保导入的试卷作答记录为空，避免外部构造非法数据
  if (Array.isArray(data.exams)) {
    for (const ex of data.exams) {
      ex.attempts = []
    }
  }

  return data
}

/** 生成唯一不重名的目标标题 */
export function uniqueGoalTitle(store: LearnStore, base: string): string {
  const trimmed = base.trim() || '学习目标'
  const existing = new Set(store.goals.map((g) => g.title?.trim()).filter(Boolean))
  if (!existing.has(trimmed)) return trimmed
  let counter = 1
  let candidate = `${trimmed} (导入)`
  while (existing.has(candidate)) {
    counter++
    candidate = `${trimmed} (导入 ${counter})`
  }
  return candidate
}

/**
 * 将解析出的目标包合并导入进当前 LearnStore。
 * 当检测到任何 ID 冲突时，自动为目标及其子实体分配全局全新 UUID，
 * 并同步映射关系边、大纲、试卷与结构图画布坐标，确保完全隔离且不破坏现有数据。
 */
export function importGoalFromPackage(
  store: LearnStore,
  pkg: UnrGoalPackage,
): { store: LearnStore; goal: LearningGoal } {
  const ids = new Set(Object.keys(store.nodes))
  const needsRemap =
    store.goals.some((g) => g.id === pkg.goal.id) ||
    (pkg.nodes ?? []).some((n) => ids.has(n.id)) ||
    (pkg.outlines ?? []).some((o) => ids.has(o.id)) ||
    (pkg.exams ?? []).some((e) => ids.has(e.id))

  const map = new Map<string, string>()
  const newId = (old: string) => {
    const hit = map.get(old)
    if (hit) return hit
    const id = needsRemap ? crypto.randomUUID() : old
    map.set(old, id)
    return id
  }
  const newGoalId = newId(pkg.goal.id)
  for (const n of pkg.nodes ?? []) {
    newId(n.id)
    for (const note of n.notes ?? []) newId(note.id)
    for (const s of n.superdocs ?? []) newId(s.id)
  }
  for (const o of pkg.outlines ?? []) newId(o.id)
  for (const e of pkg.exams ?? []) newId(e.id)
  for (const note of pkg.detached?.notes ?? []) newId(note.id)
  for (const s of pkg.detached?.superdocs ?? []) newId(s.id)

  const now = Date.now()
  const newGoal: LearningGoal = {
    id: newGoalId,
    title: uniqueGoalTitle(store, pkg.goal.title || '学习目标'),
    rootNodeId: pkg.goal.rootNodeId ? newId(pkg.goal.rootNodeId) : null,
    question: pkg.goal.question ?? '',
    createdAt: now,
    updatedAt: now,
  }

  const nodes: NodeRecord[] = []
  for (const n of pkg.nodes ?? []) {
    nodes.push({
      id: newId(n.id), goalId: newGoalId, kind: 'doc', title: n.title,
      createdAt: n.createdAt ?? now, updatedAt: n.updatedAt ?? now,
      legacyKey: n.key,
      data: {
        teaching: n.docs?.teaching ?? '', description: n.description ?? '',
        status: 'learning', annotations: n.annotations ?? [],
        notepads: n.notepads, aiqaChats: n.aiqaChats, origin: 'ai',
      },
    } as NodeRecord)
    for (const note of n.notes ?? []) {
      nodes.push({
        id: newId(note.id), goalId: newGoalId, kind: 'note', title: note.name,
        createdAt: now, updatedAt: now,
        data: { content: note.content, format: note.format, summary: note.summary },
      })
    }
    for (const s of n.superdocs ?? []) {
      nodes.push({
        id: newId(s.id), goalId: newGoalId, kind: 'superdoc', title: s.name,
        createdAt: s.createdAt ?? now, updatedAt: s.updatedAt ?? now, data: { html: s.html },
      })
    }
  }
  for (const o of pkg.outlines ?? []) {
    nodes.push({
      id: newId(o.id), goalId: newGoalId, kind: 'outline', title: o.title,
      createdAt: o.createdAt ?? now, updatedAt: o.updatedAt ?? now,
      data: { intro: o.intro ?? '', children: o.children ?? [], guide: o.guide },
    })
  }
  for (const e of pkg.exams ?? []) {
    nodes.push({
      id: newId(e.id), goalId: newGoalId, kind: 'exam', title: e.title,
      createdAt: e.createdAt ?? now, updatedAt: now,
      data: { examKind: e.kind, level: e.level, minutes: e.minutes, questions: e.questions, attempts: [] },
    })
  }
  for (const note of pkg.detached?.notes ?? []) {
    nodes.push({
      id: newId(note.id), goalId: newGoalId, kind: 'note', title: note.name,
      createdAt: now, updatedAt: now,
      data: { content: note.content, format: note.format, summary: note.summary },
    })
  }
  for (const s of pkg.detached?.superdocs ?? []) {
    nodes.push({
      id: newId(s.id), goalId: newGoalId, kind: 'superdoc', title: s.name,
      createdAt: s.createdAt ?? now, updatedAt: s.updatedAt ?? now, data: { html: s.html },
    })
  }

  const edges: NodeEdge[] = (pkg.edges ?? []).map((e) => ({
    from: newId(e.from.replace(/^[oe]:/, '')),
    to: newId(e.to.replace(/^[oe]:/, '')),
    slot: e.portKey,
    createdAt: e.createdAt ?? now,
  }))

  const positions: Record<string, CardPos> = {}
  for (const [k, pos] of Object.entries(pkg.structure?.positions ?? {})) {
    const card = pos as CardPos
    positions[newId(k.replace(/^[oe]:/, ''))] = { x: card.x, y: card.y, note: card.note }
  }
  const newStructure: StructureMap = {
    version: 2,
    positions,
    edgeStyle: pkg.structure?.edgeStyle,
    ...(pkg.structure?.layoutMode ? { layoutMode: pkg.structure.layoutMode } : {}),
  }

  const mapNodes = new Map(nodes.map((n) => [n.id, n]))
  const nextStore: LearnStore = {
    ...store,
    goals: [...store.goals, newGoal],
    nodes: { ...store.nodes, ...Object.fromEntries(mapNodes) },
    edges: [...store.edges, ...edges],
    structure: { ...(store.structure ?? {}), [newGoalId]: newStructure },
    methods: pkg.methods ? { ...(store.methods ?? {}), [newGoalId]: pkg.methods } : store.methods,
    activeGoalId: newGoalId,
    activeNodeId: newGoal.rootNodeId,
  }
  return { store: nextStore, goal: newGoal }
}
/** 保存 .unr 文件：在 Electron 桌面端弹出原生对话框，在 Web 环境下自动触发二进制下载 */
export async function saveUnrFile(
  bytes: Uint8Array,
  suggestedName: string,
): Promise<{ ok: boolean; canceled?: boolean; path?: string; error?: string }> {
  const safeName = fileBaseName(suggestedName.replace(/\.unr$/i, '')) + '.unr'
  if (isElectron()) {
    try {
      const res = await native().saveBinary({
        suggestedName: safeName,
        data: bytes,
        title: '导出目标',
        filters: [{ name: 'Unyra Goal Package (*.unr)', extensions: ['unr'] }],
      })
      return res
    } catch (err) {
      console.warn('[unr] native.saveBinary error, falling back to download:', err)
    }
  }

  // Web 或回退环境
  try {
    const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = safeName
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '下载失败' }
  }
}

/** 调起原生文件选择器挑选 .unr 文件 */
export function pickUnrFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.unr'
    input.style.display = 'none'
    document.body.appendChild(input)

    let resolved = false
    const finish = (file: File | null) => {
      if (resolved) return
      resolved = true
      input.remove()
      resolve(file)
    }

    input.onchange = () => {
      const file = input.files?.[0] ?? null
      finish(file)
    }
    input.oncancel = () => finish(null)

    window.addEventListener(
      'focus',
      () => {
        setTimeout(() => {
          if (!resolved && (!input.files || input.files.length === 0)) {
            finish(null)
          }
        }, 800)
      },
      { once: true },
    )

    input.click()
  })
}





