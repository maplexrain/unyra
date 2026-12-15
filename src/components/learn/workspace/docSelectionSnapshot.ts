/**
 * Snapshot of the body text selection in browse mode (DocSelectionSnapshot): after the user
 * selects text in the body, raising the Vim colon command bar or a dialog moves focus to the
 * input and can collapse or lose window.getSelection(); this module maintains the latest
 * snapshot while the body selection is active, for stable consumption by :mark, :comment,
 * :know, :study, :ask commands.
 */

import { visibleDocBody } from '../../../lib/docDom'
import { annotationTargetsAtRange, selectionTerm, occurrenceAt } from '../../../lib/annotation'
import { mapRangeToSource } from '../../../lib/sourceMap'
import { focusedGroup } from '../../../learn/groups'
import { nodeById } from '../../../learn/v4/view'
import type { AnnotationAnchor, LearnStore } from '../../../learn/types'

export interface DocSelectionSnapshot {
  nodeId: string
  term: string
  text: string
  occurrence: number
  /** Which segment the selection lands in (the doc anchor when mapped to source text successfully) */
  anchor?: AnnotationAnchor
  /** Id of the annotation actually touched in the selection: unmark deletes only it, not by term */
  markId?: string
  hasMark: boolean
  timestamp: number
}

let currentSnapshot: DocSelectionSnapshot | null = null

/** Update the body selection snapshot */
export function setDocSelectionSnapshot(snapshot: DocSelectionSnapshot | null): void {
  currentSnapshot = snapshot
}

/** Get the last saved body selection snapshot (valid for 30 seconds, to prevent stale selections from other pages being used) */
export function getDocSelectionSnapshot(): DocSelectionSnapshot | null {
  if (!currentSnapshot) return null
  if (Date.now() - currentSnapshot.timestamp > 30000) {
    currentSnapshot = null
    return null
  }
  return currentSnapshot
}

/** Clear the current body selection snapshot */
export function clearDocSelectionSnapshot(): void {
  currentSnapshot = null
}

/**
 * Capture the current body selection. If it is valid, update and return the latest snapshot; if
 * focus has entered an input / command bar and the selection is collapsed, fall back to the
 * last saved valid snapshot.
 */
export function captureOrGetDocSelection(store: LearnStore): DocSelectionSnapshot | null {
  const body = visibleDocBody()
  const sel = window.getSelection()

  // 1. Try to capture from the current real DOM selection
  if (body && sel && !sel.isCollapsed && sel.rangeCount > 0) {
    const range = sel.getRangeAt(0)
    if (body.contains(range.commonAncestorContainer)) {
      const text = range.toString().trim()
      if (text) {
        const term = selectionTerm(range) || text
        const group = store?.docArea ? focusedGroup(store.docArea) : null
        const activeTab = group?.tabs.find((t) => t.id === group.active)
        let nodeId: string | null = null
        if (activeTab?.ref && (activeTab.ref.kind === 'teach' || activeTab.ref.kind === 'note')) {
          nodeId = (activeTab.ref as any).nodeId
        } else {
          nodeId = store?.activeNodeId ?? null
        }

        if (nodeId) {
          const occurrence = occurrenceAt(body, term, range)
          // The mark span actually touched in the selection (by data-anno-id), no longer guessing by term
          const targets = annotationTargetsAtRange(body, range)
          const mark = targets.find((target) => target.mark)
          const content = nodeById(store, nodeId)?.docs.teaching ?? ''
          const loc = content ? mapRangeToSource(body, range, content) : null
          const anchor: AnnotationAnchor = loc
            ? {
                type: 'doc',
                start: loc.start,
                end: loc.end,
                quote: term,
                ...(loc.start > 0 ? { prefix: content.slice(Math.max(0, loc.start - 24), loc.start) } : {}),
                ...(loc.end < content.length
                  ? { suffix: content.slice(loc.end, Math.min(content.length, loc.end + 24)) }
                  : {}),
              }
            : { type: 'term', term, occurrence }

          const snapshot: DocSelectionSnapshot = {
            nodeId,
            term,
            text,
            occurrence,
            anchor,
            ...(mark?.id ? { markId: mark.id } : {}),
            hasMark: !!mark,
            timestamp: Date.now(),
          }
          currentSnapshot = snapshot
          return snapshot
        }
      }
    }
  }

  // 2. Current selection cannot be read directly (e.g. focus in the global Vim command input): fall back to the cached snapshot
  return getDocSelectionSnapshot()
}
