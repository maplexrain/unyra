import type { NoteFormat } from '../noteFormat'
import type { BrowseAnchor } from '../../lib/browse/types'
import type { HighlightColorKey } from '../../../shared/annotationHighlights'

export type { NoteFormat, BrowseAnchor }

/**
 * Core node types of the learning domain (moved wholesale from learn/types.ts; externally
 * still forwarded under the original name by the learn/types facade): mastery status, document
 * kinds, teaching documents / notes / superdocs, floating widget pool, outline, goal-level
 * persistence functions, annotations and inline notepads, knowledge nodes, dependency edges,
 * and learning goals. Cross-domain references always use `import type` to avoid value-level
 * cycles.
 */

/**
 * Exploratory learning data model (v2).
 *
 * Key difference from the previous version: a node's "breakdown" is no longer entirely the
 * AI's job; the user manually creates child nodes after selecting an unfamiliar concept in
 * the document. Therefore:
 * - description: a brief concept summary, **written by the Agent itself** (no longer pre-generated
 *   when creating the node)
 * - docs: one node carries several documents — teaching documents (written by the AI) and note
 *   documents (read/written by both learner and AI); see DocKind; documents can link to each
 *   other via unyra:nodes
 * - goalId: the owning learning goal, deciding sidebar grouping and the starting point of
 *   backtracking roots
 *
 * The session (context) isolation unit is the **goal**, not the node: one goal one context, and
 * all nodes derived from that goal share it (see Conversation.goalId in agent/types).
 */

/**
 * A node has only two mastery statuses; the Agent owns the change (set to mastered after
 * passing an exam).
 *
 * It answers "is this node learned" — a coarse criterion for release / backtracking.
 * "Opened recently" is another matter, recorded in KnowledgeNode.lastStudiedAt of the read-only
 * view DTO `v4/viewTypes` (see learn/recents).
 */
export type MasteryStatus = 'learning' | 'mastered'

/**
 * Which documents a node carries.
 *
 * - teaching: the teaching document. The Agent's explanation and derivation body; what the UI
 *   shows by default.
 * - note: the note. The learner's own copy — excerpts, questions, own examples; the Agent can
 *   also read/write it (requests like "organize what was just explained into my note" land here).
 *
 * Teaching document and notes are peer level: each has its own persisted file and is rewritten
 * separately, so they can link to each other via `unyra:nodes` (see lib/nodeLink). The
 * difference is that **there are multiple notes, not one**: a node can have any number of notes,
 * each an independent file (see NoteFile), which can be created, named, renamed, deleted.
 * 'note' is kept in DocKind because the Agent's api.doc still addresses by this word
 * ("笔记" / "笔记/名称").
 */
export const DOC_KINDS = ['teaching', 'note'] as const
export type DocKind = (typeof DOC_KINDS)[number]

export const DOC_LABEL: Record<DocKind, string> = {
  teaching: 'Study document',
  note: 'Note',
}

/**
 * A node's document collection.
 *
 * Now only the teaching document remains: notes changed to "multiple independent files per node"
 * (see NoteFile and node.notes), no longer squeezed into this Record — storing a copy in two
 * places is bound to diverge.
 */
export interface NodeDocs {
  teaching: string
}

export function emptyDocs(): NodeDocs {
  return { teaching: '' }
}

/**
 * One note: **one independent file**.
 *
 * id is its persistent uuid (the note node's identity in the node universe, see
 * learn/v4/registry) — rename does not change id; tabs, canvas coordinates, and agent handles
 * all rely on it for stability. name is both the name shown in the list and the file name on
 * disk (`{node}.notes/{name}.md`) — the two must match: what the user changes in the UI is the
 * file name itself, otherwise "rename" becomes an empty phrase. So its value always goes through
 * sanitizeSegment (see uniqueNoteName in learn/notes); illegal characters are replaced at the
 * **create/rename moment**, rather than silently distorted at persistence time.
 */
export interface NoteFile {
  /** Persistent uuid (assigned at creation, unchanged on rename); older data is backfilled at
   *   read time (see contentOfParts in files/nodeFile / readNotes in files/parse) */
  id: string
  /** Note name = file name (without extension) */
  name: string
  /** Body content */
  content: string
  /** Note source type: 'markdown' | 'text' | 'html' | 'typst', defaults to 'markdown' */
  format?: NoteFormat
  /**
   * Note summary (optional, ≤200 chars): "what this note is about" for the note card in the
   * node universe. Generated once internally only when "generate summary" is clicked in the
   * canvas note card's context menu (not through tutor chat).
   */
  summary?: string
  createdAt: number
  updatedAt: number
}

