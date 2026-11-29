/**
 * 这个文件负责：知识树里的一行——节点本身（文字点击切到该目标的页签组 / 展开的图标按钮）、
 * 以及展开后的内容。
 *
 * **目标节点（isRoot）**：展开只显示工作区内容（平铺，不再有「工作区」那一层），
 * 不再递归下级节点——下级节点与它们的文档全交给大纲页管理（需求原文：
 * 「资源管理器的目标节点下不再显示子目标节点，其功能将被根目标节点大纲替代」）。
 *
 * **非目标节点**：这一版已经不再从树里进入（目标下只看得到工作区），
 * 但保留这条渲染分支是为了「大纲里跳过来时高亮那一行」等复用路径。
 */
import { useState, useEffect, memo } from 'react'
import { ChevronRight, ListTree, Loader2 } from 'lucide-react'
import type { KnowledgeNode, LearnStore, TabRef } from '../../../learn/types'
import { nodeById, prereqIds } from '../../../learn/v4/view'
import type { Exam } from '../../../learn/exam'
import { getExamsOfNode, getNoteNodesOfDoc, getSuperdocsOfDoc } from '../../../learn/v4/selectors'
import { STATUS_META } from '../mastery'
import StatusBranch from '../StatusBranch'
import { Collapse, Indent } from './Folder'
import { subscribeReveal } from './reveal'
import { DocRow, ExamList, NoteRenameRow } from './DocRow'
import { WorkspaceFlat, WorkspaceRow } from './WorkspaceRow'
import type { ExamActions, MenuTarget, NodeDocActions, WsActions } from './types'
import { chipJson, type ChipPayload } from '../../../lib/chipSyntax'
import { nodeDocPath } from '../../../learn/store/assets'
import { listUserDir } from '../../../lib/storage'
import { wsRelOf } from '../../../learn/workspace'
import { subscribeWsChanged } from './wsChanges'
import { t } from '../../../i18n'

interface NodeRowProps {
  node: KnowledgeNode
  store: LearnStore
  /** 这一行是不是**目标**（根节点）：展开只列工作区内容、文字点击切目标页签组 */
  isRoot?: boolean
  isOpen: (id: string) => boolean
  onToggle: (id: string) => void
  activeNodeId: string | null
  activeTab: TabRef | null
  /** 当前活动目标 id：目标行拿它判「是不是我正在看的那个目标」 */
  activeGoalId?: string | null
  busyNodeId: string | null
  onSelectNode: (id: string) => void
  /** 点目标节点文字：切到它的目标页签组（不再打开教学文档，见 LearnWorkspace 的 openGoalGroup） */
  onSelectGoal?: (id: string) => void
  onOpenMenu: (x: number, y: number, target: MenuTarget) => void
  docs: NodeDocActions
  exams: ExamActions
  renamingNote: string | null
  onEndRename: () => void
  onOpenWs: (rel: string) => void
  ws: WsActions
}

function areNodeRowPropsEqual(prev: NodeRowProps, next: NodeRowProps): boolean {
  if (prev.node !== next.node) return false
  if (prev.isRoot !== next.isRoot) return false
  if (prev.renamingNote !== next.renamingNote) return false
  if (prev.ws !== next.ws || prev.docs !== next.docs || prev.exams !== next.exams) return false
  if (prev.onToggle !== next.onToggle || prev.onSelectNode !== next.onSelectNode || prev.onOpenMenu !== next.onOpenMenu) return false
  if (prev.onSelectGoal !== next.onSelectGoal) return false

  const nodeId = next.node.id
  const wasActive = prev.activeNodeId === nodeId
  const isActive = next.activeNodeId === nodeId
  if (wasActive !== isActive) return false

  const wasGoal = prev.activeGoalId === next.node.goalId
  const isGoal = next.activeGoalId === next.node.goalId
  if (wasGoal !== isGoal) return false

  const wasBusy = prev.busyNodeId === nodeId
  const isBusy = next.busyNodeId === nodeId
  if (wasBusy !== isBusy) return false

  if (prev.isOpen(nodeId) !== next.isOpen(nodeId)) return false

  const prevTabRelates = prev.activeTab && 'nodeId' in prev.activeTab && prev.activeTab.nodeId === nodeId
  const nextTabRelates = next.activeTab && 'nodeId' in next.activeTab && next.activeTab.nodeId === nodeId
  if (prevTabRelates || nextTabRelates) {
    if (prev.activeTab !== next.activeTab) return false
  }

  if (prev.store.edges !== next.store.edges) return false

  return true
}

