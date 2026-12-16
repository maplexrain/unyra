/**
 * Shared shapes and predicates for explorer modules: actions for documents under a node, actions on
 * the exam side, what the learning-status tip needs, which row a context menu targets (MenuTarget /
 * MenuState), the menu's own props, and the 'is this paper still waiting to be wrapped up' predicate.
 * Rows, menu and shell all use them; putting them in any side would make a component file export
 * non-components, tripping oxlint's react/only-export-components, so this file stands alone.
 */
import type { Exam, ExamAttempt } from '../../../learn/exam'
import type { KnowledgeNode, LocalFile } from '../../../learn/types'
import type { TabRef } from '../../../learn/types'

/**
 * Actions for those documents under a node. Collected into one object passed down rather than a
 * pile of props: from sidebar to each row it passes three layers (Section → NodeRow → child NodeRow),
 * and scattered props would eventually leak one.
 */
export interface NodeDocActions {
  /** Open a node's learning document (click on the learning-doc row; same as 'switch to this node'). */
  onOpenTeach: (nodeId: string) => void
  /** Open a goal's outline page (interactive page, see OutlineView; a separate thing from the teaching doc). */
  onOpenOutline: (nodeId: string) => void
  /** Let the tutor plan / rearrange a goal's outline (built-in workflow 'generate outline'). */
  onReplanOutline: (nodeId: string) => void
  /** Create a note and open it immediately (name assigned by learn/notes, default 'note', disambiguated by a sequence number on collision). */
  onNewNote: (nodeId: string) => void
  /**
   * Create a **project**: open a directory layer under the node's workspace directory (real on-disk,
   * inline rename follows on completion). The project mounts under the target node (visible when
   * expanding the goal in the explorer); its files are all internal files.
   */
  onNewProject: (nodeId: string) => void
  /** Add a paper: run the built-in workflow 'compose paper'; the tutor first asks type and difficulty. */
  onNewExam: (nodeId: string) => void
  /**
   * Create a super doc: run the built-in workflow 'super lab'. shellName is the name of the extra
   * super-doc entity on the canvas (entity first: drag out creates the shell) — when given, the
   * workflow writes into this shell, no new name; from entries like the context menu there is no
   * shell, and the tutor asks the user for a name.
   */
  onNewSuperDoc: (nodeId: string, shellName?: string) => void
  onOpenNote: (nodeId: string, name: string) => void
  onRenameNote: (nodeId: string, from: string, to: string) => void
  onDeleteNote: (nodeId: string, name: string) => void
  onOpenSuperDoc: (nodeId: string, name: string) => void
  onDeleteSuperDoc: (nodeId: string, name: string) => void
  /** Open a read-only copy of one attempt (paper + answers + grading + wrong-answer walkthrough). */
  onOpenAttempt: (nodeId: string, examId: string, attemptId: string) => void
  /**
   * Locate in the system file manager: a note gives **that .md** (it is a standalone file); paper
   * and super doc give **this node's document file** — those two live in node data, with no own file.
   */
  onReveal: (nodeId: string, what: { kind: 'note' | 'node'; note?: string }) => void
  /**
   * Export one document (formerly attached to the floating-group button in the document area; that
   * button is gone).
   *
   * It takes the **tab identity** (TabRef), not the nodeId: the exported object is 'the one shown in
   * the focused slot' (dialog and export file are both computed from it, see exportMeta in
   * LearnWorkspace), so the upper layer opens and activates this one first, then opens the export
   * dialog.
   */
  onExport: (ref: TabRef) => void
  /** Export the whole goal as a binary share package (.unr). */
  onExportGoal?: (goalId: string) => void
}

/**
 * Actions on the exam side.
 *
 * They used to live in the 'paper' tip at the top right of the document area; after that button was
 * deleted they moved here: **starting an exam is an action only the user can do** (the tutor has no
 * api to open an exam window), so it must not disappear along with the button.
 */
export interface ExamActions {
  /** Start an exam: open a standalone exam window (if another is in progress, the upper layer warns). */
  onStart: (nodeId: string, examId: string) => void
  /** Manually rerun 'grading + walkthrough': for when the tutor broke off mid-way, or no Key was configured then; examId pins the object being graded (right-clicked whichever paper grades that one). */
  onGrade: (nodeId: string, examId?: string) => void
  /** Delete a paper (two-tier confirmation popped by the upper layer). */
  onDelete: (exam: Exam) => void
  /** Open a read-only copy tab of one attempt (paper + answers + grading + wrong-answer walkthrough). */
  onOpenRecord: (nodeId: string, examId: string, attemptId: string) => void
  /** Id of the paper currently being attempted: that row shows only 'back to exam'. */
  liveExamId: string | null
  /** Tutor is grading / walking through: that button shows progress and is disabled. */
  grading: boolean
}

