// @ts-nocheck
/** What this file owns: disk → memory — restore the read file collection into learning data (parseDocs), and how a node's notes merge back into one list (readNotes, serves the old layout only). */

/* ---------- Disk → memory ---------- */

import type { Conversation } from '../../agent/types'
import { migrateConversation } from '../compact'
import type { Exam } from '../exam'
import type {
  DetachedPool,
  GoalKnowledgeItem,
  LearnStore,
  MemoryItem,
  MethodEntry,
  NoteFile,
  SuperDocFile,
  TmpEntry,
  WorkflowEntry,
} from '../types'
const normalizeLearnStore = (v: any) => v
import type { StaticResource } from '../static/types'
const parseManifest = (raw: any): any[] => { try { const v = typeof raw === 'string' ? JSON.parse(raw) : raw; return Array.isArray(v?.resources) ? v.resources : [] } catch { return [] } }
import type { StructureMap } from '../structure'
import { DOCS_DIR, MANIFEST_FILE, NOTES_SUFFIX, STATIC_DIR } from '../layout'
import { LEGACY_NOTE_SUFFIX, docFileName, outlineFileName } from './names'
import { at, parseJson, type MetaFile } from './meta'
import { NODE_FILE_SUFFIX, contentOfParts, type NodeFile } from './nodeFile'
import type { LearnState } from './state'

/**
 * Restore learning data from the file collection; null when there is no usable document.
 *
 * Both layouts are recognized:
 * 1. **v3 (current)**: one `{directory name}.node.json` per node; body/outline/notes/exams/
 *    superdocs all inside it;
 * 2. **v2 (old)**: `{node}.md` + `.meta.json` + `.notes/` + `superdocs/` + `exams/`.
 *
 * Try v3 first, then v2 if it cannot be read — users with a half-finished or failed migration
 * can still open the app. This fallback is the parachute of the "single-write" strategy;
 * **do not delete** (see docs/refactor-node-model-v3.md 5.1.5).
 */
export function parseDocs(files: Map<string, string>, state: unknown): LearnStore | null {
  return parseDocsV3(files, state) ?? parseDocsV2(files, state)
}