export function isDocKind(v: unknown): v is DocKind {
  return v === 'teaching' || v === 'note'
}

/**
 * One superdoc: an **interactive HTML document** generated by the Agent, bound to a node.
 *
 * Isomorphic to a note (NoteFile) — a node can have several — but it is full HTML rather than
 * Markdown: it may carry <style> and <script>. Rendering goes through a sandboxed iframe
 * (see components/learn/SuperDocView); scripts **never** run in the app page itself. The only
 * external opening in a script is api.method.call(...) (see learn/methods), which forwards the
 * call back to the host to run a goal-level persistence function.
 *
 * id is the persistent uuid (the superdoc node's identity in the node universe, unchanged on
 * rename); the name is the display and tab identity. It lives only in state.json, with no
 * disk mirror (unlike the note's {node}.notes/*.md treatment): it is an interactive artifact
 * for the renderer to consume, not an asset to open directly in the file manager.
 */
export interface SuperDocFile {
  /** Persistent uuid (assigned at creation); older data is backfilled at read time (see files/nodeFile) */
  id: string
  name: string
  html: string
  createdAt: number
  updatedAt: number
}



/* ---------- Legacy export-package compatibility shape: outline nodes no longer exist at runtime ---------- */

/**
 * One sub-goal in an old `.unr` package outline.
 *
 * Outline nodes have been removed at runtime; this type serves only old-package export/import
 * compatibility. Do not use it in new code.
 */export interface OutlineEntry {
  /** Normalized dedup key (legacy export-package compatibility field) */
  key: string
  /** Sub-goal title (legacy export-package compatibility field) */
  title: string
  /** Sub-goal summary (legacy export-package compatibility field) */
  summary: string
}



/**
 * One goal-level persistence function (method, see learn/methods).
 *
 * code is **anonymous async function source** (written the same way as execute's body); the
 * first parameter is api (the sandbox's whole api), the rest are actual arguments passed by
 * the caller:
 *
 *     ((api, path, needle) => { ... return (await (await api.node.get(uuid)).content).teaching.includes(needle) })
 *
 * name is the identity (unique within a goal; create overwrites the same name). Its purpose is
 * "reuse": a superdoc button calls api.method.call('function name', args), the host compiles
 * and executes it and sends the result back — the function body can still use the whole
 * doc.read suite, so a task like "count how many periods a document has" is written once and
 * callable from any superdoc.
 */
export interface MethodEntry {
  name: string
  code: string
  createdAt: number
  updatedAt: number
}

/** Goal id → function list. Persisted together with state.json (same archival scheme as minds) */
export type MethodStore = Record<string, MethodEntry[]>

/**
 * "Understand" / "annotation": no node is created; only a gloss or the learner's own note is
 * attached somewhere in the body.
 *
 * Stored in node data rather than the body so that no syntax is inserted into the Markdown
 * source — otherwise, if the annotated word sits inside bold/italic, the inserted link would
 * push apart the emphasis delimiters, turning `**` into a literal (see render-time annotations
 * in MarkdownView).
 */

/**
 * Annotation source:
 * - understand: one or two short glosses generated by the AI after selecting and clicking
 *   "understand"; read-only
 * - note: the user's own note after selecting and clicking "annotate"; Markdown supported,
 *   editable/deletable (the kind value 'note' is a legacy name; the UI calls it "annotate",
 *   and it is a different thing from a note document)
 * The two share one hover overlay; the overlay for the user's note carries action buttons and
 * is therefore interactive.
 */
export type AnnotationKind = 'understand' | 'note'

/** Granularity of one gloss: word gloss (term) / sentence gloss (whole sentence or paragraph) */
export type GlossKind = 'word' | 'sentence'

/** Gloss source: ai = written by the model (it decides word / sentence itself), manual = written by the user */
export type GlossSource = 'ai' | 'manual'

/**
 * **Gloss** attached to a span of text: a mark may have no gloss, or several.
 *
 * There is only one kind of highlight in the body (the mark); glosses hang on the mark, and
 * the "primary gloss" shows on hover. Older data writes the gloss directly to Annotation.body
 * (the understand / note kinds); on read, glossesOf() normalizes it into one gloss, and two
 * separate renderings are no longer maintained.
 */
