/*
 * This file owns: deriving what one document should show **purely as functions** from the
 * store + tabs (body, node, view, title, draft, exam copy).
 *
 * The focused group and every other group follow the same rules here: the copy in the
 * component (pane) and the copy rendered per group (renderGroup) both call it — writing it
 * twice guarantees one side is forgotten later, and that kind of bug shows as "left group
 * switched the source, right group did not follow", the hardest to spot.
 */

import type {
  DocView,
  KnowledgeNode,
  LearnStore,
  LearnTab,
  NoteFile,
  SuperDocFile,
  TabRef,
} from '../../../learn/types'
import { docOf, emptyDocs } from '../../../learn/types'
import { draftOf } from '../../../learn/drafts'
import { hasDedicatedFileView, isMediaFile, isPdfFile, tabNodeId, tabTitle, viewOf } from '../../../learn/tabs'
import { groupOf, type DocGroup, type DocWorkspace } from '../../../learn/groups'
import { nodeById } from '../../../learn/v4/view'
import { getNodeOfKind, getNodesByGoal } from '../../../learn/v4/selectors'
import type { DocSource } from '../NodeNote'

/**
 * The body for one tab (when the draft area has unsaved changes, use that changed version).
 *
 * Same criteria as docSource below; factored out so **the resident panes** can also compute
 * per their own tab instead of only the current tab being resolvable. The body of local files
 * / superdocs / exam copies is not decided by the node; callers guard in front (see docSource
 * and paneOf).
 */
export function sourceOf(store: LearnStore, tab: LearnTab, node: KnowledgeNode): DocSource | null {
  const staged = draftOf(store.drafts, tab.id)
  if (tab.ref.kind === 'note') {
    const found = noteEntityOf(store, tab.ref)
    if (!found) return null
    return { kind: 'note', note: found.note.name, format: found.note.format, content: staged ?? found.note.content }
  }
  return { kind: 'teaching', content: staged ?? docOf(node, 'teaching') }
}

/**
 * Note nodes have been deleted: old note tabs no longer resolve an entity. Existing note
 * content has migrated to .md files under @files/notes/…, opened by the file tab.
 */
export function noteEntityOf(
  _store: LearnStore,
  _ref: { kind: 'note'; nodeId: string },
): { note: NoteFile; host: KnowledgeNode | null; goalId: string } | null {
  return null
}

/**
 * **Substitute node** for a floating note: the tab's surrounding mechanisms (scroll memory,
 * dossier locating, context ownership) all recognize something shaped like a node — give it
 * a minimal stub (the id is the note's own id, goalId records which goal pool it belongs to);
 * document-layer capabilities such as annotation / concept actions are naturally absent
 * (empty arrays look up nothing).
 */
function stubNodeOf(note: NoteFile, goalId: string): KnowledgeNode {
  const now = Date.now()
  return {
    id: note.id,
    title: note.name,
    key: note.name.trim().toLowerCase(),
    description: '',
    docs: emptyDocs(),
    notes: [],
    annotations: [],
    status: 'learning',
    origin: 'user',
    goalId,
    createdAt: note.createdAt || now,
    updatedAt: note.updatedAt || now,
  }
}

/**
 * Whether the body this tab points to is an **empty note**.
 *
 * Only notes: a teaching document being empty mostly means the tutor is about to write there,
 * where the "to be written" hint in preview is more useful than a blank source. The draft
 * copy counts too (a note half-edited then emptied should not be treated as "never written").
 * It decides two things, see viewOf in tabs and previewable in DocFloat: default to the edit
 * view, and gray out the preview button.
 */
export function emptyNote(store: LearnStore, tab: LearnTab | null): boolean {
  if (!tab || tab.ref.kind !== 'note') return false
  const found = noteEntityOf(store, tab.ref)
  if (!found) return false
  const staged = draftOf(store.drafts, tab.id)
  return !(staged ?? found.note.content).trim()
}

/** Derived values for the document in one group (see paneInfo) */
export interface DocPaneInfo {
  /** This group; undefined when the group id points to a group that no longer exists */
  group: DocGroup | undefined
  /** The tab currently shown in this group; null for an empty slot */
  tab: LearnTab | null
  node: KnowledgeNode | null
  source: DocSource | null
  superDoc: SuperDocFile | null
  view: DocView
  draft: string | undefined
  title: string
  previewable: boolean
  /** This group is a note that has never been written (an empty preview has no meaning; see emptyNote) */
  emptyNote: boolean
}

/**
 * Compute "everything derived from the current tab" for one group (body, node, view, title,
 * draft…).
 *
 * All pure functions; the only inputs are the store and the group id, so the focused group and
 * the rest follow the **same rules**. The copy in the component (pane) and the per-group render
 * copy (renderGroup) both call it — writing it twice guarantees one side is forgotten later,
 * and that bug shows as "left group switched the source, right group did not follow", the
 * hardest to spot.
 */