/** Goal-level ledgers (chat / reading / mind / method / workflow / structure) read from the goal directory */
function readGoalLedgers(
  files: Map<string, string>,
  goalDir: string,
  goalId: string,
  out: {
    conversations: Conversation[]
    workMemory: Record<string, MemoryItem[]>
    legacyMinds: Record<string, unknown[]>
    methods: Record<string, MethodEntry[]>
    workflowsByGoal: Record<string, WorkflowEntry[]>
    structureByGoal: Record<string, StructureMap>
    detachedByGoal: Record<string, DetachedPool>
    resources: Record<string, StaticResource[]>
    /** Detached outlines (independent entities) + tree edges starting from them; outlines.json in the goal directory */
    outlinesByGoal: Record<string, { outlines: unknown[]; edges: Array<Record<string, unknown>> }>
    /** Video nodes (goal × video binding), video-nodes.json in the goal directory */
    videoNodesByGoal: Record<string, unknown[]>
    videoEdgesByGoal: Record<string, Array<Record<string, unknown>>>
    /** Project nodes (goal × real-path authorization declaration), projects.json in the goal directory */
    projectsByGoal: Record<string, unknown[]>
    /** File nodes (goal × local file/web binding), file-nodes.json in the goal directory */
    fileNodesByGoal: Record<string, unknown[]>
    fileEdgesByGoal: Record<string, Array<Record<string, unknown>>>
    /** Classroom nodes (16:9 canvas interactive teaching classroom), classrooms.json in the goal directory */
    classroomsByGoal: Record<string, unknown[]>
    classroomEdgesByGoal: Record<string, Array<Record<string, unknown>>>
    /** Goal-level knowledge base (shared by all docs in the course), knowledge.json in the goal directory */
    knowledgeByGoal: Record<string, GoalKnowledgeItem[]>
  },
): void {
  const convs = parseJson<{ conversations?: unknown[] }>(files.get(`${goalDir}/chat.json`))
  for (const c of convs?.conversations ?? []) {
    if (!c || typeof c !== 'object') continue
    // Convert the legacy structure: the throughId-era 'which message to compact down to' becomes the message's own inactive mark (see learn/compact)
    out.conversations.push(migrateConversation(c as Conversation))
  }
  const manifest = parseManifest(files.get(`${goalDir}/${STATIC_DIR}/${MANIFEST_FILE}`))
  if (manifest.length) out.resources[goalId] = manifest
  /*
   * Memory lives in one copy in the goal directory. Two shapes recognized:
   * - new { version: 2, work: MemoryItem[] };
   * - previous { version: 1, minds: MindEntry[] } — folded into this goal's working memory.
   */
  const memoryFile = parseJson<{ work?: MemoryItem[]; minds?: unknown[] }>(files.get(`${goalDir}/mind.json`))
  if (Array.isArray(memoryFile?.work) && memoryFile.work.length) out.workMemory[goalId] = memoryFile.work
  else if (Array.isArray(memoryFile?.minds) && memoryFile.minds.length) out.legacyMinds[goalId] = memoryFile.minds

  const methodFile = parseJson<{ methods?: MethodEntry[] }>(files.get(`${goalDir}/method.json`))
  if (Array.isArray(methodFile?.methods) && methodFile.methods.length) out.methods[goalId] = methodFile.methods

  const workflowFile = parseJson<{ workflows?: WorkflowEntry[] }>(files.get(`${goalDir}/workflow.json`))
  if (Array.isArray(workflowFile?.workflows) && workflowFile.workflows.length) {
    out.workflowsByGoal[goalId] = workflowFile.workflows
  }

  const structureFile = parseJson<StructureMap>(files.get(`${goalDir}/structure.json`))
  if (structureFile) out.structureByGoal[goalId] = structureFile

  // Detached widget pool (snagged / never-bound notes and superdocs; see learn/detached)
  const detachedFile = parseJson<DetachedPool>(files.get(`${goalDir}/detached.json`))
  if (detachedFile && (Array.isArray(detachedFile.notes) || Array.isArray(detachedFile.superdocs))) {
    out.detachedByGoal[goalId] = {
      notes: (Array.isArray(detachedFile.notes) ? detachedFile.notes : []).filter(
        (n): n is NoteFile => !!n && typeof n === 'object' && typeof (n as NoteFile).id === 'string' && typeof (n as NoteFile).name === 'string',
      ),
      superdocs: (Array.isArray(detachedFile.superdocs) ? detachedFile.superdocs : []).filter(
        (d): d is SuperDocFile => !!d && typeof d === 'object' && typeof (d as SuperDocFile).id === 'string' && typeof (d as SuperDocFile).name === 'string',
      ),
    }
  }

  // Goal-level knowledge base (shared by all docs in the goal; referenced wherever it appears)
  const knowledgeFile = parseJson<{ items?: GoalKnowledgeItem[] }>(files.get(`${goalDir}/knowledge.json`))
  if (Array.isArray(knowledgeFile?.items) && knowledgeFile.items.length) {
    out.knowledgeByGoal[goalId] = knowledgeFile.items.filter(
      (k): k is GoalKnowledgeItem => !!k && typeof k === 'object' && typeof (k as GoalKnowledgeItem).term === 'string' && typeof (k as GoalKnowledgeItem).summary === 'string',
    )
  }

  // Detached outline pool (plan entities not attached to a doc) + tree edges starting from detached outlines
  const outlinesFile = parseJson<{ outlines?: unknown[]; edges?: Array<Record<string, unknown>> }>(
    files.get(`${goalDir}/outlines.json`),
  )
  if (outlinesFile && (Array.isArray(outlinesFile.outlines) || Array.isArray(outlinesFile.edges))) {
    out.outlinesByGoal[goalId] = {
      outlines: Array.isArray(outlinesFile.outlines) ? outlinesFile.outlines : [],
      edges: Array.isArray(outlinesFile.edges) ? outlinesFile.edges : [],
    }
  }

  // Video nodes (goal × video binding, see learn/video/nodes) and their tree edges
  const videoNodesFile = parseJson<{ nodes?: unknown[]; edges?: Array<Record<string, unknown>> }>(files.get(`${goalDir}/video-nodes.json`))
  if (Array.isArray(videoNodesFile?.nodes) && videoNodesFile.nodes.length) {
    out.videoNodesByGoal[goalId] = videoNodesFile.nodes
  }
  if (Array.isArray(videoNodesFile?.edges) && videoNodesFile.edges.length) {
    out.videoEdgesByGoal[goalId] = videoNodesFile.edges
  }

  // Project nodes (goal × real-path authorization declaration, see learn/projects)
  const projectsFile = parseJson<{ projects?: unknown[] }>(files.get(`${goalDir}/projects.json`))
  if (Array.isArray(projectsFile?.projects) && projectsFile.projects.length) {
    out.projectsByGoal[goalId] = projectsFile.projects
  }

  // File nodes (goal × local file/web binding, see learn/fileNodes) and their tree edges
  const fileNodesFile = parseJson<{ nodes?: unknown[]; edges?: Array<Record<string, unknown>> }>(files.get(`${goalDir}/file-nodes.json`))
  if (Array.isArray(fileNodesFile?.nodes) && fileNodesFile.nodes.length) {
    out.fileNodesByGoal[goalId] = fileNodesFile.nodes
  }
  if (Array.isArray(fileNodesFile?.edges) && fileNodesFile.edges.length) {
    out.fileEdgesByGoal[goalId] = fileNodesFile.edges
  }

  // Classroom nodes (16:9 canvas interactive teaching classroom, see learn/classroom) and their tree edges
  const classroomsFile = parseJson<{ classrooms?: unknown[]; edges?: Array<Record<string, unknown>> }>(files.get(`${goalDir}/classrooms.json`))
  if (Array.isArray(classroomsFile?.classrooms) && classroomsFile.classrooms.length) {
    out.classroomsByGoal[goalId] = classroomsFile.classrooms
  }
  if (Array.isArray(classroomsFile?.edges) && classroomsFile.edges.length) {
    out.classroomEdgesByGoal[goalId] = classroomsFile.edges
  }
}