/**
 * Which row the context menu acts on. There is **one** menu (pinned to the pointer, clamped into the
 * viewport), but there are nine row kinds — each row gives what that kind of thing can do.
 *
 * 'teach' is the **learning-doc row**, 'outline' is the **outline row** (outline sits above the
 * learning doc, each its own row): both are forced-bound to the node (see NodeRow); the menu has no
 * 'delete document' — deleting the learning doc deletes the node itself, and the outline is the
 * node's other body file.
 * 'folder' is the **document directory row** (the combined holding layer of note / paper / super
 * doc); the menu offers three kinds of 'new'.
 */
export type MenuTarget =
  /**
   * Node row. root = it is the **goal node** (root node): the goal row's menu has only 'open outline /
   * new project / open in explorer / delete' — teaching doc, export, the three 'new' items and
   * learning status are all **node-level** actions; goal-level things are managed centrally by the
   * outline page (user decision: those six items were removed from the goal node menu).
   */
  | { kind: 'node'; node: KnowledgeNode; root?: boolean }
  | { kind: 'teach'; node: KnowledgeNode }
  | { kind: 'outline'; node: KnowledgeNode }
  | { kind: 'folder'; node: KnowledgeNode; folder: 'docs' }
  | { kind: 'note'; node: KnowledgeNode; noteId: string; name: string }
  | { kind: 'super'; node: KnowledgeNode; superId: string; name: string }
  | { kind: 'exam'; node: KnowledgeNode; exam: Exam }
  | { kind: 'attempt'; node: KnowledgeNode; exam: Exam; attempt: ExamAttempt }
  | { kind: 'local'; file: LocalFile }
  /**
   * Real files / subdirectories in the workspace directory: rel relative to the current user
   * (docs/…/workspace/…, see learn/workspace). dir distinguishes directory from file (only directories
   * get 'new' in the menu); root draws only on the 'workspace' root row — that row has no rename
   * (the name follows the node title; changing it on disk gets reverted on the next move).
   */
  | { kind: 'ws'; node: KnowledgeNode; rel: string; dir: boolean; root?: boolean }

/** Context-menu state: position is viewport coordinates, target is the row it acts on. */
export interface MenuState {
  x: number
  y: number
  target: MenuTarget
}

/** Is this paper still waiting to be wrapped up (pending grading, or graded but missing walkthrough) — same criterion as examNeedingWork in learn/exam. */
/*
 * Shared by two component files like the types above (RowMenu decides whether to show 'have the
 * tutor grade'; the DocRow paper row draws that 'pending grading' badge), so it lives with the types.
 */
export function examNeedsWork(exam: Exam): boolean {
  return exam.attempts.some((a) => a.status === 'submitted' || (a.status === 'graded' && !a.explanation))
}

/**
 * The cluster of workspace actions (create/rename real files / directories; disk IO is on the host
 * side, see wsActions in LearnWorkspace). The tree only draws and relays: what is changed / created
 * really lands on the node directory's workspace/.
 */
export interface WsActions {
  /** The path currently being inline-renamed (null = not renaming). */
  renaming: string | null
  /** End inline rename (called after cancel or commit). */
  endRename: () => void
  /** Enter inline rename ('rename' in the menu). */
  startRename: (rel: string) => void
  /** Create a subdirectory / file under a directory (real on disk; auto-enters inline rename after creation). */
  create: (dirRel: string, kind: 'dir' | 'file') => void
  /** Real rename (move; never overwrite an existing target; illegal name / collision is explained by the host via toast). */
  rename: (fromRel: string, toRel: string) => void
  /** Drag-move / copy to a directory (Ctrl = copy; collision auto-avoided; moving a directory into itself is rejected by the host). */
  transfer: (fromRel: string, toDirRel: string, copy: boolean) => void
}

/** What the row's context menu needs (see RowMenu): the menu's current position and target row + what that row kind can do. */
export interface RowMenuProps {
  menu: MenuState
  onClose: () => void
  onRevealNode: (nodeId: string) => void
  /** Locate a real file / subdirectory in the workspace directory (docs/…/workspace/…, see learn/workspace). */
  onRevealWs: (rel: string) => void
  /** Workspace create and rename (real files / directories). */
  ws: WsActions
  onDeleteNode: (nodeId: string) => void
  /** Explicitly delete an entire learning goal (goal row menu; kept fully separate from deleting one document node). */
  onDeleteGoal: (goalId: string) => void
  onRemoveLocal: (path: string) => void
  onRevealLocal: (path: string) => void
  onStartRename: (nodeId: string, name: string) => void
  docs: NodeDocActions
  exams: ExamActions
}