export interface Gloss {
  id: string
  /** Gloss body, may contain Markdown and LaTeX */
  body: string
  kind: GlossKind
  source: GlossSource
  /** Follow-up round-trips for this gloss (the first gloss is still body) */
  thread?: AnnotationTurn[]
  createdAt?: number
}

/**
 * Display style of annotated text: lets the user add visual distinction to their marked text.
 *
 * Colors store only the palette key (e.g. 'seal'), mapped to theme variables at render time —
 * this adapts to dark mode automatically and avoids writing arbitrary CSS into the data.
 */
export interface AnnotationStyle {
  /** Foreground color (palette key) */
  fg?: string
  /** Background color (palette key, rendered as a low-opacity fill) */
  bg?: string
  /** Selection-mark highlight color; omitted = follow app theme */
  highlight?: HighlightColorKey
  underline?: boolean
  strike?: boolean
  bold?: boolean
  italic?: boolean
}

export interface AnnotationRect {
  /** In-page percentage coordinates (0–100), independent of zoom */
  left: number
  top: number
  width: number
  height: number
}

/**
 * One follow-up conversation round of "understand": the user asks, the AI answers, stored in
 * chronological order.
 *
 * The first gloss does not enter thread (it is the annotation's body); thread records only
 * later follow-ups, so the "N follow-ups" on the hover tip counts user rounds.
 */
export interface AnnotationTurn {
  role: 'user' | 'assistant'
  content: string
  at: number
}

/**
 * Which span of the body one mark is pinned to.
 *
 * This is the mark's **position identity**, not the display term:
 * - document / web: the exact range measured when the selection happened + the source quote;
 *   body reflow or render changes do not affect it.
 * - PDF: page number + page-percentage rect, already precise coordinates.
 * - term: legacy data compatibility; also the case where an "understand" entry marks every
 *   occurrence in the whole text.
 *
 * New data always writes a doc / web / pdf anchor; a `term` anchor appears only in old data and
 * occurrence-less "understand" entries. Rendering, deletion, and modification must no longer
 * use `term` as identity.
 */
export type AnnotationAnchor =
  /**
   * Canonical browse-layer anchor: offsets in the rendered canonical text stream plus quote
   * and context. `locator` is optional format precision (Markdown source range / PDF rects /
   * web text flow) and is only used to reinforce resolution when available.
   */
  | BrowseAnchor
  | {
      type: 'doc'
      /** Left-closed, right-open. doc is the Markdown source offset */
      start: number
      end: number
      /** Source text at selection time, used to verify the anchor still matches */
      quote: string
      /** A short context span before and after, used to re-anchor after body changes */
      prefix?: string
      suffix?: string
    }
  | {
      type: 'web'
      /** Left-closed, right-open. web is the page text-flow offset */
      start: number
      end: number
      quote: string
      prefix?: string
      suffix?: string
    }
  | {
      type: 'pdf'
      pageNum: number
      rects: AnnotationRect[]
    }
  | {
      type: 'term'
      term: string
      occurrence?: number
    }

