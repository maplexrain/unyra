/**
 * V4 persisted model: nodes, edges, goals, and the data shapes of the 9 node kinds.
 *
 * Only the stable model shared by disk and operators lives here; the UI ledger, slices and registry contracts stay in `types.ts`.
 */

import type { ExamAttempt, ExamKind, ExamLevel, ExamQuestion } from '../exam/types'
import type { AttemptDoc } from '../exam/attemptDoc'
import type { LessonCourse } from '../classroom/types'
import type { Annotation, AnnotationAnchor, AnnotationKind, AnnotationTurn } from '../types/node'

/* ---------- Kind identity ---------- */

/** 9 node kinds (`note` merged into the file node, `project` renamed to the directory node) */
export type NodeKind =
  | 'doc'
  | 'superdoc'
  | 'exam'
  | 'video'
  | 'directory'
  | 'file'
  | 'web'
  | 'classroom'
  | 'group'

/* ---------- Kind-specific business fields ---------- */

/** 'Understand' annotation: wrapped on the matching word in the body at render time, body unchanged */
export interface DocAnnotation {
  /** Stable identity; legacy data may omit it */
  id?: string
  term: string
  body: string
  occurrence?: number
  /** Precise position; legacy data infers it from occurrence/term */
  anchor?: AnnotationAnchor
  kind?: AnnotationKind
  /** Follow-up thread for 'understand': the first gloss stays in body; only later Q&A is stored here */
  thread?: AnnotationTurn[]
  /** Annotation style: foreground / background / underline… */
  style?: Annotation['style']
  createdAt?: number
}

export interface DocData {
  teaching: string
  description: string
  status: 'learning' | 'mastered'
  /** Annotation ids pointing to the goal knowledge base; body and position are not stored on the node */
  annotationIds?: string[]
  notepads?: unknown[]
  aiqaChats?: Record<string, unknown>
  tint?: string
  origin: 'ai' | 'user'
  lastStudiedAt?: number
}

export interface SuperdocData {
  html: string
}

export interface ExamData {
  examKind: ExamKind
  level: ExamLevel
  minutes: number
  questions: ExamQuestion[]
  attempts: ExamAttempt[]
}

export interface VideoData {
  videoId: string | null
  input: string
  titleCustomized?: boolean
  confirmed?: boolean
}

export interface ProjectData {
  path: string
  pathKind: 'relative' | 'absolute'
  /** Whether this path is already 'bound and locked' (shared by file and directory nodes) */
  pathBound?: boolean
  /** The path input came from manual topology creation: not auto-bound until the node title is opened */
  manualPath?: boolean
}

/** One page's OCR text-layer cache: persisted with the file node, the overlay can be restored after a machine change / browser cache clear */
export interface FileOcrLine {
  text: string
  bbox: { x: number; y: number; width: number; height: number }
  /** Already snapped to canvas ink (see snapLinesToInk in lib/ocr/pdfTextLayer) */
  inkBox?: boolean
}

export interface FileOcrPage {
  lines: FileOcrLine[]
  isScanned: boolean
  rawOcrText?: string
  modelId?: string
  createdAt: number
}

export interface FileOcrCache {
  version: 1
  /** Page number (1-based) → that page's text layer; only recognized pages are cached, empty pages are not entered */
  pages: Record<string, FileOcrPage>
}

/** Optional dedicated viewer for a file node (superdoc / classroom / exam) */
export type FileViewer = 'superdoc' | 'classroom' | 'exam'

export interface FileViewerMeta {
  /** superdoc: HTML character count (canvas subtitle) */
  chars?: number
  /** classroom: scene count */
  scenes?: number
  /** exam: question count / past attempt count (lightweight summary for canvas subtitle and delete confirmation) */
  questions?: number
  attempts?: number
  examKind?: ExamKind
  level?: 'easy' | 'medium' | 'hard' | 'extreme'
  minutes?: number
}

export interface FileData {
  fileKind: 'local' | 'web'
  url: string
  /**
   * Which dedicated viewer opens this local file:
   * - `superdoc`: interactive HTML (.html in files, with unyra-viewer meta);
   * - `classroom`: classroom XML (.lesson.xml in files);
   * - `exam`: exam XML (.exam.xml in files).
   * Absent = ordinary file, opened via LocalDoc's text / media / PDF preview.
   */
  viewer?: FileViewer
  /** Lightweight summary the viewer needs (canvas subtitle / migration receipt, not used in render decisions) */
  viewerMeta?: FileViewerMeta
  /**
   * Paper cache for the exam viewer.
   *
   * The source of truth is `files/…/*.exam.xml` (the paper); the attempt is **not** here — an attempt
   * is a `.html` file node under the exam node (see `attemptOf`/`attemptDoc`); the exam node keeps the paper only.
   */
  exam?: ExamData
  /** Attempt record node: which exam this attempt belongs to (exam node id) */
  attemptOf?: string
  attemptId?: string
  /** Attempt document tree — read interface source of truth for the attempt record; HTML is its render result */
  attemptDoc?: AttemptDoc
  /**
   * Whether the path is bound: true for file nodes not manually created in the topology (input hidden);
   * false for empty file cards dragged from the topology, set true after the path is filled and the
   * node title opened. The UI still allows editing when the path is invalid.
   */
  pathBound?: boolean
  /** Empty file card dragged manually from the topology top list (determines pathBound's initial value and auto-binding timing) */
  manualPath?: boolean
  /** Where this file came from (disk path before copying into the goal's files at node creation): same-source dedup */
  sourcePath?: string
  titleCustomized?: boolean
  /**
   * Whether this file is an empty shell 'skeleton only, no content yet' (plain text / Word / HTML).
   * Superdoc / classroom / exam use viewerMeta.chars / scenes / questions instead.
   * Set false once the user or agent writes content; absent = unknown, treated as non-empty.
   */
  contentEmpty?: boolean
  domFilter?: string
  whitelist?: string[]
  blacklist?: string[]
  pureMode?: boolean
  cachedContent?: string
  cachedAt?: number
  /** Annotations / marks from file viewing store only ids; full data lives in the goal knowledge base */
  annotationIds?: string[]
  /** PDF text-layer cache: stored on the node, not in localStorage */
  ocrCache?: FileOcrCache
}

