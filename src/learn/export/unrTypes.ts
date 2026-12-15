/**
 * Legacy DTO shapes for the `.unr` share package.
 *
 * These types only serve export/import compatibility; they are not the LearnStore
 * persistence model. Runtime nodes always use NodeRecord / NodeEdge from `v4/types`;
 * new code must not import from here.
 */
import type { NoteFile, OutlineEntry, SuperDocFile } from '../types/node'

/** Legacy free-floating widget pool (export-package shape compat only; the runtime no longer has a detached sub-pool). */
export interface DetachedPool {
  notes: NoteFile[]
  superdocs: SuperDocFile[]
}

/** Legacy free-floating outline entity (export-package shape compat only; there are no outline nodes at runtime, ignored on import) */
export interface OutlineEntity {
  id: string
  goalId: string
  title: string
  intro: string
  children: OutlineEntry[]
  guide?: string
  createdAt: number
  updatedAt: number
}

/** Legacy dependency edge (export-package shape compat only; the runtime unifies on NodeEdge). */
export interface DependencyEdge {
  from: string
  to: string
  createdAt: number
  portKey?: string
}
