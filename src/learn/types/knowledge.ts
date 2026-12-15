/**
 * Goal-level knowledge base type definitions:
 * stored in knowledge.json under the goal directory, shared by every document in the study goal.
 *
 * Since 'annotations unified into the knowledge base', this holds two entry kinds:
 * - entries (no annotation): the old shared gloss;
 * - annotations / marks (with annotation): full data; the node keeps only an annotationIds index.
 */

import type { Annotation } from './node'

export interface GoalKnowledgeItem {
  id: string
  term: string
  summary: string
  sourceNodeId?: string
  /** Source node title snapshot: after the node is deleted the knowledge still survives, and the list can still say where it came from */
  sourceTitle?: string
  createdAt: number
  updatedAt?: number
  /**
   * Full annotation payload: learn / annotation / mark all live here; the node entity stores no
   * body or position. Old entries do not have this field.
   */
  annotation?: Annotation
}