/** The user-level half (state.json): layout-independent, shared by v2/v3 */
function userStateOf(state: unknown): Partial<LearnState> {
  return (state && typeof state === 'object' ? state : {}) as Partial<LearnState>
}

/**
 * **v3 read**: one `{directory name}.node.json` per node.
 *
 * The single node criterion: `docs/{…}/{dir name}/{dir name}.node.json` — the file's stem
 * must equal its directory name. Ledger files like `chat.json` / `reading.json` in the goal
 * directory are therefore not mistaken for nodes.
 */
export function parseDocsV3(files: Map<string, string>, state: unknown): LearnStore | null {
  /** Directory → node files in it */
  const nodeFiles = new Map<string, { base: string; file: NodeFile }>()
  for (const [rel, text] of files) {
    if (!rel.endsWith(NODE_FILE_SUFFIX)) continue
    const parts = rel.split('/')
    if (parts.length < 3 || parts[0] !== DOCS_DIR) continue
    const base = parts[parts.length - 1].slice(0, -NODE_FILE_SUFFIX.length)
    if (base !== parts[parts.length - 2]) continue
    const file = parseJson<NodeFile>(text)
    if (!file || typeof file.id !== 'string' || !file.id) continue
    nodeFiles.set(parts.slice(0, -1).join('/'), { base, file })
  }
  const nodes: Array<Record<string, unknown>> = []
  const goals: Array<Record<string, unknown>> = []
  const edges: Array<Record<string, unknown>> = []
  const exams: Exam[] = []
  const tmp: Record<string, Record<string, TmpEntry>> = {}
  const goalOfDir = new Map<string, string>()

  // Scan all top-level goal directories: docs/{goal}
  const topGoalDirs = new Set<string>()
  for (const p of files.keys()) {
    if (!p.startsWith('docs/')) continue
    const segs = p.split('/')
    if (segs.length >= 2) topGoalDirs.add(`docs/${segs[1]}`)
  }

  // 1. Prefer reading goal metadata from docs/{goal}/goal.json
  for (const goalDir of topGoalDirs) {
    const gJson = parseJson<{
      id?: string
      title?: string
      question?: string
      rootNodeId?: string | null
      createdAt?: number
      updatedAt?: number
    }>(files.get(`${goalDir}/goal.json`))
    if (gJson && typeof gJson.id === 'string' && gJson.id) {
      goals.push({
        id: gJson.id,
        title: typeof gJson.title === 'string' ? gJson.title : (gJson.question ?? ''),
        question: typeof gJson.question === 'string' ? gJson.question : '',
        rootNodeId: typeof gJson.rootNodeId === 'string' ? gJson.rootNodeId : '',
        createdAt: typeof gJson.createdAt === 'number' ? gJson.createdAt : Date.now(),
        updatedAt: typeof gJson.updatedAt === 'number' ? gJson.updatedAt : Date.now(),
      })
      goalOfDir.set(goalDir, gJson.id)
    }
  }

  // 2. Legacy format fallback: root node whose own node file carries a goal block
  for (const [dir, { file }] of nodeFiles) {
    if (dir.split('/').length !== 2) continue
    if (goalOfDir.has(dir)) continue
    if (!file.goal || typeof file.goal.id !== 'string' || !file.goal.id) continue
    goals.push({
      id: file.goal.id,
      rootNodeId: file.id,
      question: typeof file.goal.question === 'string' ? file.goal.question : file.title,
      createdAt: typeof file.goal.createdAt === 'number' ? file.goal.createdAt : file.createdAt,
      updatedAt: typeof file.goal.updatedAt === 'number' ? file.goal.updatedAt : file.updatedAt,
    })
    goalOfDir.set(dir, file.goal.id)
  }
  if (!goals.length) return null

  const ledgers = {
    conversations: [] as Conversation[],
    workMemory: {} as Record<string, MemoryItem[]>,
    legacyMinds: {} as Record<string, unknown[]>,
    methods: {} as Record<string, MethodEntry[]>,
    workflowsByGoal: {} as Record<string, WorkflowEntry[]>,
    structureByGoal: {} as Record<string, StructureMap>,
    detachedByGoal: {} as Record<string, DetachedPool>,
    resources: {} as Record<string, StaticResource[]>,
    outlinesByGoal: {} as Record<string, { outlines: unknown[]; edges: Array<Record<string, unknown>> }>,
    videoNodesByGoal: {} as Record<string, unknown[]>,
    videoEdgesByGoal: {} as Record<string, Array<Record<string, unknown>>>,
    projectsByGoal: {} as Record<string, unknown[]>,
    fileNodesByGoal: {} as Record<string, unknown[]>,
    fileEdgesByGoal: {} as Record<string, Array<Record<string, unknown>>>,
    classroomsByGoal: {} as Record<string, unknown[]>,
    classroomEdgesByGoal: {} as Record<string, Array<Record<string, unknown>>>,
    knowledgeByGoal: {} as Record<string, GoalKnowledgeItem[]>,
  }

  for (const [dir, { file }] of nodeFiles) {
    const goalDir = dir.split('/').slice(0, 2).join('/')
    const goalId = goalOfDir.get(goalDir)
    if (!goalId) continue

    const content = contentOfParts(file.parts ?? [], {
      createdAt: at(file.createdAt),
      updatedAt: at(file.updatedAt),
    })
    nodes.push({
      id: file.id,
      title: file.title,
      key: file.key,
      description: file.description,
      docs: { teaching: content.teaching },
      notes: content.notes,
      superdocs: content.superdocs,
      ...(content.outline ? { outline: content.outline } : {}),
      annotations: file.annotations,
      ...(Array.isArray(file.notepads) ? { notepads: file.notepads } : {}),
      ...(file.aiqaChats && typeof file.aiqaChats === 'object' ? { aiqaChats: file.aiqaChats } : {}),
      status: file.status,
      learning: file.learning,
      ...(file.tint !== undefined ? { tint: file.tint } : {}),
      origin: file.origin,
      goalId,
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
    })

    for (const dep of file.dependencies ?? []) {
      if (!dep || typeof dep.to !== 'string' || !dep.to) continue
      // Migrate the legacy toOutline mark onto the spelling: edge to the outline card, to = o:{doc id} (classification chain)
      const to = dep.toOutline === true ? 'o:' + dep.to : dep.to
      edges.push({ from: file.id, to, createdAt: dep.createdAt, ...(typeof dep.portKey === 'string' && dep.portKey ? { portKey: dep.portKey } : {}) })
    }

    for (const exam of content.exams) {
      if (!exam.nodeId) exam.nodeId = file.id
      if (!exam.goalId) exam.goalId = goalId
      exams.push(exam)
    }

    const tmpFile = parseJson<{ entries?: Record<string, TmpEntry> }>(files.get(`${dir}/tmp.json`))
    if (tmpFile?.entries && typeof tmpFile.entries === 'object') tmp[file.id] = tmpFile.entries


  }

  for (const [goalDir, goalId] of goalOfDir.entries()) {
    readGoalLedgers(files, goalDir, goalId, ledgers)
  }

  // Read back root-level exams/*.json (fallback: exams whose node is gone)
  for (const [rel, rawJson] of files) {
    if (rel.startsWith('exams/') && rel.endsWith('.json')) {
      const parsedExam = parseJson<Exam>(rawJson)
      if (parsedExam && parsedExam.id && !exams.some((e) => e.id === parsedExam.id)) exams.push(parsedExam)
    }
  }

  const s = userStateOf(state)
  goals.sort((a, b) => at(b.createdAt) - at(a.createdAt))
  nodes.sort((a, b) => at(a.createdAt) - at(b.createdAt))

  // Merge detached outlines and their tree edges into the main ledger (node-file tree edges were collected above)
  const freeOutlines: unknown[] = []
  for (const led of Object.values(ledgers.outlinesByGoal)) {
    freeOutlines.push(...led.outlines)
    edges.push(...led.edges)
  }
  // Merge video nodes (goal × video binding) and child tree edges into the main ledger
  const videoNodes: unknown[] = []
  for (const led of Object.values(ledgers.videoNodesByGoal)) videoNodes.push(...led)
  for (const led of Object.values(ledgers.videoEdgesByGoal)) edges.push(...led)
  // Merge project nodes (goal × real-path authorization declaration) into the main ledger (mount edges already collected with node files)
  const projects: unknown[] = []
  for (const led of Object.values(ledgers.projectsByGoal)) projects.push(...led)
  // Merge file nodes into the main ledger
  const fileNodes: unknown[] = []
  for (const led of Object.values(ledgers.fileNodesByGoal)) fileNodes.push(...led)
  for (const led of Object.values(ledgers.fileEdgesByGoal)) {
    for (const edge of led) {
      if (!edges.some((e) => e.from === edge.from && e.to === edge.to)) {
        edges.push(edge)
      }
    }
  }
  // Merge classroom nodes into the main ledger
  const classrooms: unknown[] = []
  for (const led of Object.values(ledgers.classroomsByGoal)) classrooms.push(...led)
  for (const led of Object.values(ledgers.classroomEdgesByGoal)) {
    for (const edge of led) {
      if (!edges.some((e) => e.from === edge.from && e.to === edge.to)) {
        edges.push(edge)
      }
    }
  }

  return normalizeLearnStore({
    version: 2,
    nodes,
    edges,
    goals,
    ...(freeOutlines.length ? { outlines: freeOutlines } : {}),
    ...(videoNodes.length ? { videoNodes } : {}),
    ...(projects.length ? { projects } : {}),
    ...(fileNodes.length ? { fileNodes } : {}),
    ...(classrooms.length ? { classrooms } : {}),
    conversations: ledgers.conversations,
    exams,
    tmp,
    resources: ledgers.resources,
    memory: { long: s.memory?.long ?? null, work: ledgers.workMemory },
    legacyMinds: ledgers.legacyMinds,
    methods: ledgers.methods,
    workflows: {
      global: s.workflows?.global ?? null,
      byGoal: ledgers.workflowsByGoal,
    },
    activeGoalId: s.activeGoalId ?? null,
    activeNodeId: s.activeNodeId ?? null,
    activeConversationId: s.activeConversationId ?? null,
    docArea: s.docArea ?? null,
    tabs: s.tabs ?? null,
    activeTab: s.activeTab ?? null,
    videos: s.videos ?? null,
    drafts: s.drafts ?? null,
    localFiles: s.localFiles ?? null,
    favorites: s.favorites ?? null,
    favGroups: s.favGroups ?? null,
    structure: ledgers.structureByGoal,
    detached: ledgers.detachedByGoal,
    knowledge: ledgers.knowledgeByGoal,
    schedule: s.schedule ?? null,
    agentTabs: s.agentTabs ?? null,
    agentActiveTab: s.agentActiveTab ?? null,
  })
}

