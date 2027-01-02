/**
 * This file owns: normalized whole-goal export and import (.unr format).
 *
 * ## Contract spec
 * - The export file is binary, with magic prefix `UNR1` (4-byte ASCII: 0x55, 0x4E,
 *   0x52, 0x31);
 * - Byte 5 is the format version (currently 0x01);
 * - The following payload is a standard Gzip-compressed UTF-8 JSON text stream;
 * - Extension `.unr`;
 * - Privacy guarantee: exported data strictly excludes conversation history
 *   (conversations/messages), personal answer records (attempts), user habits and
 *   memory (memory), temp variables (tmp), unsaved drafts (drafts), local absolute
 *   paths (projects/localFiles), personal schedule, and reading check-in footprint
 *   (lastStudiedAt).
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
import { writeUserText } from '../../lib/storage'
import { nodesOf } from '../v4/view'
import { getNode, getNodesByKind, getParent } from '../v4/selectors'
import { toExam } from '../v4/examOps'

/** .unr binary file magic header: ASCII "UNR1" */
export const UNR_MAGIC = new Uint8Array([0x55, 0x4e, 0x52, 0x31])
/** Current goal package format version */
export const UNR_VERSION = 1

/** Normalized goal package JSON structure */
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

/** Gzip compress: Web-standard CompressionStream preferred, Node.js zlib fallback */
export async function gzipCompress(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))
    const buffer = await new Response(stream).arrayBuffer()
    return new Uint8Array(buffer)
  }
  const zlib = await import('node:zlib')
  return new Uint8Array(zlib.gzipSync(bytes))
}

/** Gzip decompress: Web-standard DecompressionStream preferred, Node.js zlib fallback */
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
 * Sanitize and purify the whole goal and its attached teaching content into a
 * share-package data structure. Never includes any conversation record, exam answer
 * history, or personal private data.
 */
export function sanitizeGoalForExport(store: LearnStore, goalId: string): UnrGoalPackage {
  const goal = store.goals.find((g) => g.id === goalId)
  if (!goal) {
    throw new Error(`Goal not found: ${goalId}`)
  }

  // 1. Purify all knowledge nodes under this goal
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
    annotations: (n.annotations ?? []).map((a) => ({
      term: a.term,
      body: a.body,
      kind: a.kind,
      style: a.style ? { ...a.style } : undefined,
      occurrence: a.occurrence,
    })),
    tint: n.tint,
    // Reset state to "to learn", a new learner starts from scratch; clear check-in time and footprint
    status: 'learning',
    lastStudiedAt: undefined,
    origin: n.origin ?? 'ai',
    goalId: n.goalId,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  }))

  // 2. Dependency edges (legacy package semantics: documents connect directly)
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
  const edges = nodeEdges.filter((e) => !!e.from)

  // 3. Exam papers: keep questions, scope, and time limit, but forcibly strip attempts records to protect privacy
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
        ...(q.tags?.length ? { tags: [...q.tags] } : {}),
        options: q.options?.map((opt) => ({ id: opt.id, text: opt.text })),
        answer: q.answer ? [...q.answer] : undefined,
        rubric: q.rubric,
        image: q.image,
        points: q.points,
      })),
      createdAt: e.createdAt,
      attempts: [], // Privacy: answer records are always cleared
    }))

  // 5. Structure diagram (coordinates)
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

  // 6. Detached widget pool (superdocs without a host). Note nodes are deleted; the legacy field keeps an empty array for package-format compatibility.
  const freeSupers = getNodesByKind(store, 'superdoc')
    .filter((n) => n.goalId === goalId && !getParent(store, n.id))
    .map((n) => ({ id: n.id, name: n.title, html: n.data.html, createdAt: n.createdAt, updatedAt: n.updatedAt }))
  const detached = freeSupers.length ? { notes: [], superdocs: freeSupers } : undefined
  // 7. Goal-level persisted methods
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
    exams: exams.length ? exams : undefined,
    structure,
    detached: detached ? JSON.parse(JSON.stringify(detached)) : undefined,
    methods: methods ? JSON.parse(JSON.stringify(methods)) : undefined,
  }
}

/** Pack the sanitized goal package into a binary .unr byte stream */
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

/** Export the whole goal as binary .unr file bytes */
export async function exportGoalToUnr(store: LearnStore, goalId: string): Promise<Uint8Array> {
  const pkg = sanitizeGoalForExport(store, goalId)
  return packUnrPackage(pkg)
}

/** Parse and decompress .unr binary file bytes; strictly validate the header magic and version */
export async function parseUnrPackage(bytes: Uint8Array): Promise<UnrGoalPackage> {
  if (bytes.length < 5) {
    throw new Error('Not a valid Unyra goal package (.unr) file: corrupted or too short')
  }
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== UNR_MAGIC[i]) {
      throw new Error('Not a valid Unyra goal package (.unr) file: file header signature does not match')
    }
  }
  const version = bytes[4]
  if (version !== UNR_VERSION) {
    throw new Error(`Unsupported goal package format version: v${version}`)
  }

  const compressed = bytes.subarray(5)
  const decompressed = await gzipDecompress(compressed)
  const jsonStr = new TextDecoder('utf-8').decode(decompressed)
  const data = JSON.parse(jsonStr) as UnrGoalPackage

  if (!data || data.format !== 'unyra-goal' || !data.goal || typeof data.goal.id !== 'string') {
    throw new Error('Package corrupted or missing required root goal data')
  }
  if (!Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
    throw new Error('Package corrupted: node or edge data is not a valid list')
  }

  // Strictly ensure imported exam answer records are empty, avoiding externally constructed illegal data
  if (Array.isArray(data.exams)) {
    for (const ex of data.exams) {
      ex.attempts = []
    }
  }

  return data
}