function NodeRowComponent({
  node,
  store,
  isRoot = false,
  isOpen,
  onToggle,
  activeNodeId,
  activeTab,
  activeGoalId,
  busyNodeId,
  onSelectNode,
  onSelectGoal,
  onOpenMenu,
  docs,
  exams,
  renamingNote,
  onEndRename,
  onOpenWs,
  ws,
}: NodeRowProps) {
  const open = isOpen(node.id)
  const children = prereqIds(store, node.id)
    .map((id) => nodeById(store, id))
    .filter((n): n is KnowledgeNode => !!n)
  const active = node.id === activeNodeId
  /** 目标行：它是不是当前正在看的那个目标（决定文字的高亮） */
  const goalActive = isRoot && !!activeGoalId && activeGoalId === node.goalId
  const meta = STATUS_META[node.status]
  const generating = busyNodeId === node.id
  const notes = getNoteNodesOfDoc(store, node.id)
  const nodeExams = getExamsOfNode(store, node.id).map(
    (e) =>
      ({
        id: e.id,
        nodeId: node.id,
        goalId: e.goalId,
        title: e.title,
        ...e.data,
        createdAt: e.createdAt,
      }) as unknown as Exam,
  )
  const superdocs = getSuperdocsOfDoc(store, node.id)
  /** 三样文档合起来的份数：若为 0 则不渲染文档区域，避免空文档目录 */
  const docTotal = notes.length + nodeExams.length + superdocs.length
  /** 展开着历次考试的那一份试卷 id；null = 都收着 */
  const [openExam, setOpenExam] = useState<string | null>(null)
  /** 焦点格是「这个节点的哪份文档」——教学文档 / 大纲 / 笔记 / 超级文档各行自己比一遍 */
  const teachActive = activeTab?.kind === 'teach' && activeTab.nodeId === node.id
  const outlineActive = activeTab?.kind === 'outline' && activeTab.nodeId === node.id
  const nodeTitle = node.title || t('未命名')
  /**
   * 目标行的文字点击：切到它的目标页签组（不再开教学文档）。
   *
   * 兜底到 onSelectNode（打开教学文档）只在没有给 onSelectGoal 时发生——
   * 那是不该出现的调用方，行为退回到老样子总好过点了没反应。
   */
  const clickText = (): void => {
    if (isRoot && onSelectGoal) onSelectGoal(node.id)
    else onSelectNode(node.id)
  }
  /** 目标行的文字提示：说的是「切到它的页签组」，不再是「打开文档」 */
  const textHint = isRoot ? t('切到「{0}」的目标页签组（结构与它的教学文档）', nodeTitle) : t('打开学习文档「{0}」', nodeTitle)

  const wsBase = isRoot ? wsRelOf(store, node.id) : null
  const [hasWsFiles, setHasWsFiles] = useState(false)
  useEffect(() => {
    if (!isRoot || !wsBase) {
      setHasWsFiles(false)
      return
    }
    let alive = true
    const check = () => {
      void listUserDir(wsBase).then((list) => {
        if (alive) setHasWsFiles(list.length > 0)
      })
    }
    check()
    const off = subscribeWsChanged(check)
    return () => {
      alive = false
      off()
    }
  }, [isRoot, wsBase])

  // 定位广播轮到这个节点：开出正在看的那份试卷的历次考试。
  useEffect(
    () =>
      subscribeReveal((req) => {
        const exam = req.exams.find((e) => e.nodeId === node.id)
        if (exam) setOpenExam(exam.examId)
      }),
    [node.id],
  )

  /**
   * 这个节点底下的东西能拖出去的那几份引用（见 lib/chipSyntax 的 ChipPayload）：
   * 拖到页签栏开成页签、拖到对话输入框变成一枚引用。nodeId 宿主都知道，一并带上，
   * 打开时免于按路径反查（见 learn/chipRef）。
   */
  const teachChip = (): ChipPayload => ({
    type: 'doc',
    nodeId: node.id,
    path: nodeDocPath(store, node.id, { kind: 'teaching' }) ?? undefined,
    title: nodeTitle,
  })
  const outlineChip = (): ChipPayload => ({
    type: 'outline',
    nodeId: node.id,
    path: nodeDocPath(store, node.id, { kind: 'outline' }) ?? undefined,
    title: nodeTitle,
  })
  const noteChip = (name: string): ChipPayload => ({
    type: 'note',
    nodeId: node.id,
    note: name,
    path: nodeDocPath(store, node.id, { kind: 'note', note: name }) ?? undefined,
    title: name,
  })
  const superChip = (name: string): ChipPayload => ({
    type: 'super',
    nodeId: node.id,
    name,
    path: nodeDocPath(store, node.id, { kind: 'teaching' }) ?? undefined,
    title: name,
  })

  return (
    <div>
      <div className="mb-0.5">
        <div
          role="button"
          tabIndex={0}
          data-reveal={`row:doc:teach:${node.id}`}
          /*
           * 点目标节点行 = 直接打开大纲。
           * 点非目标节点行 = 展开 / 收起子级。
           */
          onClick={() => {
            if (isRoot) {
              if (onSelectGoal) onSelectGoal(node.id)
              else docs.onOpenOutline(node.id)
            } else {
              onToggle(node.id)
            }
          }}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-moji-chip', chipJson(isRoot ? outlineChip() : teachChip()))
            e.dataTransfer.effectAllowed = 'copy'
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              if (isRoot) {
                if (onSelectGoal) onSelectGoal(node.id)
                else docs.onOpenOutline(node.id)
              } else {
                onToggle(node.id)
              }
            }
          }}
          onContextMenu={(e) => {
            /*
             * 只弹菜单，不顺手打开这个节点（用户定的）：右键是在问「这一行能做什么」，
             * 不是「把它打开」。root 标出这是**目标节点**——它的菜单与普通节点不一样
             * （教学文档 / 导出 / 三样新建 / 学习状态都从目标行撤了，见 RowMenu）。
             */
            e.preventDefault()
            onOpenMenu(e.clientX, e.clientY, { kind: 'node', node, root: isRoot })
          }}
          className={'group flex cursor-pointer items-center gap-1 rounded-md py-1 pl-1.5 pr-1.5 transition ' +
            (active ? 'bg-line/60' : 'hover:bg-line/40')}
        >
          {isRoot ? (
            hasWsFiles ? (
              <button
                type="button"
                title={open ? t('收起') : t('展开工作区')}
                onClick={(e) => {
                  e.stopPropagation()
                  onToggle(node.id)
                }}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-faint transition hover:bg-line/70 hover:text-ink"
              >
                <ChevronRight
                  size={13}
                  className={
                    'transition-transform duration-200 ease-out motion-reduce:transition-none ' +
                    (open ? 'rotate-90' : '')
                  }
                />
              </button>
            ) : (
              <span className="w-4 shrink-0" />
            )
          ) : (
            <button
              type="button"
              title={open ? t('收起') : t('展开（文档、工作区与下级节点）')}
              onClick={(e) => {
                e.stopPropagation()
                onToggle(node.id)
              }}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-faint transition hover:bg-line/70 hover:text-ink"
            >
              <ChevronRight
                size={13}
                className={
                  'transition-transform duration-200 ease-out motion-reduce:transition-none ' +
                  (open ? 'rotate-90' : '')
                }
              />
            </button>
          )}

          {/*
            掌握状态：标题前的一棵小分支（配色见 mastery 的 STATUS_META）。
          */}
          <span className="flex shrink-0 items-center" title={t(meta.label)}>
            <StatusBranch size={12} className={meta.mark} />
          </span>

          {/*
            节点文字：目标行点它 = 切到该目标的页签组；其余节点仍是打开教学文档。
            点击独立于整行的展开折叠（展开/收起交给左边那颗小箭头与整行空白区）。
          */}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span
                role="link"
                tabIndex={0}
                title={textHint}
                onClick={(e) => {
                  e.stopPropagation()
                  clickText()
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.stopPropagation()
                    clickText()
                  }
                }}
                className={
                  'min-w-0 max-w-full truncate text-[13px] transition cursor-pointer select-none ' +
                  (teachActive || goalActive
                    ? 'font-semibold text-seal underline underline-offset-2'
                    : active
                      ? 'font-semibold text-ink-strong hover:text-seal hover:underline'
                      : 'font-medium text-ink hover:text-seal hover:underline')
                }
              >
                {nodeTitle}
              </span>
              {generating && <Loader2 size={11} className="shrink-0 animate-spin text-ink-faint" />}
            </span>
          </span>

          {/*
            大纲按钮：右对齐的图标按钮，点击打开大纲，右键弹出大纲专属菜单。
            目标行直接点击整行即可打开大纲，因此不再重复渲染该按钮。
          */}
          {!isRoot && (
            <button
              type="button"
              data-reveal={`row:doc:outline:${node.id}`}
              title={t('打开「{0}」的结构页', nodeTitle)}
              aria-label={t('结构')}
              onClick={(e) => {
                e.stopPropagation()
                docs.onOpenOutline(node.id)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onOpenMenu(e.clientX, e.clientY, { kind: 'outline', node })
              }}
              draggable
              onDragStart={(e) => {
                e.stopPropagation()
                e.dataTransfer.setData('application/x-moji-chip', chipJson(outlineChip()))
                e.dataTransfer.effectAllowed = 'copy'
              }}
              className={
                'flex h-5 w-5 shrink-0 items-center justify-center rounded transition ' +
                (outlineActive
                  ? 'bg-seal/15 text-seal'
                  : 'text-ink-faint hover:bg-line/70 hover:text-seal')
              }
            >
              <ListTree size={12} />
            </button>
          )}
        </div>
      </div>

      {/*
        展开项。
        - **目标行**：只有工作区内容（平铺，不再有「工作区」那一层，也不列下级节点）——
          笔记 / 试卷 / 超级文档都由大纲页管（需求原文），树里不再重复一遍。
        - 其余节点：文档 → 工作区 → 下级节点（保留原有形态）。
      */}
      <Collapse open={open}>
        {isRoot ? (
          <WorkspaceFlat store={store} node={node} ws={ws} onOpenMenu={onOpenMenu} onOpen={onOpenWs} onTransfer={ws.transfer} />
        ) : (
          <>
            {docTotal > 0 && (
              <Indent>
                {notes.map((n) =>
                  renamingNote === n.title ? (
                    <NoteRenameRow
                      key={'note:' + n.title}
                      initial={n.title}
                      onCancel={onEndRename}
                      onCommit={(next) => {
                        onEndRename()
                        const name = next.trim()
                        if (name && name !== n.title) docs.onRenameNote(node.id, n.title, name)
                      }}
                    />
                  ) : (
                    <DocRow
                      key={'note:' + n.title}
                      kind="note"
                      label={n.title}
                      hint={t('打开笔记「{0}」（右键：改名 / 在资源管理器中打开 / 删除）', n.title)}
                      active={activeTab?.kind === 'note' && activeTab.nodeId === n.id}
                      revealKey={`row:doc:note:${node.id}:${n.title}`}
                      dragChip={() => noteChip(n.title)}
                      onClick={() => docs.onOpenNote(node.id, n.title)}
                      onMenu={(x, y) => onOpenMenu(x, y, { kind: 'note', node, noteId: n.id, name: n.title })}
                    />
                  ),
                )}
                <ExamList
                  nodeExams={nodeExams}
                  node={node}
                  docs={docs}
                  exams={exams}
                  activeTab={activeTab}
                  openExam={openExam}
                  setOpenExam={setOpenExam}
                  onOpenMenu={onOpenMenu}
                />
                {superdocs.map((d) => (
                  <DocRow
                    key={'super:' + d.title}
                    kind="super"
                    label={d.title}
                    hint={t('打开超级文档「{0}」（右键：在资源管理器中打开 / 删除）', d.title)}
                    active={activeTab?.kind === 'super' && activeTab.nodeId === d.id}
                    revealKey={`row:doc:super:${node.id}:${d.title}`}
                    dragChip={() => superChip(d.title)}
                    onClick={() => docs.onOpenSuperDoc(node.id, d.title)}
                    onMenu={(x, y) => onOpenMenu(x, y, { kind: 'super', node, superId: d.id, name: d.title })}
                  />
                ))}
              </Indent>
            )}

            {/*
              工作区目录：这一行只在**非目标节点**上出现（目标节点走上面的 WorkspaceFlat）
            */}
            <WorkspaceRow node={node} store={store} ws={ws} onOpenMenu={onOpenMenu} onOpen={onOpenWs} onTransfer={ws.transfer} />

            {children.map((child) => (
              <Indent key={child.id}>
                <NodeRow
                  node={child}
                  store={store}
                  isOpen={isOpen}
                  onToggle={onToggle}
                  activeNodeId={activeNodeId}
                  activeTab={activeTab}
                  activeGoalId={activeGoalId}
                  busyNodeId={busyNodeId}
                  onSelectNode={onSelectNode}
                  {...(onSelectGoal ? { onSelectGoal } : {})}
                  onOpenMenu={onOpenMenu}
                  docs={docs}
                  exams={exams}
                  renamingNote={renamingNote}
                  onEndRename={onEndRename}
                  onOpenWs={onOpenWs}
                  ws={ws}
                />
              </Indent>
            ))}
          </>
        )}
      </Collapse>
    </div>
  )
}

export const NodeRow = memo(NodeRowComponent, areNodeRowPropsEqual)

