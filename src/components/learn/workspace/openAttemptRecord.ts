/**
 * Open the **answer record** for a single exam attempt.
 *
 * The answer record is not a view inside a tab; it is a standalone HTML file node under the
 * paper node (see learn/v4/attemptNodes): opening it shows that file itself. The old "paper copy"
 * temporary page has been retired (per the 2026-12-15 decision), so this module only opens that
 * file in a tab.
 *
 * Split into its own module to keep LearnWorkspace from growing (it is already at the size gate).
 */
import type { LearnStore, TabRef } from '../../../learn/types'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { attemptNodeId } from '../../../learn/v4/attemptNodes'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { t } from '../../../i18n'

export function openAttemptRecordInTab(args: {
  store: LearnStore
  attemptId: string
  openTab: (ref: TabRef) => void
  onToast: (msg: string) => void
}): void {
  const { store, attemptId, openTab, onToast } = args
  const node = getNodeOfKind(store, attemptNodeId(attemptId), 'file')
  if (!node) {
    onToast(t('Attempt record not generated yet: it will be written after submission'))
    return
  }
  const abs = localPathOfFileNode(store, node)
  if (!abs) {
    onToast(t('Attempt record is not on disk yet; wait a moment and try again'))
    return
  }
  openTab({ kind: 'local', path: abs, title: node.title, fileNodeId: node.id, goalId: node.goalId })
}