/*
 * 这个文件负责：结构页（页签 kind 'outline'）——**一个目标的节点图**。
 *
 * 结构页默认且只显示拓扑图（见 components/learn/structure/StructureCanvas）。
 * 大纲树退成**二级视图**：在拓扑图里右键一份教学文档，选「以该节点为根看大纲树」，
 * 才按这份文档为根打开横向思维导图（见 components/learn/outline/MindmapView）。
 * 根文档只是当前这一次查看的起点，不是目标入口，也不落盘。
 *
 * 图是**目标级**的（`docs/{目标}/structure.json`，含坐标表），不是节点级。
 * 页签绑定的那个节点只决定「打开时先看谁」（见 focusTarget）。
 */

import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, FolderTree, Layers, X } from 'lucide-react'
import type { KnowledgeNode, LearnStore } from '../../learn/types'
import { nodeById } from '../../learn/v4/view'
import { getGoalDocNodes } from '../../learn/v4/selectors'
import { childrenOf } from '../../learn/v4/graph'
import type { StructureMap } from '../../learn/structure'
import { t } from '../../i18n'
import type { ExamActions, NodeDocActions } from './explorer/types'
import { StructureCanvas, type StructureCanvasProps } from './structure/StructureCanvas'
import MindmapView from './outline/MindmapView'

