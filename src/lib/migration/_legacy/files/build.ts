// @ts-nocheck
/** What this file owns: memory → disk — flattening the whole study data into 'relative path → file content' (buildDocs), and the landing path of one node's file under the data root (nodeDocPath). */

/* ---------- Memory → disk ---------- */

import type { DependencyEdge, DocKind, KnowledgeNode, LearnStore } from '../types'
import type { Exam } from '../exam'
import { DOCS_DIR, MANIFEST_FILE, STATIC_DIR, nodeLayout } from '../layout'
import { sanitizeSegment } from '../segments'
const manifestText = (resources: unknown): string =>
  JSON.stringify({ version: 1, resources }, null, 2) + '\n'
import { CHAT_VERSION, TMP_VERSION, jsonText, tmpText } from './meta'
import { NODE_FILE_SUFFIX, NODE_FILE_VERSION, partsOfNode, type NodeFile } from './nodeFile'
import { yieldToMain } from '../../../yieldToMain'

/**
 * The **whole file text** last serialized from one node (see the reuse check in
 * buildDocs).
 *
 * Why it can be reused: `JSON.stringify` is the most expensive part of flattening
 * the whole thing, and in one save the vast majority of nodes didn't change a word.
 * The credentials are the **node object itself + the three store-level arrays it
 * derives from**: stores are immutable (graph ops always return a new store, arrays
 * are swapped not mutated in place); if all four match, every field of this file
 * matches and the JSON text is byte-identical.
 *
 * Note the difference from the old version: the old one cached a small meta.json (the
 * body was in a separate .md and the string was taken directly); after merging into a
 * single file, **the body is cached too** — a cache hit directly decides whether
 * 'this save must re-serialize a whole body', so it matters more than before; don't
 * delete it.
 */
interface NodeFileCacheEntry {
  node: LearnStore['nodes'][number]
  edges: LearnStore['edges']
  exams: LearnStore['exams']
  goals: LearnStore['goals']
  text: string
}

let nodeFileCache = new Map<string, NodeFileCacheEntry>()

/** Credentials all match ⇒ the previous file text can be reused verbatim (rationale in NodeFileCacheEntry) */
function cacheReusable(
  cached: NodeFileCacheEntry | undefined,
  node: NodeFileCacheEntry['node'],
  store: LearnStore,
): cached is NodeFileCacheEntry {
  return (
    !!cached &&
    cached.node === node &&
    cached.edges === store.edges &&
    cached.exams === store.exams &&
    cached.goals === store.goals
  )
}

/**
 * Flatten the whole study data into 'relative path → file content'.
 *
 * Paths are **relative to the user root** and must start with `docs/` — read
 * (parseDocs), write (store's userRel), and diff (diffDocs) share one set of paths;
 * missing one prefix level means 'writes in, can't read back'.
 *
 * It's a **generator**: after each node is processed it `yield`s, and the caller
 * decides whether to actually yield the main thread (see buildDocs / buildDocsChunked
 * below).
 */