/**
 * Web node (**no longer nested inside a file**): its own card for one web page.
 *
 * `url` is fixed at creation and read-only afterward — a page that moved to another address is a
 * different card ('that 07-12 article about X', not a drifting bookmark). So there is no fileKind
 * here and no editable binding form; the render layer only reads the page in `url`.
 *
 * The rest are things the **web page itself produced**, persisted with the node (carried along when the topology graph is shared):
 * - `title` / `icon`: written back after load (site title, favicon data URL);
 * - `shot` / `shotAt`: page snapshot (low-quality JPEG data URL), overwritten once on first render, when leaving, and before close;
 * - `cachedContent` / `cachedAt`: body snapshot, fallback shown on request failure.
 */
export interface WebData {
  url: string
  titleCustomized?: boolean
  icon?: string
  shot?: string
  /** Screenshot height / width: the card expands fully at this ratio, no fixed crop strip */
  shotAspect?: number
  shotAt?: number
  cachedContent?: string
  cachedAt?: number
  /** In-page annotations / marks store only ids; full data lives in the goal knowledge base */
  annotationIds?: string[]
}

export interface ClassroomData {
  course: LessonCourse | null
}

/**
 * Group node: **stores only references to grouped nodes, not entities**.
 *
 * Group and grouped nodes are siblings under the same parent in the graph — there is no parent field
 * here; hierarchy is still expressed only by `edges`; `memberIds` is a purely render-level 'collect
 * these cards into this card'. Edges, attachment points and business semantics live on the grouped
 * nodes themselves; the group node records no attachment.
 */
export interface GroupData {
  /** Uuids of embedded nodes (order = card row order); duplicate / stale references are filtered at derivation */
  memberIds: string[]
}

/** Kind → business-field map; `NodeRecord<K>`'s `data` is typed by it */
export interface NodeDataMap {
  doc: DocData
  superdoc: SuperdocData
  exam: ExamData
  video: VideoData
  directory: ProjectData
  file: FileData
  web: WebData
  classroom: ClassroomData
  group: GroupData
}

/* ---------- The single node / edge / goal ---------- */

/**
 * Who is editing a node. A claim is exclusive: while it is held, other agents may not read or
 * write the node. It exists to stop two agents from racing on the same card; the holder must
 * release it when the edit finishes.
 */
export interface NodeClaim {
  /** Agent entity id (role id for built-in agents) */
  agentId: string
  /**
   * How the claim was taken: `agent` = explicit api.node.claim; `system` = host pre-claimed
   * before dispatching a workflow. Optional for old persisted data; readers default it to `agent`.
   */
  claimMode?: 'agent' | 'system'
  /** Display name at claim time (survives a later rename of the agent) */
  agentName: string
  /** Voice of the same agent, kept so the UI can reuse the agent's colour */
  agentVoice?: string
  /** Resolved avatar id at claim time (turtle image or lucide icon; see agent/agentProfile) */
  avatarId?: string
  at: number
}

export interface NodeRecord<K extends NodeKind = NodeKind> {
  /** Bare UUID (no prefix); unique across goals, unchanged on rename */
  id: string
  goalId: string
  kind: K
  title: string
  /** Optional semantic tag list (e.g. ['math', 'to-review']): used by node.search's tags filter */
  tags?: string[]
  /** Exclusive edit claim; absent = free to claim/read/write */
  claim?: NodeClaim
  createdAt: number
  updatedAt: number
  /**
   * New-node marker: set true at creation, cleared after the user selects it in the topology.
   * Legacy data lacks this field and is treated as 'not a new node'.
   */
  isNew?: boolean
  /** Legacy display key (kept during migration); new nodes do not write it */
  legacyKey?: string
  data: NodeDataMap[K]
}

/** One edge: from is the upper level (host / outline / upstream), to is the lower level. `slot` = which upstream goal item the downstream claimed */
export interface NodeEdge {
  from: string
  to: string
  slot?: string
  createdAt: number
}

export interface GoalRecord {
  id: string
  title: string
  question: string
  /**
   * Bidirectional binding to the goal group chat: mirrors `GroupChatRecord.goalId`.
   * Missing on legacy records; resolve through `resolveGoalGroupId()` (legacy goals use their own id).
   */
  groupChatId?: string | null
  /**
   * @deprecated Read-only compat for legacy data. Goals are decoupled into workspaces, with no
   * 'home / root doc' anymore; new goals are fixed to null and new nodes no longer apply. Business flows go by goalId.
   */
  rootNodeId: string | null
  createdAt: number
  updatedAt: number
}