/** Generate a unique non-colliding goal title */
export function uniqueGoalTitle(store: LearnStore, base: string): string {
  const trimmed = base.trim() || 'Learning goal'
  const existing = new Set(store.goals.map((g) => g.title?.trim()).filter(Boolean))
  if (!existing.has(trimmed)) return trimmed
  let counter = 1
  let candidate = `${trimmed} (Imported)`
  while (existing.has(candidate)) {
    counter++
    candidate = `${trimmed} (Imported ${counter})`
  }
  return candidate
}

/**
 * Merge and import the parsed goal package into the current LearnStore.
 * On any ID collision, auto-assign brand-new global UUIDs to the goal and its child
 * entities, and sync the mapping relation edges, exam papers, and diagram canvas
 * coordinates, ensuring full isolation without breaking existing data.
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
  // Legacy packages may carry outlines; the id mapping is kept only to digest old edges, no outline nodes are created on import.
  for (const o of pkg.outlines ?? []) newId(o.id)
  for (const e of pkg.exams ?? []) newId(e.id)
  for (const note of pkg.detached?.notes ?? []) newId(note.id)
  for (const s of pkg.detached?.superdocs ?? []) newId(s.id)

  const now = Date.now()
  const newGoal: LearningGoal = {
    id: newGoalId,
    title: uniqueGoalTitle(store, pkg.goal.title || 'Learning goal'),
    rootNodeId: pkg.goal.rootNodeId ? newId(pkg.goal.rootNodeId) : null,
    question: pkg.goal.question ?? '',
    createdAt: now,
    updatedAt: now,
  }

  const nodes: NodeRecord[] = []
  /**
   * Legacy notes in the package all land as file nodes: body written to
   * goals/{goalId}/files/notes/{id}.md; the node still uses the old note's id (mapped via
   * newId), so original edges and grouping relations connect up.
   */
  const importLegacyNote = (note: { id: string; name: string; content?: string; format?: string }) => {
    const id = newId(note.id)
    const ext = note.format === 'typst' ? '.typ' : '.md'
    const fileName = `${id}${ext}`
    const url = `@files/notes/${fileName}`
    void writeUserText(`goals/${newGoalId}/files/notes/${fileName}`, note.content ?? '')
    nodes.push({
      id,
      goalId: newGoalId,
      kind: 'file',
      title: note.name,
      createdAt: now,
      updatedAt: now,
      data: { fileKind: 'local', url, pathBound: true, cachedContent: note.content ?? '' },
    } as NodeRecord)
  }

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
      importLegacyNote(note)
    }
    for (const s of n.superdocs ?? []) {
      nodes.push({
        id: newId(s.id), goalId: newGoalId, kind: 'superdoc', title: s.name,
        createdAt: s.createdAt ?? now, updatedAt: s.updatedAt ?? now, data: { html: s.html },
      })
    }
  }
  for (const e of pkg.exams ?? []) {
    nodes.push({
      id: newId(e.id), goalId: newGoalId, kind: 'exam', title: e.title,
      createdAt: e.createdAt ?? now, updatedAt: now,
      data: { examKind: e.kind, level: e.level, minutes: e.minutes, questions: e.questions, attempts: [] },
    })
  }
  for (const note of pkg.detached?.notes ?? []) {
    importLegacyNote(note)
  }
  for (const s of pkg.detached?.superdocs ?? []) {
    nodes.push({
      id: newId(s.id), goalId: newGoalId, kind: 'superdoc', title: s.name,
      createdAt: s.createdAt ?? now, updatedAt: s.updatedAt ?? now, data: { html: s.html },
    })
  }

  const known = new Set(nodes.map((n) => n.id))
  const edges: NodeEdge[] = (pkg.edges ?? [])
    .map((e) => ({
      from: newId(e.from.replace(/^[oe]:/, '')),
      to: newId(e.to.replace(/^[oe]:/, '')),
      createdAt: e.createdAt ?? now,
    }))
    .filter((e) => known.has(e.from) && known.has(e.to))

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
/** Save the .unr file: pop the native dialog on Electron desktop, trigger a binary download automatically in the Web env */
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
        title: 'Export goal',
        filters: [{ name: 'Unyra Goal Package (*.unr)', extensions: ['unr'] }],
      })
      return res
    } catch (err) {
      console.warn('[unr] native.saveBinary error, falling back to download:', err)
    }
  }

  // Web or fallback environment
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
    return { ok: false, error: err instanceof Error ? err.message : 'Download failed' }
  }
}

/** Bring up the native file picker to choose a .unr file */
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