export function paneInfo(
  store: LearnStore,
  docs: DocWorkspace,
  groupId: string,
  examTitle: (examId: string, attemptId: string) => string | undefined,
  /**
   * Force showing this tab instead of the group's active tab.
   *
   * One purpose only: in the side-pane layout the right column shows the **pane's own active**
   * (see workspace/agentPane), separate from the global active — the left chat column is the
   * global active, the right body is this tab. Both paths go through this one function, so the
   * rule "body, view, and title change together when switching tabs" does not split apart.
   */
  activeOverrideId?: string,
): DocPaneInfo {
  const group = groupOf(docs, groupId)
  const activeId = activeOverrideId ?? group?.active
  const tab = group ? (group.tabs.find((t) => t.id === activeId) ?? null) : null
  // A note tab's node has two faces: bound = host; floating = the note's own substitute stub (see noteEntityOf)
  const noteEntity = tab?.ref.kind === 'note' ? noteEntityOf(store, tab.ref) : null
  const nodeId = tab ? tabNodeId(tab.ref) : null
  const node = noteEntity
    ? (noteEntity.host ?? stubNodeOf(noteEntity.note, noteEntity.goalId))
    : nodeId
      ? (nodeById(store, nodeId) ?? null)
      : null
  // Local files, superdocs, exam copies, and outline tabs do not go through this: their body is
  // not decided by the node (DocSource kinds are the Markdown world's types; mixing one in
  // would render it as a note; the outline tab is an interactive page for structured data,
  // wired separately by the render layer, see the outline branch of renderGroup)
  const source =
    tab &&
    node &&
    tab.ref.kind !== 'local' &&
    tab.ref.kind !== 'super' &&
    tab.ref.kind !== 'exam' &&
    tab.ref.kind !== 'outline' &&
    tab.ref.kind !== 'web' &&
    tab.ref.kind !== 'blank' &&
    tab.ref.kind !== 'draft'
      ? sourceOf(store, tab, node)
      : null
  const empty = emptyNote(store, tab)
  const superRec = tab?.ref.kind === 'super' ? getNodeOfKind(store, tab.ref.nodeId, 'superdoc') : undefined
  const superDoc =
    superRec
      ? ({
          id: superRec.id,
          name: superRec.title,
          html: superRec.data.html,
          createdAt: superRec.createdAt,
          updatedAt: superRec.updatedAt,
        } as SuperDocFile)
      : null
  const dedicatedFileView = !!tab && (
    (tab.ref.kind === 'local' && hasDedicatedFileView(tab.ref.path)) ||
    (tab.ref.kind === 'ws' && hasDedicatedFileView(tab.ref.seg))
  )
  return {
    group,
    tab,
    node,
    source,
    superDoc,
    view: tab ? viewOf(tab, empty) : 'preview',
    draft: draftOf(store.drafts, tab?.id ?? null),
    title: tab ? tabTitle(tab.ref, (id) => nodeById(store, id)?.title, examTitle) : '',
    // An empty note is still previewable (it is just a blank sheet); this is different from "this file cannot be previewed" — the button's wording differs.
    // A new-file tab is also not previewable: it has no kind yet, so there is no "what it renders as" to speak of (see learn/tabs viewOf)
    previewable:
      !!tab &&
      tab.ref.kind !== 'web' &&
      tab.ref.kind !== 'blank' &&
      tab.ref.kind !== 'draft' &&
      !empty &&
      !dedicatedFileView &&
      // Plain text also has a read-only preview (LocalDoc renders the source as-is); media and dedicated binary pages excepted
      (tab.ref.kind === 'local' ? !isMediaFile(tab.ref.path) : true),
    emptyNote: empty,
  }
}

/**
 * What the exam-copy tab points to: the exam + that one attempt (see ExamCopyView). If the
 * exam is deleted, it is a pair of nulls — the tab stays, and the body says it is gone.
 */
/**
 * Whether this group draws the left tool strip (DocFloat), and whether the body box should
 * yield a 50px column for it.
 *
 * Criteria are centralized here so "draw the strip" and "yield space" always share one source
 * — writing them twice on two sides sooner or later yields an ownerless empty column or a
 * strip pressing on the body. The hard-coded kinds are not drawn: no button is meaningful on a
 * media view; system pages (settings/usage/schedule/user/terminal…) are self-contained;
 * non-previewable files (PDF etc.) are strictly read-only; classroom and video are immersive
 * canvases.
 */
export function hasDocFloat(dg: DocPaneInfo): boolean {
  const tab = dg.tab
  if (!tab || dg.view === 'media') return false
  const ref = tab.ref
  // PDF browsing pages are not drawn: strictly read-only (both the local file and workspace file paths can land on a PDF)
  if (ref.kind === 'local' && isPdfFile(ref.path)) return false
  if (ref.kind === 'ws' && isPdfFile(ref.seg)) return false
  // The DOCX editor / EPUB browser bring their own toolbars; read/edit switching has no meaning for them
  if (ref.kind === 'local' && hasDedicatedFileView(ref.path)) return false
  if (ref.kind === 'ws' && hasDedicatedFileView(ref.seg)) return false
  return !NO_FLOAT_KINDS.has(ref.kind)
}