/**
 * **v2 read (old layout)**: each directory's `{dir name}.meta.json` is a node; body in
 * `{dir name}.md`, notes in `.notes/`, superdocs in `superdocs/`, exams in `exams/`.
 *
 * After migration completes this serves only as the 'parachute': let users still open the app
 * when migration fails. It can be deleted after the third migration is stable for one
 * version (see P4).
 */
export function parseDocsV2(files: Map<string, string>, state: unknown): LearnStore | null {
  // Each directory's `{dir name}.meta.json` is a node
  const metas = new Map<string, { base: string; meta: MetaFile }>()
  for (const [rel, text] of files) {
    const parts = rel.split('/')
    if (parts.length < 3 || parts[0] !== DOCS_DIR) continue
    const base = parts[parts.length - 2]
    if (parts[parts.length - 1] !== `${base}.meta.json`) continue
    const meta = parseJson<MetaFile>(text)
    if (!meta || typeof meta.id !== 'string' || !meta.id) continue
    metas.set(parts.slice(0, -1).join('/'), { base, meta })
  }
  if (!metas.size) return null

  const nodes: Array<Record<string, unknown>> = []
  const goals: Array<Record<string, unknown>> = []
  const edges: Array<Record<string, unknown>> = []
  const exams: Exam[] = []
  /** Node id → key → entry; only recognizable structures are collected */
  const tmp: Record<string, Record<string, TmpEntry>> = {}

  const ledgers = {
    conversations: [] as Conversation[],
    workMemory: {} as Record<string, MemoryItem[]>,
    legacyMinds: {} as Record<string, unknown[]>,
    methods: {} as Record<string, MethodEntry[]>,
    workflowsByGoal: {} as Record<string, WorkflowEntry[]>,
    structureByGoal: {} as Record<string, StructureMap>,
    detachedByGoal: {} as Record<string, DetachedPool>,
    resources: {} as Record<string, StaticResource[]>,
    outlinesByGoal: {} as Record<string, { outlines: unknown[]; edges: Array<Record<string, unknown>> }>,
    videoNodesByGoal: {} as Record<string, unknown[]>,
    videoEdgesByGoal: {} as Record<string, Array<Record<string, unknown>>>,
    projectsByGoal: {} as Record<string, unknown[]>,
    fileNodesByGoal: {} as Record<string, unknown[]>,
    fileEdgesByGoal: {} as Record<string, Array<Record<string, unknown>>>,
    classroomsByGoal: {} as Record<string, unknown[]>,
    classroomEdgesByGoal: {} as Record<string, Array<Record<string, unknown>>>,
    knowledgeByGoal: {} as Record<string, GoalKnowledgeItem[]>,
  }

  // The goal directory must be top-level (docs/{seg}) with its own meta present; skip the whole tree if the structure is incomplete
  for (const [dir, { meta }] of metas) {
    if (dir.split('/').length !== 2) continue
    const goalInfo = meta.goal
    const goalId = typeof goalInfo?.id === 'string' && goalInfo.id ? goalInfo.id : meta.id
    goals.push({
      id: goalId,
      rootNodeId: meta.id,
      question: typeof goalInfo?.question === 'string' ? goalInfo.question : meta.title,
      createdAt: typeof goalInfo?.createdAt === 'number' ? goalInfo.createdAt : meta.createdAt,
      updatedAt: typeof goalInfo?.updatedAt === 'number' ? goalInfo.updatedAt : meta.updatedAt,
    })
  }
  if (!goals.length) return null

  const goalOfDir = (dir: string): { id: string } | null => {
    const goalDir = dir.split('/').slice(0, 2).join('/')
    const entry = metas.get(goalDir)
    if (!entry) return null
    const info = entry.meta.goal
    return { id: typeof info?.id === 'string' && info.id ? info.id : entry.meta.id }
  }

  for (const [dir, { base, meta }] of metas) {
    const goal = goalOfDir(dir)
    if (!goal) continue
    if (dir.split('/').length === 2) {
      readGoalLedgers(files, dir, goal.id, ledgers)
    } else {
      /*
       * Early v2 had a chat.json per node directory: merge into the owning goal's conversation list
       * (the owning unit is the goal). No picking here — the nodeId → goalId conversion and orphan
       * (deleted node) dropping are done centrally by normalize (see
       * store/normalize/conversation), on the same convention as the goal-directory copy.
       */
      const nodeChat = parseJson<{ conversations?: unknown[] }>(files.get(`${dir}/chat.json`))
      for (const c of nodeChat?.conversations ?? []) {
        if (!c || typeof c !== 'object') continue
        ledgers.conversations.push(migrateConversation(c as Conversation))
      }
    }

    const tmpFile = parseJson<{ entries?: Record<string, TmpEntry> }>(files.get(`${dir}/tmp.json`))
    if (tmpFile?.entries && typeof tmpFile.entries === 'object') tmp[meta.id] = tmpFile.entries

    // 1. Read back superdocs: scan ${dir}/superdocs/*.html
    const superdocsPrefix = `${dir}/superdocs/`
    const sdocsFromFiles: SuperDocFile[] = []
    const sdocSeen = new Set<string>()
    for (const [rel, html] of files) {
      if (rel.startsWith(superdocsPrefix) && rel.endsWith('.html')) {
        const name = rel.slice(superdocsPrefix.length, -5)
        if (name && !name.includes('/')) {
          sdocSeen.add(name.toLowerCase())
          sdocsFromFiles.push({
            id: crypto.randomUUID(),
            name,
            html,
            createdAt: meta.createdAt || Date.now(),
            updatedAt: meta.updatedAt || Date.now(),
          })
        }
      }
    }
    // Compat with old data in meta.superdocs (fill in those not present as physical files)
    if (Array.isArray(meta.superdocs)) {
      for (const d of meta.superdocs as SuperDocFile[]) {
        if (d && typeof d.name === 'string' && !sdocSeen.has(d.name.toLowerCase())) {
          sdocsFromFiles.push(d)
        }
      }
    }

    // 2. Read back exams: scan ${dir}/exams/*.json
    const examsPrefix = `${dir}/exams/`
    const examSeen = new Set<string>()
    for (const [rel, rawJson] of files) {
      if (rel.startsWith(examsPrefix) && rel.endsWith('.json')) {
        const parsedExam = parseJson<Exam>(rawJson)
        if (parsedExam && parsedExam.id) {
          if (!parsedExam.nodeId) parsedExam.nodeId = meta.id
          if (!parsedExam.goalId) parsedExam.goalId = goal.id
          examSeen.add(parsedExam.id)
          exams.push(parsedExam)
        }
      }
    }
    // Compat with old data in meta.exams (fill in those not present as physical files)
    if (Array.isArray(meta.exams)) {
      for (const e of meta.exams as Exam[]) {
        if (e && e.id && !examSeen.has(e.id)) exams.push(e)
      }
    }

    const outlineParsed = parseJson(files.get(`${dir}/${outlineFileName(base)}`))
    const content = contentOfParts(
      [
        { kind: 'teaching', format: 'markdown', body: files.get(`${dir}/${docFileName(base)}`) ?? '' },
        ...(outlineParsed ? [{ kind: 'outline' as const, format: 'json' as const, body: outlineParsed }] : []),
      ],
      { createdAt: meta.createdAt, updatedAt: meta.updatedAt },
    )

    nodes.push({
      id: meta.id,
      title: meta.title,
      key: meta.key,
      description: meta.description,
      docs: { teaching: content.teaching },
      notes: readNotes(files, dir, base, meta),
      superdocs: sdocsFromFiles,
      ...(content.outline ? { outline: content.outline } : {}),
      annotations: meta.annotations,
      status: meta.status,
      // Old data has no such field: normalizeLearning collapses it to undefined, it does not enter memory
      learning: meta.learning,
      origin: meta.origin,
      goalId: goal.id,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
    })

    for (const dep of meta.dependencies ?? []) {
      if (!dep || typeof dep.to !== 'string' || !dep.to) continue
      // Migrate the legacy toOutline mark onto the spelling: edge to the outline card, to = o:{doc id} (classification chain)
      const to = dep.toOutline === true ? 'o:' + dep.to : dep.to
      edges.push({ from: meta.id, to, createdAt: dep.createdAt, ...(typeof dep.portKey === 'string' && dep.portKey ? { portKey: dep.portKey } : {}) })
    }
  }

  // Read back root-level exams/*.json
  for (const [rel, rawJson] of files) {
    if (rel.startsWith('exams/') && rel.endsWith('.json')) {
      const parsedExam = parseJson<Exam>(rawJson)
      if (parsedExam && parsedExam.id && !exams.some((e) => e.id === parsedExam.id)) {
        exams.push(parsedExam)
      }
    }
  }

  const s = userStateOf(state)
  // Goals in reverse creation order — newly created goals are inserted at the front (see LearnWorkspace)
  goals.sort((a, b) => at(b.createdAt) - at(a.createdAt))
  nodes.sort((a, b) => at(a.createdAt) - at(b.createdAt))

  // Merge detached outlines and their tree edges into the main ledger (old layout has no outlines.json, always empty here; field completion goes through the same normalize)
  const freeOutlines2: unknown[] = []
  for (const led of Object.values(ledgers.outlinesByGoal)) {
    freeOutlines2.push(...led.outlines)
    edges.push(...led.edges)
  }
  // Merge video nodes (goal × video binding) and child tree edges into the main ledger (old layout also always empty)
  const videoNodes2: unknown[] = []
  for (const led of Object.values(ledgers.videoNodesByGoal)) videoNodes2.push(...led)
  for (const led of Object.values(ledgers.videoEdgesByGoal)) edges.push(...led)
  // Merge project nodes into the main ledger (old layout has no projects.json, always empty here; field completion goes through the same normalize)
  const projects2: unknown[] = []
  for (const led of Object.values(ledgers.projectsByGoal)) projects2.push(...led)
  // Merge file nodes into the main ledger
  const fileNodes2: unknown[] = []
  for (const led of Object.values(ledgers.fileNodesByGoal)) fileNodes2.push(...led)
  for (const led of Object.values(ledgers.fileEdgesByGoal)) {
    for (const edge of led) {
      if (!edges.some((e) => e.from === edge.from && e.to === edge.to)) {
        edges.push(edge)
      }
    }
  }
  // Merge classroom nodes into the main ledger
  const classrooms2: unknown[] = []
  for (const led of Object.values(ledgers.classroomsByGoal)) classrooms2.push(...led)
  for (const led of Object.values(ledgers.classroomEdgesByGoal)) {
    for (const edge of led) {
      if (!edges.some((e) => e.from === edge.from && e.to === edge.to)) {
        edges.push(edge)
      }
    }
  }

  return normalizeLearnStore({
    version: 2,
    nodes,
    edges,
    goals,
    ...(freeOutlines2.length ? { outlines: freeOutlines2 } : {}),
    ...(videoNodes2.length ? { videoNodes: videoNodes2 } : {}),
    ...(projects2.length ? { projects: projects2 } : {}),
    ...(fileNodes2.length ? { fileNodes: fileNodes2 } : {}),
    ...(classrooms2.length ? { classrooms: classrooms2 } : {}),
    conversations: ledgers.conversations,
    exams,
    tmp,
    resources: ledgers.resources,
    memory: { long: s.memory?.long ?? null, work: ledgers.workMemory },
    legacyMinds: ledgers.legacyMinds,
    methods: ledgers.methods,
    workflows: {
      global: s.workflows?.global ?? null,
      byGoal: ledgers.workflowsByGoal,
    },
    activeGoalId: s.activeGoalId ?? null,
    activeNodeId: s.activeNodeId ?? null,
    activeConversationId: s.activeConversationId ?? null,
    docArea: s.docArea ?? null,
    tabs: s.tabs ?? null,
    activeTab: s.activeTab ?? null,
    videos: s.videos ?? null,
    drafts: s.drafts ?? null,
    localFiles: s.localFiles ?? null,
    favorites: s.favorites ?? null,
    favGroups: s.favGroups ?? null,
    structure: ledgers.structureByGoal,
    detached: ledgers.detachedByGoal,
    knowledge: ledgers.knowledgeByGoal,
    schedule: s.schedule ?? null,
    agentTabs: s.agentTabs ?? null,
    agentActiveTab: s.agentActiveTab ?? null,
  })
}

