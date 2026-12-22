/**
 * V4 flat whole-graph: data model and "type registry" contract.
 *
 * Three differences from V3:
 * 1. **One nodes table only**: the 9 types are isomorphic, `data` holds each one's business
 *    fields; no more nested mirrors like `notes[]` / `superdocs[]` / `outline` / `boundTo[]`;
 * 2. **One edges table only**: both ownership and attachment are edges; each node has at most
 *    one upstream, downstream unlimited;
 * 3. **id is a plain UUID**: prefixes like `o:` / `entry:`, and the coupling of "outline id
 *    derived from the host document id", no longer exist.
 *
 * This file holds types and constants only, no implementation — implementation is split by
 * responsibility into `graph.ts` / `ops.ts` / `persist.ts`.
 */

import type { GoalRecord, NodeDataMap, NodeEdge, NodeKind, NodeRecord } from './model'
import type { LayoutMode } from '../structure'
import type { Annotation } from '../types/node'
import type { LearnLinkEntry } from '../../lib/nodeLink'

export type {
  NodeKind,
  DocAnnotation,
  DocData,
  SuperdocData,
  ExamData,
  VideoData,
  ProjectData,
  FileData,
  FileOcrCache,
  FileOcrLine,
  FileOcrPage,
  ClassroomData,
  GroupData,
  NodeDataMap,
  NodeRecord,
  NodeEdge,
  GoalRecord,
} from './model'


/** Slender state tied to node lifecycle (the things cleaned up in one pass when a node is deleted) */
export interface TmpValue {
  value: unknown
  createdAt: number
  expiresAt: number
}

export interface DraftEntry {
  /** Node the body belongs to (cleanup basis) */
  nodeId: string
  text: string
  updatedAt: number
}

export interface FavoriteEntry {
  id: string
  goalId: string
  /** Bound node; null for web bookmarks */
  nodeId: string | null
  at: number
  group?: string
}

export interface KnowledgeItem {
  id: string
  term: string
  summary: string
  /** Source node; after the node is deleted only this field is emptied, the knowledge itself stays */
  sourceNodeId?: string
  /** Snapshot of the source node title */
  sourceTitle?: string
  createdAt: number
  updatedAt?: number
  /** Full annotation payload (known / annotated / flagged); absent on legacy entries */
  annotation?: Annotation
}

/** Minimal immutable state slice consumed by the pure graph engine */
/** Pure graph core: topology operators need only these three tables; `LearnStore` itself can be passed in directly (zero projection). */
export interface V4GraphCore {
  goals: GoalRecord[]
  nodes: Record<string, NodeRecord>
  edges: NodeEdge[]
}

export interface V4GraphSlice extends V4GraphCore {
  positions: Record<string, { x: number; y: number }>
  /** Key = goalId; the default / never-selected goal is treated as folded */
  layoutModes?: Record<string, LayoutMode>
  tmp: Record<string, Record<string, TmpValue>>
  /** Key = draft id, value is the body draft (carries nodeId for cleanup on node deletion) */
  drafts: Record<string, DraftEntry>
  /** Key = node id */
  docScroll: Record<string, number>
  favorites: FavoriteEntry[]
  /** Key = goalId */
  knowledge: Record<string, KnowledgeItem[]>
  /**
   * Migration trace: goalId → { legacy id: new id }. Written only for entities needing a new id
   * (outlines starting with `o:`), making migration reentrant (on rerun the recorded mapping is
   * reused first, no second batch of new UUIDs generated).
   */
  legacyIdMap?: Record<string, Record<string, string>>
}

/* ---------- Registry contract ---------- */

export interface NodePatch {
  title?: string
  /** Semantic label list; pass an empty array to clear */
  tags?: string[]
  data?: unknown
}

/**
 * Validation context: "outside world" facts the operators themselves cannot get.
 *
 * `knownResourceIds` is injected by the host (the goal resource library manifest); if absent,
 * format validation only — this is the precondition for the pure graph engine running offline,
 * and the place where resource-ownership validation truly closes the loop.
 */
export interface ValidateCtx {
  knownResourceIds?: ReadonlySet<string>
}

export interface CreateCheck<K extends NodeKind = NodeKind> {
  ok: boolean
  data?: NodeDataMap[K]
  error?: string
  /** A "buildable but not recommended" reminder; same line as the update diagnostics */
  diagnostics?: string[]
}

export interface ValidateResult<K extends NodeKind = NodeKind> {
  ok: boolean
  data?: NodeDataMap[K]
  error?: string
  diagnostics?: string[]
}