/** Tab kinds that do not draw the left tool strip (rationale: see hasDocFloat) */
const NO_FLOAT_KINDS: ReadonlySet<TabRef['kind']> = new Set<TabRef['kind']>([
  'web',
  'settings',
  'usage',
  'schedule',
  'mind',
  // Single-agent settings page: it brings its own header and seven tabs; nothing for the strip to attach to
  'agentProfile',
  'outline',
  // New-file page: that strip would cover the "Save…" button on the right of the header (reported by a user)
  'draft',
  // Video learning page (experimental): read/edit switching has no meaning for the player (decided by a user)
  'video',
  // Interactive classroom: immersive standalone canvas and stage page
  'classroom',
  // Agent page: it is the chat itself
  'agentTeam',
  // Knowledge base: app-level two-pane reading console, no document-style outline/view tools
  'knowledge',
  // Sponsors list page: it is a thank-you roster
  'sponsors',
  // User center page: personal and account configuration page
  'user',
  // Terminal console: full-screen immersive terminal interface
  'terminal',
  // Vim learning page: study and reference manual
  'vim',
  // Blank page: nothing there to attach a tool to
  'blank',
])


/** The node and body one tab should render; anything that is not markdown body (teach/note) has nothing resident */
export function paneOf(store: LearnStore, tab: LearnTab): { node: KnowledgeNode; source: DocSource } | null {
  if (tab.ref.kind !== 'teach' && tab.ref.kind !== 'note') return null
  if (tab.ref.kind === 'note') {
    const found = noteEntityOf(store, tab.ref)
    if (!found) return null
    const node = found.host ?? stubNodeOf(found.note, found.goalId)
    const source = sourceOf(store, tab, node)
    return source ? { node, source } : null
  }
  const node = nodeById(store, tab.ref.nodeId)
  if (!node) return null
  const source = sourceOf(store, tab, node)
  return source ? { node, source } : null
}

/**
 * The **saved** body of one teaching document / note tab.
 *
 * Do not substitute `paneOf(...).source.content`: sourceOf's rule is "use the draft when
 * present", so an editing tab actually gets the unsaved version. The editor uses "draft vs
 * saved" to judge "whether this is a fake change differing only by CRLF"; using the draft as
 * baseline makes the two identical, and the cleanup effect calls onChange every turn, which
 * pushes the edit path into a setState self-feedback loop.
 */
export function savedContentOfPane(store: LearnStore, tab: LearnTab, node: KnowledgeNode): string {
  if (tab.ref.kind === 'note') return noteEntityOf(store, tab.ref)?.note.content ?? ''
  if (tab.ref.kind === 'teach') return docOf(node, 'teaching')
  return ''
}

const conceptKeysCache = new WeakMap<KnowledgeNode[], Map<string, Set<string>>>()

/** Node keys already existing under the same goal: learning links in the body split into "created / not created" by this */
export function conceptKeysOf(store: LearnStore, node: KnowledgeNode): Set<string> {
  const goalNodes = getNodesByGoal(store, node.goalId)
  const nodesKey = goalNodes as unknown as KnowledgeNode[]
  let goalMap = conceptKeysCache.get(nodesKey)
  if (!goalMap) {
    goalMap = new Map<string, Set<string>>()
    conceptKeysCache.set(nodesKey, goalMap)
  }
  let cached = goalMap.get(node.goalId)
  if (!cached) {
    cached = new Set(goalNodes.map((n) => n.title.trim().toLowerCase()))
    goalMap.set(node.goalId, cached)
  }
  return cached
}

/** One resident body: group + tab + the node and body it computes (see ResidentPane in GroupBodyCtx) */
export interface ResidentDocPane {
  group: string
  tab: LearnTab
  node: KnowledgeNode
  source: DocSource
}

/**
 * In the side-pane layout, **the right-column tab itself must also enter the resident list**
 * (the "side pane does not render the document" reported by the user 2026-12-02).
 *
 * Resident slots recognize only two things: "each group's active tab" (see activeIdsOf in
 * learn/groups) and "recently shown" (see touchRecent in learn/resident). The side-pane tab
 * is neither — the left chat column is this group's global active, and "recently shown" is an
 * in-memory snapshot that is **empty after a restart**. So the right-column tab has no resident
 * pane: tab strip present, left strip present, body entirely blank.
 *
 * The node/source already computed by paneInfo are added as one resident pane; if already
 * resident it is returned as-is (deduped by tab id, no second copy painted).
 */
export function withPaneResident(
  groupId: string,
  info: DocPaneInfo,
  panes: readonly ResidentDocPane[],
): readonly ResidentDocPane[] {
  const tab = info.tab
  if (!tab || !info.node || !info.source) return panes
  if (panes.some((p) => p.tab.id === tab.id)) return panes
  return [...panes, { group: groupId, tab, node: info.node, source: info.source }]
}