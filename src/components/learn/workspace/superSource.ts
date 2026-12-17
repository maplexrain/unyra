import type { DocView, LearnStore, TabRef } from '../../../learn/types'
import { findTab } from '../../../learn/groups'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'

type OpenTab = (ref: TabRef, preferredView?: DocView) => void

/**
 * Super docs and classrooms are file-backed viewers, not EditorTabLayer documents.
 * Entering edit mode opens their underlying local file in the source editor, matching
 * the viewer's "Edit source" button; the viewer tab itself always stays in preview.
 *
 * Returns true when the request was handled (or intentionally ignored because the
 * backing file is missing), false when the caller should patch the tab view normally.
 */
export function openViewerSourceInTab(
  store: LearnStore,
  tabId: string,
  view: DocView,
  openTab: OpenTab,
): boolean {
  if (view !== 'source') return false
  const tab = findTab(store.docArea, tabId)
  if (!tab || (tab.ref.kind !== 'super' && tab.ref.kind !== 'classroom')) return false
  const fn = getNodeOfKind(store, tab.ref.nodeId, 'file')
  const abs = fn?.data.fileKind === 'local' ? localPathOfFileNode(store, fn) : null
  if (fn && abs) {
    openTab(
      {
        kind: 'local',
        path: abs,
        title: fn.title,
        fileNodeId: fn.id,
        goalId: fn.goalId,
      },
      'source',
    )
  }
  return true
}