/** Pure-data computation context for canvas presentation (React-independent; built on the fly by the derived `storeToV4Slice(store)`) */
export interface CanvasCtx {
  kindOf: (id: string) => NodeKind | null
  titleOf: (id: string) => string
  childCount: (id: string) => number
  parentOf: (id: string) => string | null
  /** Outgoing edges (downstream nodes); archive-only, card topology is decided by the derived edge table itself */
  linksOf?: (id: string) => Array<{ id: string }>
  /** Claimed parent goal item title: placeholder-name documents ('New Document') show the interface name from this */
  claimLabelOf?: (id: string) => string
  /** Orphan entity with no incoming edge (note / paper / superdoc / induction): card copy carries "orphan" */
  isDetached?: (id: string) => boolean
  /** Video resource (the slice has no resources pool yet, injected temporarily by the bridge layer): title and source are filled after binding */
  videoOf?: (videoId: string) => { title: string; input: string } | null
  /** Project path resolution result (directory node; depends on LearnStore's directory root, injected by the bridge layer) */
  projectResolved?: (nodeId: string) => string | null
  /** url bound to a file node (the induction list picks the icon by suffix and shows the full suffix) */
  fileOf?: (id: string) => { fileKind: 'local' | 'web'; url: string } | null
  /** Web node: cached url + favicon data URL (the induction list shows the site icon like the card) */
  webOf?: (id: string) => { url: string; icon?: string } | null
  /** Node creation time (third sort level of the induction list) */
  createdAtOf?: (id: string) => number | string | undefined
  /** Node card subtitle (detail info in the induction row hover tip) */
  summaryOf?: (id: string) => string | undefined
  /** Node semantic labels (induction row hover tip) */
  tagsOf?: (id: string) => string[] | undefined
  /** learn entry in the document body (shared by the topology card concept list and card height; cached per node) */
  learnOf?: (id: string) => LearnLinkEntry[] | undefined
}

export interface AttemptRow {
  n: number
  label: string
  attemptId: string
}

/** One induction card row: references a real node (entity not copied) */
export interface GroupMemberRow {
  uuid: string
  title: string
  kind: NodeKind
  childCount: number
  /** File node: used to pick the file-type icon and show the full suffix */
  fileUrl?: string
  /** Creation time; left empty for legacy data without one */
  createdAt?: number | string
  /** Card subtitle (detail info in hover tip) */
  subtitle?: string
  /** Node semantic labels (hover tip) */
  tags?: string[]
}

/**
 * Presentation data for one card (plain text + a few structured notes).
 * Structured notes (attempts / video / project / file) are card-specific display payloads,
 * not part of the node data itself; the component draws from them as-is.
 */
export interface CardPresentation {
  title: string
  subtitle: string
  excerpt?: string
  /** learn entry in the document body (topology card concept list) */
  learn?: LearnLinkEntry[]
  blank?: boolean
  tags?: string[]
  /** Induction card: reference row of the embedded node (render layer only) */
  members?: GroupMemberRow[]
  summary?: string
  hasGuide?: boolean
  free?: boolean
  attempts?: AttemptRow[]
  video?: { videoId: string | null; input: string; confirmed: boolean }
  project?: { path: string; pathKind: 'relative' | 'absolute'; resolved: string | null }
  file?: { fileKind: 'local' | 'web'; url: string; pathBound?: boolean; viewer?: 'superdoc' | 'classroom' | 'exam' }
  /**
   * Web card: logo (favicon), page screenshot, and **whether an address is bound** are all things
   * in the node data. The card does not show the url; `url` is used only for the "to bind" check
   * (empty string = no address filled yet, card shows an input box).
   */
  web?: { url: string; icon?: string; shot?: string; shotAspect?: number }
}

/** Full declaration of one node type: topology + data lifecycle + agent document + canvas */
export interface NodeKindSpec<K extends NodeKind = NodeKind> {
  kind: K
  label: string
  createData: (input: unknown) => CreateCheck<K>
  validateUpdate?: (
    prev: NodeRecord<K>,
    patch: NodePatch,
    state: V4GraphSlice,
    ctx?: ValidateCtx,
  ) => ValidateResult<K>
  onAfterUpdate?: (state: V4GraphSlice, prev: NodeRecord<K>, next: NodeRecord<K>) => V4GraphSlice
  agentDoc: {
    summary: string
    createFields: string
    updateFields: string
  }
  toAgentView?: (node: NodeRecord<K>, state: V4GraphSlice) => Record<string, unknown>
  canvas: {
    width: number
    measureHeight: (node: NodeRecord<K>, ctx: CanvasCtx) => number
    present: (node: NodeRecord<K>, ctx: CanvasCtx) => CardPresentation
  }
}

/* ---------- Unified delete undo ---------- */

export interface DeleteUndoSnapshot {
  nodes: NodeRecord[]
  edges: NodeEdge[]
  positions: Record<string, { x: number; y: number }>
  rootFallbacks: Array<{ goalId: string; prevRootId: string | null }>
}

