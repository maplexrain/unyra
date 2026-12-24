/**
 * View-model types for the structure canvas: CardView (one card's view model, components only
 * recognize it and don't touch the store), exam-attempt rows, derived edges CanvasEdge, and the
 * whole graph CanvasView.
 * Split out from structureView.ts (pure move; logic and comments unchanged).
 */

import type { Annotation, FileNodeKind, ProjectPathKind } from '../../../../learn/types'
import type { NodeKind } from '../../../../learn/v4/types'
import type { HeightOf } from '../../../../learn/structure'
import type { LearnLinkEntry } from '../../../../lib/nodeLink'

/* ---------- Cards and goal items ---------- */

/**
 * One row of an embedded node in a group card. **The row is that node's downstream entry
 * point**: it maps to the real node uuid, and edges still start from / land on that node.
 */
export interface GroupMemberView {
  uuid: string
  title: string
  kind: NodeKind
  /** How many direct children this embedded node has (card hint only, not used by edges) */
  childCount: number
  /** File node: used to pick the file-type icon and show the full suffix */
  fileUrl?: string
  /** Web node: cached site url and favicon data URL; the row shows the site favicon like the card */
  web?: { url: string; icon?: string }
  /** Creation time (third-level sort of the group list) */
  createdAt?: number | string
  /** Card subtitle: hover tip shows the node's specific info */
  subtitle?: string
  /** Node semantic tags: shown in the hover tip */
  tags?: string[]
}

/** One card's view model (components only recognize it, don't touch the store) */
export interface CardView {
  uuid: string
  kind: NodeKind
  title: string
  subtitle: string
  /** Two-line body excerpt of a doc card */
  excerpt?: string
  /** Learn entry in the doc body: the topology card shows a compact concept list under the excerpt */
  learn?: LearnLinkEntry[]
  /** Empty doc card: no body yet; the card shows a "generate" action */
  blank?: boolean
  /** Note the user stuck on the card (stored in the coordinate table) */
  note?: string
  /** Group card's embedded-node rows (only when kind = group; `uuid` is the real node) */
  members?: GroupMemberView[]
  /** This doc card is this graph's entry (the goal root) — an "entry" badge hangs on the card; exactly one per graph */
  entry?: boolean
  /** Note card: generated note summary (≤200 chars, NoteFile.summary), shown directly on the card */
  summary?: string
  /** Exam card's attempt rows (only when kind = exam; one row per attempt) */
  attempts?: ExamAttemptRow[]
  /**
   * Project card's path declaration (only when kind = project). The resolved absolute path is
   * given too — the card's directory-tree expansion and authorization hint rely on it; on
   * resolution failure (null) the card shows pending resolution.
   */
  project?: { path: string; pathKind: ProjectPathKind; resolved: string | null; pathBound?: boolean }
  file?: {
    fileKind: FileNodeKind
    url: string
    pathBound?: boolean
    viewer?: 'superdoc' | 'classroom' | 'exam'
    /** Skeleton only, no content: the card shows "content generation" instead of open / exam */
    empty?: boolean
    /** Spec id in the file content-generation spec library; null/absent = this file type has no registered guide, so no "content generation" */
    spec?: string
  }
  /** Web card: logo, page screenshot, and address (empty string = pending binding; the card shows an address input, not the url itself) */
  web?: { url: string; icon?: string; shot?: string; shotAspect?: number }
  video?: { videoId: string | null; input: string; confirmed: boolean }
  /**
   * All annotations on a teaching-doc / web node (marker + note + understand).
   * The topology card reads it only to draw the annotation-stats list; add/remove still
   * happens back in the original text.
   */
  annotations?: Annotation[]
  /** New-node marker: NEW shows in the card's top-right, disappears after one selection */
  isNew?: boolean
  /** Node semantic tags: shown as small tags under the title, also participate in node.search */
  tags?: string[]
  /** Exclusive editor: the card shows its avatar/name and hides "generate content" */
  claim?: { agentId: string; agentName: string; agentVoice?: string; avatarId?: string; at: number }
  /** Node creation time: shown beside tags under the title */
  createdAt?: number
  x: number
  y: number
}

/** One exam-attempt row on an exam card */
export interface ExamAttemptRow {
  /** Which attempt (starting at 1) */
  n: number
  label: string
  /** That attempt's id: used when clicking the row to open a read-only copy tab */
  attemptId: string
}

/** One derived edge (from → to; direction = graph-reading direction) */
export interface CanvasEdge {
  from: string
  to: string
  /**
   * The group card's **visual transit node**: when `from` is the group card and `to` is some
   * child, `via` says which embedded node this edge actually starts from (the edge anchor
   * lands on its corresponding row). The data layer has no such edge; it is only render
   * information carried by the derived layer for drawing lines.
   */
  via?: string
}

export interface CanvasView {
  cards: CardView[]
  edges: CanvasEdge[]
  heightOf: HeightOf
}