export interface Annotation {
  /** Stable id: one mark's identity. Old data may lack it; legacy key falls back on read */
  id?: string
  /** Annotated word */
  term: string
  /**
   * First gloss body (**compatibility field**).
   *
   * New data keeps glosses in `glosses`; on read always use `primaryGlossOf(a)` / `glossesOf(a)`.
   * This field is kept only for old data and external read/write (export, simple agent writes),
   * and is synced with the primary gloss on write.
   */
  body: string
  /** Omitted means understand (legacy compatibility; newly written marks are always note) */
  kind?: AnnotationKind
  /**
   * Follow-up records of the old "understand". New data attaches follow-ups to each gloss
   * (Gloss.thread); this field is legacy compatibility only.
   */
  thread?: AnnotationTurn[]
  /** Gloss list: a mark may have no gloss, or several */
  glosses?: Gloss[]
  /**
   * Current gloss: the gloss **shown now** at this spot (local state).
   *
   * It and the primary gloss are two independent states: changing the current gloss affects
   * only this spot; changing the primary gloss affects the globally spread occurrences. When
   * the global mark is turned off, this spot returns to the current gloss. Defaults to
   * glosses[0] when omitted.
   */
  primaryGlossId?: string
  /**
   * Primary gloss: in global state, the one used for same-word occurrences **without a
   * separate mark**.
   *
   * Meaningful only when global=true; independent of primaryGlossId, so "set some gloss as
   * primary" does not move which gloss is currently shown at this spot. Falls back to the
   * current gloss when omitted.
   */
  firstGlossId?: string
  /**
   * Global mark: not pinned to a span of text, but to the **term entry**.
   *
   * On render it spreads to every occurrence of the term in the whole text, but **skips spots
   * that already have a local mark** — local marks (and their own current gloss) always take
   * priority. When enabled, `anchor` switches to a term anchor; the precise anchor of the
   * original spot is backed up in `localAnchor` and restored as-is when disabled.
   * Omitted = mark only the current spot.
   */
  global?: boolean
  /** Precise anchor before the global mark was enabled; used to return to the original spot when global is turned off */
  localAnchor?: AnnotationAnchor
  /** Text style (optional) */
  style?: AnnotationStyle
  /** Which PDF page it lands on (1-based); absent for document / web marks */
  pageNum?: number
  /** Highlight rect on the PDF (page percentage); absent for document / web marks */
  rects?: AnnotationRect[]
  createdAt?: number
  /**
   * Which occurrence of the term in the body (0-based). Omitted = first occurrence (legacy
   * compatibility).
   *
   * New data no longer relies on it for positioning: the position is decided by `anchor`. It
   * is kept only for legacy compatibility and occurrence-less "understand" whole-text entries
   * without an anchor.
   */
  occurrence?: number
  /**
   * Precise position. Old data lacks this field; on read, `annotationAnchorOf` infers it from
   * pageNum/rects, occurrence, and term; new writes always carry an anchor.
   */
  anchor?: AnnotationAnchor
}

/**
 * The patch handed off when updating one mark.
 *
 * Why not Partial<Annotation> directly: `global` / `localAnchor` / `style` must be clearly
 * **clearable**, and `undefined` cannot distinguish "not given" from "cleared" in a shallow
 * merge. null means cleared: when turning off global, set localAnchor to null, fall back to
 * the original spot, and delete the backup.
 */
export type AnnotationPatch = Omit<Partial<Annotation>, 'localAnchor' | 'style' | 'firstGlossId'> & {
  localAnchor?: AnnotationAnchor | null
  style?: AnnotationStyle | null
  /** null = clear the primary gloss (when that gloss is deleted) */
  firstGlossId?: string | null
}

/**
 * An inline notepad in a teaching document.
 *
 * The data is recorded entirely on the node (node.notepads), never polluting or altering the
 * teaching document's source (node.docs.teaching).
 */
export interface DocNotepadItem {
  id: string
  content: string
  /** The rendered block in the body after which this is inserted (-1 = top, 0 = after the 0th block, and so on) */
  blockIndex: number
  createdAt: number
  updatedAt: number
  /** Display form: block = occupies a block slot (default, old data zero-migration); inline = floats inside the anchored block, body wraps around */
  mode?: 'block' | 'inline'
  /** Float side in inline form (default left) */
  float?: 'left' | 'right'
  /** Card width in inline form (px; adjusted by drag, persisted on release) */
  width?: number
}

/**
 * One chat message in an AIQA Q&A block.
 */
export interface AiqaChatMessage {
  role: 'user' | 'assistant'
  content: string
  createdAt?: number
}

/**
 * Chat session state of an AIQA Q&A block.
 *
 * Persisted on the KnowledgeNode.aiqaChats view field in `v4/viewTypes`; the data is fully
 * independent of the document body (not written into the document source).
 */
export interface AiqaChatSession {
  id: string
  messages: AiqaChatMessage[]
  updatedAt: number
}

export interface LearningGoal {
  id: string
  title: string
  /** Bidirectional binding to its group chat (mirrors GroupChatRecord.goalId) */
  groupChatId?: string | null
  /**
   * @deprecated Read-only compatibility field for old data. Goal = workspace, no longer
   * bound to any root node / home document; new goals write null. Business judgment always
   * follows `goalId`; do not use it as the default entry anymore.
   */
  rootNodeId: string | null
  question: string
  createdAt: number
  updatedAt: number
}

export const MASTERY_LABEL: Record<MasteryStatus, string> = {
  learning: 'Learning',
  mastered: 'Mastered',
}