export type CanvasChannelProps = Pick<
  StructureCanvasProps,
  | 'onCreateNode'
  | 'onDeleteNode'
  | 'onConnect'
  | 'onDisconnect'
  | 'onAddToGroup'
  | 'onRemoveFromGroup'
  | 'onCreateChildDoc'
  | 'onRenameNote'
  | 'onAddOutlineEntry'
  | 'onDeleteOutlineEntry'
  | 'onBindVideo'
  | 'onOpenVideo'
  | 'onOpenVideoNode'
  | 'onUpdateVideoNode'
  | 'onGenerateDoc'
  | 'onGenerateOutline'
  | 'onGenerateClassroom'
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
  const docNodes = useMemo(
    () => getGoalDocNodes(store, goalId).flatMap((r) => nodeById(store, r.id) ?? []),
    [store, goalId],
  )
  /** 二级大纲树的根：只活在这次查看里，不写 structure，也不影响拓扑图。 */
  const [treeRootId, setTreeRootId] = useState<string | null>(null)
  const treeRoot = useMemo(
    () => (treeRootId ? docNodes.find((n) => n.id === treeRootId) ?? null : null),
    [docNodes, treeRootId],
  )

  /**
   * 渲染子域栈：只存 owner 节点 id，不写 store。
   * 每一层都是一个 StructureCanvas，父层保持挂载（inert + 不可见），
   * 这样进子域不会销毁父域的相机 / 布局 / 选中态。
   */
  const [scopeTrail, setScopeTrail] = useState<string[]>([])

  useEffect(() => {
    setScopeTrail([])
  }, [goalId])

  /** 目标里删了 owner、或它已经没有后代了：从第一个失效层开始整段退回。 */
  useEffect(() => {
    setScopeTrail((prev) => {
      if (!prev.length) return prev
      const firstInvalid = prev.findIndex((id) => {
        const node = store.nodes[id]
        return !node || node.goalId !== goalId || childrenOf(store, id).length === 0
      })
      return firstInvalid < 0 ? prev : prev.slice(0, firstInvalid)
    })
  }, [store, goalId])

  const scopeItems = useMemo(
    () =>
      scopeTrail.flatMap((id) => {
        const node = store.nodes[id]
        return node ? [{ id, title: node.title || t('未命名节点') }] : []
      }),
    [scopeTrail, store.nodes],
  )

  const enterScope = useCallback((ownerNodeId: string, _ownerTitle?: string) => {
    setScopeTrail((prev) => (prev.includes(ownerNodeId) ? prev : [...prev, ownerNodeId]))
  }, [])

  const leaveScope = useCallback(() => {
    setScopeTrail((prev) => prev.slice(0, -1))
  }, [])

  const jumpScope = useCallback((depth: number) => {
    setScopeTrail((prev) => prev.slice(0, Math.max(0, depth)))
  }, [])

  const change = useCallback(
    (next: StructureMap) => onChangeStructure(goalId, next),
    [onChangeStructure, goalId],
  )

  const openOutlineTree = useCallback((nodeId: string) => {
    setTreeRootId(nodeId)
  }, [])

  const scopeLayers = [null, ...scopeTrail]
  const activeLayer = scopeLayers.length - 1

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-paper">
      <div className="relative min-h-0 flex-1">
        {scopeLayers.map((ownerId, index) => {
          const top = index === activeLayer
          return (
            <div
              key={ownerId ?? '__root__'}
              data-scope-layer={ownerId ?? 'root'}
              className={top ? 'absolute inset-0 z-10' : 'invisible pointer-events-none absolute inset-0'}
              inert={!top}
              aria-hidden={!top}
            >
              <StructureCanvas
                store={store}
                goalId={goalId}
                scopeOwnerId={ownerId}
                onEnterScope={enterScope}
                onChange={change}
                docs={docs}
                exams={exams}
                onToast={onToast}
                focusTarget={top ? focusTarget : null}
                onFocusHandled={top ? onFocusHandled : undefined}
                onNewNodeVisible={top ? onNewNodeVisible : undefined}
                active={active && top}
                onOpenDocOutlineTree={openOutlineTree}
                {...channel}
              />
            </div>
          )
        })}

        {scopeTrail.length > 0 && (
          <div className="absolute bottom-4 left-4 z-30 flex max-w-[60%] items-center gap-1 rounded-xl border border-line/60 bg-card/90 px-2 py-1.5 text-[11px] text-ink-soft shadow-sm backdrop-blur">
            <button
              type="button"
              title={t('返回根作用域')}
              className="flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-line/50 hover:text-ink-strong"
              onClick={() => jumpScope(0)}
            >
              <ChevronLeft size={12} />
              <span>{t('根域')}</span>
            </button>
            {scopeItems.map((item, index) => (
              <span key={item.id} className="flex min-w-0 items-center gap-1">
                <ChevronRight size={11} className="shrink-0 text-ink-faint" />
                <button
                  type="button"
                  title={item.title}
                  className={`flex min-w-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-line/50 hover:text-ink-strong ${
                    index === scopeItems.length - 1 ? 'text-seal' : ''
                  }`}
                  onClick={() => jumpScope(index + 1)}
                >
                  {index === scopeItems.length - 1 && <Layers size={11} className="shrink-0" />}
                  <span className="truncate">{item.title}</span>
                </button>
              </span>
            ))}
            <span className="ml-1 shrink-0 rounded-full bg-line/40 px-1.5 py-0.5 text-[9.5px] text-ink-faint">
              {t('子域')}
            </span>
            <button
              type="button"
              title={t('返回上一级')}
              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-ink-faint transition-colors hover:bg-line/60 hover:text-ink"
              onClick={leaveScope}
            >
              <X size={12} />
            </button>
          </div>
        )}
        {treeRoot ? (
          <div className="absolute inset-0 z-40 flex flex-col bg-card/95 backdrop-blur-sm">
            <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-seal/12 text-seal">
                <FolderTree size={14} />
              </span>
              <span className="min-w-0 truncate text-[13px] font-medium text-ink-strong" title={treeRoot.title}>
                {treeRoot.title || t('未命名文档')}
              </span>
              <span className="shrink-0 rounded-full bg-line/50 px-2 py-0.5 text-[10.5px] text-ink-faint">
                {t('以这份文档为根的大纲树')}
              </span>
              <button
                type="button"
                onClick={() => setTreeRootId(null)}
                className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/60 hover:text-ink"
                title={t('关闭大纲树')}
              >
                <X size={15} />
              </button>
            </div>
            <div className="relative min-h-0 flex-1">
              <MindmapView
                store={store}
                node={treeRoot}
                readOnly
                docs={docs}
                exams={exams}
                onOpenNode={(nodeId: string) => {
                  setTreeRootId(null)
                  docs.onOpenTeach(nodeId)
                }}
                focusTarget={focusTarget}
                onFocusHandled={onFocusHandled}
              />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}, sameOutlineView)