/**
 * Read back a node's notes (**serves v2 old layout only**). Three sources merge into one list
 * by priority:
 *
 * 1. The **order** registered in meta.notes (newest last). It decides the UI order and must
 *    be the most stable;
 * 2. The body of `{node}.notes/*.md`. Files not registered in meta are also collected (someone
 *    dropped one into the directory), placed after registered ones and sorted by name —
 *    unstable order is far easier to diagnose than lost content;
 * 3. The old layout's `{node}.笔记.md`: merged into one note named '笔记'. When it shares a
 *    name with a note in (2) (the user really made one called '笔记'), the latter wins, so
 *    two copies do not fight.
 */
function readNotes(
  files: Map<string, string>,
  dir: string,
  base: string,
  meta: MetaFile,
): NoteFile[] {
  const prefix = dir + '/' + base + NOTES_SUFFIX + '/'
  const bodies = new Map<string, string>()
  for (const [rel, text] of files) {
    if (!rel.startsWith(prefix) || !rel.endsWith('.md')) continue
    const name = rel.slice(prefix.length, -3)
    // Only files directly in this directory count: one level deeper means a subdirectory the user organized, not a note
    if (!name || name.includes('/')) continue
    bodies.set(name, text)
  }

  const notes: NoteFile[] = []
  const seen = new Set<string>()
  for (const item of meta.notes ?? []) {
    if (!item || typeof item.name !== 'string' || !item.name) continue
    const name = item.name
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    notes.push({
      id: typeof (item as unknown as { id?: unknown }).id === 'string' && (item as unknown as { id?: string }).id ? (item as unknown as { id: string }).id : crypto.randomUUID(),
      name,
      content: bodies.get(name) ?? '',
      createdAt: at(item.createdAt) || meta.createdAt,
      updatedAt: at(item.updatedAt) || at(item.createdAt) || meta.updatedAt,
    })
    bodies.delete(name)
  }
  // Files not registered in meta (dropped in): sorted by name, so the order is determined
  for (const name of [...bodies.keys()].sort()) {
    if (seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    notes.push({ id: crypto.randomUUID(), name, content: bodies.get(name) ?? '', createdAt: meta.createdAt, updatedAt: meta.createdAt })
  }

  const legacy = files.get(dir + '/' + base + LEGACY_NOTE_SUFFIX + '.md')
  if (legacy && !seen.has('笔记')) {
    notes.push({ id: crypto.randomUUID(), name: '笔记', content: legacy, createdAt: meta.createdAt, updatedAt: meta.updatedAt })
  }
  return notes
}