function writeGoalFiles(goal: LearnStore['goals'][number], store: LearnStore, files: Map<string, string>, byId: Map<string, KnowledgeNode>): void {
  const root = goal.rootNodeId ? byId.get(goal.rootNodeId) : undefined
  const goalSeg = sanitizeSegment(root?.title || goal.title || goal.question || 'Untitled goal')
  const path = `${DOCS_DIR}/${goalSeg}`

  files.set(
    `${path}/goal.json`,
    jsonText({
      version: 1,
      id: goal.id,
      title: goal.title || goal.question,
      question: goal.question,
      rootNodeId: goal.rootNodeId || '',
      createdAt: goal.createdAt,
      updatedAt: goal.updatedAt,
    }),
  )

  const conversations = store.conversations.filter((c) => c.goalId === goal.id)
  files.set(`${path}/chat.json`, jsonText({ version: CHAT_VERSION, conversations }))

  const resources = store.resources?.[goal.id] ?? []
  if (resources.length) {
    files.set(`${path}/${STATIC_DIR}/${MANIFEST_FILE}`, manifestText(resources))
  }

  const workMemory = store.memory?.work?.[goal.id] ?? []
  if (workMemory.length) {
    files.set(`${path}/mind.json`, jsonText({ version: 2, work: workMemory }))
  }

  const methods = store.methods?.[goal.id] ?? []
  if (methods.length) {
    files.set(`${path}/method.json`, jsonText({ version: 1, methods }))
  }

  const goalWorkflows = store.workflows?.byGoal?.[goal.id] ?? []
  if (goalWorkflows.length) {
    files.set(`${path}/workflow.json`, jsonText({ version: 1, workflows: goalWorkflows }))
  }

  const structure = store.structure?.[goal.id]
  if (structure && Object.keys(structure.positions).length) {
    files.set(`${path}/structure.json`, jsonText(structure))
  }

  const goalDetached = store.detached?.[goal.id]
  if (goalDetached && (goalDetached.notes.length || goalDetached.superdocs.length)) {
    files.set(`${path}/detached.json`, jsonText({ version: 1, notes: goalDetached.notes, superdocs: goalDetached.superdocs }))
  }

  const knowledge = store.knowledge?.[goal.id] ?? []
  if (knowledge.length) {
    files.set(`${path}/knowledge.json`, jsonText({ version: 1, items: knowledge }))
  }

  const freeOutlines = (store.outlines ?? []).filter((o) => o.goalId === goal.id)
  const freeOutlineIds = new Set(freeOutlines.map((o) => o.id))
  const goalDocIds = new Set(store.nodes.filter((n) => n.goalId === goal.id).map((n) => n.id))
  const freeEdges = store.edges.filter((e) => {
    if (!e.from.startsWith('o:')) return false
    const raw = e.from.slice(2)
    return freeOutlineIds.has(raw) || goalDocIds.has(raw)
  })
  if (freeOutlines.length || freeEdges.length) {
    files.set(
      `${path}/outlines.json`,
      jsonText({
        version: 1,
        outlines: freeOutlines,
        edges: freeEdges.map((e) => ({ from: e.from, to: e.to, createdAt: e.createdAt, ...(e.portKey ? { portKey: e.portKey } : {}) })),
      }),
    )
  }

  const goalVideoNodes = (store.videoNodes ?? []).filter((v) => v.goalId === goal.id)
  const goalVideoNodeIds = new Set(goalVideoNodes.map((v) => v.id))
  const videoEdges = store.edges.filter((e) => goalVideoNodeIds.has(e.from))
  if (goalVideoNodes.length || videoEdges.length) {
    files.set(
      `${path}/video-nodes.json`,
      jsonText({
        version: 1,
        nodes: goalVideoNodes,
        edges: videoEdges.map((e) => ({
          from: e.from,
          to: e.to,
          createdAt: e.createdAt,
          ...(e.portKey ? { portKey: e.portKey } : {}),
        })),
      }),
    )
  }

  /*
   * Project nodes (target × real-path authorization declaration): entities are
   * persisted separately in projects.json. Mount edges (from doc to project) aren't
   * stored here — from is the doc, which travels with that doc's node file (unlike
   * video nodes: a video's edge from is the video itself, with no node file to mount
   * on, so it must be collected separately).
   */
  const goalProjects = (store.projects ?? []).filter((p) => p.goalId === goal.id)
  if (goalProjects.length) {
    files.set(`${path}/projects.json`, jsonText({ version: 1, projects: goalProjects }))
  }

  const goalFileNodes = (store.fileNodes ?? []).filter((f) => f.goalId === goal.id)
  const goalFileNodeIds = new Set(goalFileNodes.map((f) => f.id))
  const fileEdges = store.edges.filter((e) => goalFileNodeIds.has(e.from) || goalFileNodeIds.has(e.to))
  if (goalFileNodes.length || fileEdges.length) {
    files.set(
      `${path}/file-nodes.json`,
      jsonText({
        version: 1,
        nodes: goalFileNodes,
        edges: fileEdges.map((e) => ({
          from: e.from,
          to: e.to,
          createdAt: e.createdAt,
          ...(e.portKey ? { portKey: e.portKey } : {}),
        })),
      }),
    )
  }

  const goalClassrooms = (store.classrooms ?? []).filter((c) => c.goalId === goal.id)
  const goalClassroomIds = new Set(goalClassrooms.map((c) => c.id))
  const classroomEdges = store.edges.filter((e) => goalClassroomIds.has(e.from) || goalClassroomIds.has(e.to))
  if (goalClassrooms.length || classroomEdges.length) {
    files.set(
      `${path}/classrooms.json`,
      jsonText({
        version: 1,
        classrooms: goalClassrooms,
        edges: classroomEdges.map((e) => ({
          from: e.from,
          to: e.to,
          createdAt: e.createdAt,
          ...(e.portKey ? { portKey: e.portKey } : {}),
        })),
      }),
    )
  }
}

