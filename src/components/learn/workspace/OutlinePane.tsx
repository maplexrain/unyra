/*
 * This file owns a **persistent structure pane (infinite-canvas node graph)**.
 *
 * Why persistent: the canvas holds a camera (pan / zoom), node cards, and edges; destroying
 * and rebuilding on tab switch would lose 'which block I was just looking at'. Switching away
 * only hides it; switching back restores it with zero delay.
 *
 * Why memo + sameOutlinePane freeze: when inactive it freezes completely and does not
 * re-layout on the parent LearnWorkspace's frequent store/state changes; the freeze lifts and
 * the latest state renders only when active becomes true.
 */

import { memo } from 'react'
import type { KnowledgeNode, LearnStore } from '../../../learn/types'
import type { StructureMap } from '../../../learn/structure'
import type { ExamActions, NodeDocActions } from '../explorer/types'
import OutlineView, { type CanvasChannelProps } from '../OutlineView'

export interface OutlinePaneProps {
  active: boolean
  tabId: string
  store: LearnStore
  node?: KnowledgeNode | null
  goalId: string
  onChangeStructure: (goalId: string, next: StructureMap) => void
  docs: NodeDocActions
  exams: ExamActions
  onToast?: (msg: string) => void
  focusTarget?: { nodeId: string; nonce: number } | null
  onFocusHandled?: () => void
  /** Unified channel: node create / delete / connect / rename (same path as the agent's api.node) */
  channel: CanvasChannelProps
}

function sameOutlinePane(prev: OutlinePaneProps, next: OutlinePaneProps): boolean {
  if (prev.goalId !== next.goalId) return false
  // Active-state change (show / hide toggle): must re-render to switch className and hidden attribute
  if (prev.active !== next.active || prev.tabId !== next.tabId) return false

  // Hidden state: freeze completely! Do not recompute graph and edges on any store/node change
  if (!next.active) {
    if (next.focusTarget && next.focusTarget !== prev.focusTarget) return false
    return true
  }

  // Active state: re-render only when externally focused nodes, the graph, or node data change
  if (prev.focusTarget !== next.focusTarget) return false
  if (prev.node !== next.node) return false
  if (prev.channel !== next.channel) return false
  if (prev.store.structure !== next.store.structure) return false
  if (prev.store !== next.store) return false

  return true
}

export const OutlinePane = memo(function OutlinePane({
  active,
  tabId: _tabId,
  store,
  node,
  goalId,
  onChangeStructure,
  docs,
  exams,
  onToast,
  focusTarget,
  onFocusHandled,
  channel,
}: OutlinePaneProps) {
  return (
    <div
      data-outline-pane={active ? 'active' : 'idle'}
      className={active ? 'relative flex min-h-0 flex-1 flex-col' : 'hidden'}
      {...(!active ? { hidden: true } : {})}
    >
      <OutlineView
        store={store}
        node={node}
        goalId={goalId}
        onChangeStructure={onChangeStructure}
        docs={docs}
        exams={exams}
        onToast={onToast}
        focusTarget={focusTarget}
        onFocusHandled={onFocusHandled}
        channel={channel}
      />
    </div>
  )
}, sameOutlinePane)
