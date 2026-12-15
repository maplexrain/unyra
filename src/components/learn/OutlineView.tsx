/*
 * This file owns the structure page (tab kind 'outline') — **one target's node graph**.
 *
 * The structure page defaults to and shows only the topology graph (see
 * components/learn/structure/StructureCanvas). The graph is **goal-level** (`docs/{goal}/
 * structure.json`, including the coordinate table), not node-level. The tab's bound node only
 * decides 'who to look at first on open' (see focusTarget).
 */

import { memo, useCallback } from 'react'
import type { KnowledgeNode, LearnStore } from '../../learn/types'
import type { StructureMap } from '../../learn/structure'
import type { ExamActions, NodeDocActions } from './explorer/types'
import { StructureCanvas, type StructureCanvasProps } from './structure/StructureCanvas'

export type CanvasChannelProps = Pick<
  StructureCanvasProps,
  | 'onCreateNode'
  | 'onCreateFilePreset'
  | 'onDeleteNode'
  | 'onConnect'
  | 'onDisconnect'
  | 'onAddToGroup'
  | 'onRemoveFromGroup'
  | 'onRenameNote'
  | 'onRenameNode'
  | 'onBindVideo'
  | 'onOpenVideo'
  | 'onOpenVideoNode'
  | 'onUpdateVideoNode'
  | 'onGenerateDoc'
  | 'onLearnConcept'
  | 'onGenerateClassroom'
  | 'onGenerateFileContent'
  | 'onSyncExamFile'
  | 'onSetProjectPath'
  | 'onOpenProjectFile'
  | 'onBindFile'
  | 'onBindWebUrl'
  | 'onOpenFileNode'
  | 'onMarkNodeSeen'
>

export interface OutlineViewProps {
  store: LearnStore
  /** Which node this page belongs to (the bound one); the graph itself is fetched by goalId. */
  node?: KnowledgeNode | null
  goalId?: string
  /** Coordinate table changed: the upper layer writes it to the store and persists (goalId is filled in here; the caller only recognizes the table). */
  onChangeStructure: (goalId: string, next: StructureMap) => void
  /** Document-side actions (click the title to open study doc / note / super doc). */
  docs: NodeDocActions
  /** Exam-side actions (click the test-paper title to open the exam window). */
  exams: ExamActions
  onToast?: (msg: string) => void
  /** Externally specified focus target (e.g. chip route). */
  focusTarget?: { nodeId: string; nonce: number } | null
  onFocusHandled?: () => void
  /** New nodes appear in the visible area: the overlay records them, and marks them read in bulk on close. */
  onNewNodeVisible?: (nodeUuid: string) => void
  /** Whether the overlay is in front; auto-read recording pauses while hidden. */
  active?: boolean
  /** Unified channel: node create / delete / connect / rename (the host lands it with V4 operators, same path as the agent). */
  channel: CanvasChannelProps
}

function sameOutlineView(prev: OutlineViewProps, next: OutlineViewProps): boolean {
  if (prev.goalId !== next.goalId) return false
  if (prev.node !== next.node) return false
  if (prev.store.structure !== next.store.structure) return false
  if (prev.store !== next.store) return false
  if (prev.docs !== next.docs || prev.exams !== next.exams) return false
  if (prev.channel !== next.channel) return false
  if (prev.focusTarget !== next.focusTarget) return false
  if (prev.onNewNodeVisible !== next.onNewNodeVisible) return false
  if (prev.active !== next.active) return false
  return true
}

export default memo(function OutlineView({
  store,
  node,
  goalId: propGoalId,
  onChangeStructure,
  docs,
  exams,
  onToast,
  focusTarget,
  onFocusHandled,
  onNewNodeVisible,
  active = true,
  channel,
}: OutlineViewProps) {
  const goalId = propGoalId || node?.goalId || ''

  /**
   * Structure canvas: one topology graph per goal.
   */
  const change = useCallback(
    (next: StructureMap) => onChangeStructure(goalId, next),
    [onChangeStructure, goalId],
  )

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-paper">
      <div className="relative min-h-0 flex-1">
        <StructureCanvas
          store={store}
          goalId={goalId}
          onChange={change}
          docs={docs}
          exams={exams}
          onToast={onToast}
          focusTarget={focusTarget}
          onFocusHandled={onFocusHandled}
          onNewNodeVisible={onNewNodeVisible}
          active={active}
          {...channel}
        />
      </div>
    </div>
  )
}, sameOutlineView)