function* buildDocsSteps(store: LearnStore): Generator<void, Map<string, string>, void> {
  const files = new Map<string, string>()
  const byId = new Map(store.nodes.map((n) => [n.id, n]))

  // Group dependency edges by source: write into their own node files
  const deps = new Map<string, DependencyEdge[]>()
  for (const e of store.edges) {
    const dl = deps.get(e.from)
    if (dl) dl.push(e)
    else deps.set(e.from, [e])
  }

  /** Test records grouped by node, targets looked up by id: both are done once outside the per-node loop */
  const examsOf = new Map<string, Exam[]>()
  for (const e of store.exams) {
    const list = examsOf.get(e.nodeId)
    if (list) list.push(e)
    else examsOf.set(e.nodeId, [e])
  }
  const goalById = new Map<string, LearnStore['goals'][number]>()
  for (const g of store.goals) if (!goalById.has(g.id)) goalById.set(g.id, g)

  /** File text still reused this round; the whole set is swapped in after the loop (see NodeFileCacheEntry) */
  const nextCache = new Map<string, NodeFileCacheEntry>()

  for (const goal of store.goals) {
    writeGoalFiles(goal, store, files, byId)
  }

  for (const [id, { dir, base }] of nodeLayout(store)) {
    const node = byId.get(id)
    if (!node) continue
    const goal = goalById.get(node.goalId)
    const path = [DOCS_DIR, ...dir].join('/')

    const cached = nodeFileCache.get(id)
    let text: string
    if (cacheReusable(cached, node, store)) {
      text = cached.text
      nextCache.set(id, cached)
    } else {
      const file: NodeFile = {
        version: NODE_FILE_VERSION,
        id: node.id,
        type: 'doc',
        title: node.title,
        key: node.key,
        description: node.description,
        status: node.status,
        origin: node.origin,
        createdAt: node.createdAt,
        updatedAt: node.updatedAt,
        annotations: node.annotations,
        ...(node.notepads && node.notepads.length > 0 ? { notepads: node.notepads } : {}),
        ...(node.aiqaChats && Object.keys(node.aiqaChats).length > 0 ? { aiqaChats: node.aiqaChats } : {}),
        ...(node.lastStudiedAt !== undefined ? { lastStudiedAt: node.lastStudiedAt } : {}),
        ...(node.tint !== undefined ? { tint: node.tint } : {}),
        dependencies: (deps.get(node.id) ?? []).map((e) => ({ to: e.to, createdAt: e.createdAt, ...(e.portKey ? { portKey: e.portKey } : {}) })),
        parts: partsOfNode(node, examsOf.get(node.id) ?? []),
        // Target info is written only in the root node's file: one document per target, and the root node is that document
        ...(goal && id === goal.rootNodeId
          ? {
              goal: {
                id: goal.id,
                question: goal.question,
                createdAt: goal.createdAt,
                updatedAt: goal.updatedAt,
              },
            }
          : {}),
      }
      text = jsonText(file)
      nextCache.set(id, {
        node,
        edges: store.edges,
        exams: store.exams,
        goals: store.goals,
        text,
      })
    }
    files.set(`${path}/${base}${NODE_FILE_SUFFIX}`, text)

    /**
     * Target-level ledgers live in the **target directory** (one context per target). The
     * target directory is also the root node's directory, so the criterion is 'is this
     * node the root', not 'does this node have chat'.
     */


    /**
     * Temp variables (Agent's large intermediate data) are still **one file per node**:
     * it isn't node content; it's disposable draft, and stuffing it into a node file would
     * make every save rewrite a big pile of unrelated data.
     */
    const tmp = tmpText(store.tmp?.[node.id])
    if (tmp) files.set(`${path}/tmp.json`, tmp)

    yield
  }

  // Fallback for exams whose node didn't match (written to root-level exams/{id}.json)
  const placedExamIds = new Set<string>()
  for (const node of store.nodes) {
    for (const exam of examsOf.get(node.id) ?? []) placedExamIds.add(exam.id)
  }
  for (const exam of store.exams) {
    if (!placedExamIds.has(exam.id)) files.set(`exams/${exam.id}.json`, jsonText(exam))
  }

  // Swap the whole set in: nodes not visited this round (deleted, unreadable) naturally drop out of the cache
  nodeFileCache = nextCache
  return files
}

