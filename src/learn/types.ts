/**
 * Type facade for the learning domain.
 *
 * The former single-file implementation was split by domain into types/ under this directory
 * (node / tabs / media / essay / memory / workflow / store / utils); this file is the single
 * public entry: existing repo-wide imports of `learn/types` (`from '../../learn/types'`, etc.)
 * stay untouched, carried by the **name re-exports** below. tsconfig enables
 * verbatimModuleSyntax — types are re-exported with `export type`, values with `export`, and the
 * two must not be mixed.
 */

/* ---------- Nodes / documents / outline / annotations (types/node) ---------- */
export type {
  MasteryStatus,
  DocKind,
  NodeDocs,
  NoteFile,
  NoteFormat,
  SuperDocFile,
  MethodEntry,
  MethodStore,
  AnnotationKind,
  GlossKind,
  GlossSource,
  Gloss,
  AnnotationStyle,
  AnnotationRect,
  AnnotationAnchor,
  Annotation,
  AnnotationPatch,
  AnnotationTurn,
  DocNotepadItem,
  AiqaChatMessage,
  AiqaChatSession,
  LearningGoal,
} from './types/node'
export type { KnowledgeNode } from './v4/viewTypes'
export {
  DOC_KINDS,
  DOC_LABEL,
  MASTERY_LABEL,
  emptyDocs,
  isDocKind,
} from './types/node'

/* ---------- Tabs / favorites (types/tabs) ---------- */
export type {
  TabRef,
  AgentTabRef,
  DocView,
  WebTabMeta,
  LearnTab,
  LocalFile,
  FavoriteRef,
  FavoriteItem,
} from './types/tabs'

/* ---------- Video / project / file nodes (types/media) ---------- */
export type {
  VideoResource,
  VideoChapter,
  VideoRecap,
  VideoNodeEntity,
  ProjectNodeEntity,
  ProjectPathKind,
  FileNodeKind,
  FileNodeEntity,
} from './types/media'

/* ---------- Memory (types/memory) ---------- */
export type { MemoryType, MemoryItem, MemoryStore, PersonalMemory } from './types/memory'

/* ---------- Workflow (types/workflow) ---------- */
export type { WorkflowEntry, WorkflowBook } from './types/workflow'

/* ---------- Top-level store / scroll (types/store) ---------- */
export type { LearnStore, DocScroll } from './types/store'

/* ---------- Data relay station (types/relay) ---------- */
export type { RelayActor, RelayBook, RelayField, RelayLogEntry, RelayOp, RelayRecord, RelaySnapshot, RelayStore } from './types/relay'
export type { GoalKnowledgeItem } from './types/knowledge'
export type { QuestionBankItem } from './types/questionBank'
/* ---------- Lookup / fallback helpers (types/utils) ---------- */
export { notesOf, docOf, superDocsOf } from './types/utils'

export type { Conversation } from '../agent/types'


