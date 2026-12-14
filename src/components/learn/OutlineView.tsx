/*
 * 这个文件负责：结构页（页签 kind 'outline'）——**一个目标的节点图**。
 *
 * 结构页默认且只显示拓扑图（见 components/learn/structure/StructureCanvas）。
 * 图是**目标级**的（`docs/{目标}/structure.json`，含坐标表），不是节点级。
 * 页签绑定的那个节点只决定「打开时先看谁」（见 focusTarget）。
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
  /** 这一页属于哪个节点（页签绑定的那个）；图本身按 goalId 取 */
  node?: KnowledgeNode | null
  goalId?: string
  /** 坐标表变了：上层写进 store 并落盘（goalId 由这里补上，调用方只认坐标表） */
  onChangeStructure: (goalId: string, next: StructureMap) => void
  /** 文档那一侧的动作（点标题打开教学文档 / 笔记 / 超级文档） */
  docs: NodeDocActions
  /** 考试那一侧的动作（点试卷标题开考试窗口） */
  exams: ExamActions
  onToast?: (msg: string) => void
  /** 外部指定的聚焦目标（如 chip 路由） */
  focusTarget?: { nodeId: string; nonce: number } | null
  onFocusHandled?: () => void
  /** 新节点出现在可视区域：浮层记下来，关闭时批量已读 */
  onNewNodeVisible?: (nodeUuid: string) => void
  /** 浮层是否在前台；隐藏期间暂停自动已读记录 */
  active?: boolean
  /** 统一通道：节点的建 / 删 / 连 / 改名（宿主用 V4 算子落地，与 agent 同一条路） */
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
   * 结构画布：一个目标一张拓扑图。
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