/** Synchronous flatten: run through once without yielding the main thread */
export function buildDocs(store: LearnStore): Map<string, string> {
  const steps = buildDocsSteps(store)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

/** In one flatten, max continuous run time between slices (ms) */
const SLICE_BUDGET_MS = 6

/** When there are few nodes, slicing itself costs more than the work; go straight down the synchronous path to avoid a pointless yield. */
const SMALL_STORE_MAX_NODES = 3

/**
 * Chunked flatten: each chunk runs at most `budgetMs` continuously, with `await
 * yieldToMain()` between chunks.
 *
 * Why it's still needed: after merging into a single file, **one node's serialized
 * size grew** (the body is in there too), so a whole flatten is more likely to hold
 * the main thread at once; chunking is more necessary than in the old version.
 */
export async function buildDocsChunked(store: LearnStore, budgetMs = SLICE_BUDGET_MS): Promise<Map<string, string>> {
  if (store.nodes.length <= SMALL_STORE_MAX_NODES) return buildDocs(store)

  const steps = buildDocsSteps(store)
  let sliceStart = performance.now()
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
    if (performance.now() - sliceStart >= budgetMs) {
      await yieldToMain()
      sliceStart = performance.now()
    }
  }
}

/**
 * One node's relative path under the data root; null when the node isn't in any
 * target.
 *
 * **After the merge, all content points to the same file** (body / outline / notes /
 * exams / superdoc are all inside), so `target` is only used for one existence check
 * (does the referenced note still exist) and no longer affects the path. Callers
 * (open in the explorer, chip reverse lookup) therefore all land on this `.node.json`
 * — the direct cost of the merged landing point; readability is covered by 'export
 * md'.
 */
export function nodeDocPath(
  store: LearnStore,
  nodeId: string,
  target: { kind: DocKind | 'outline' | 'super'; note?: string; name?: string } = { kind: 'teaching' },
): string | null {
  const entry = nodeLayout(store).get(nodeId)
  if (!entry) return null
  const node = store.nodes.find((n) => n.id === nodeId)
  if (!node) return null
  if (target.kind === 'note') {
    const name = target.note ?? ''
    if (!name || !node.notes.some((n) => n.name === name)) return null
  }
  return [DOCS_DIR, ...entry.dir, `${entry.base}${NODE_FILE_SUFFIX}`].join('/')
}

/** One node's temp-variable file (Agent's intermediate data), in the same directory as the node file */
export function nodeTmpPath(store: LearnStore, nodeId: string): string | null {
  const entry = nodeLayout(store).get(nodeId)
  if (!entry) return null
  return [DOCS_DIR, ...entry.dir, 'tmp.json'].join('/')
}

/** Temp variable version number: used by tmpText when persisting (kept as an exit for places that need to compose their own) */
export { TMP_VERSION }




