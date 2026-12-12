/**
 * 结构画布的卡片渲染（外壳）：把 displayCards 逐张铺开——卡片根（定位、状态、阴影）、
 * 头部（cards/CardHeader）、按类型分派的卡面（cards/*Body）、两端的把手（cards/CardPorts）、
 * 卡外的便条。视口外的卡只渲染轻量占位。
 *
 * 纯展示件：逐项 props + 内联回调，状态全部由宿主持有。
 * 视觉（色调 / 圆角 / 阴影 / 动效）全部在 styles/topology.css，这里只挂类名与 data-kind；
 * 几何（宽度、高度、标题行高度、目标项行高）由 learn/v4/canvasMetrics.ts 说了算，本文件不改。
 */

import { Fragment, memo, useCallback } from 'react'
import type { CSSProperties, Dispatch, RefObject, SetStateAction } from 'react'
import type { Annotation, FileNodeKind, LearnStore } from '../../../learn/types'
import type { HeightOf } from '../../../learn/structure'
import { cardWidthOf } from '../../../learn/structure'
import type { NodeKind } from '../../../learn/v4/types'
import type { ExamActions, NodeDocActions } from '../explorer/types'
import { outlineUuid } from '../../../learn/outlineId'
import { t } from '../../../i18n'
import type { ChannelResult, MenuState } from './canvasTypes'
import { NOTE_SUMMARY_CARD_H } from './structureView/cardMetrics'
import type { ProjDirState, ProjRow } from './canvasProjectTrees'
import { requestAnnotationJump } from '../annotationJump'
import { toneOf, toneStyleOf, type CanvasEdge, type CardView } from './structureView'
import { FileCardRow, VideoCardRow } from './CanvasCardRows'
import { WebCardRow } from './WebCardRow'
import { CardHeader, CardMeta } from './cards/CardHeader'
import { CardPorts } from './cards/CardPorts'
import { NodeFocusButton } from './NodeFocusButton'
import { DocBody } from './cards/DocBody'
import { ExamBody } from './cards/ExamBody'
import { OutlineBody } from './cards/OutlineBody'
import { GroupBody } from './cards/GroupBody'
import { ProjectBody } from './cards/ProjectBody'
import type { SlotEditState } from './cards/types'

export type { SlotEditState }

/** 稳定的空数组：卡片没有注解时不要每次 render 都造一个新的，否则 CardHeader 的 memo 白挂 */
const EMPTY_ANNOTATIONS: Annotation[] = []
/**
 * 卡片根的 inline style 按「卡片对象 + 实际高度」缓存：拖动时只有被拖的卡会换
 * 对象（displayCards 里那几张被 spread），其余 80 多张复用同一个 style 对象，
 * React 就不会在每次 dragover 里把 80 多个 host style 全部重写一遍。
 */
const cardStyleCache = new WeakMap<CardView, { h: number; style: CSSProperties }>()

export interface CanvasCardsProps {
  displayCards: CardView[]
  selectedId: string | null
  /** 准星聚焦的根节点；null = 没有聚焦，所有卡片正常 */
  focusRootId: string | null
  onFocusNode: (uuid: string) => void
  multiIds: Set<string> | null
  /** 准星聚焦后，根节点的上下游闭包；null = 不聚焦，所有卡片正常 */
  focusIds: Set<string> | null
  height: HeightOf
  /** 拖动中的节点位置（只在本地，松手才写回坐标表）；整组拖时 moves 带上每一张的新位置 */
  draft: { id: string; x: number; y: number; moves?: Record<string, { x: number; y: number }> } | null
  /** 跳转后闪一下的那张卡（900ms 后清掉） */
  flashId: string | null
  /** 从列表拖出 / 连线时高亮**能当落点**的卡（null = 没有手势） */
  candidateIds: Set<string> | null
  /** 新手教学开着没有（教学假数据要整卡渲染） */
  tourOpen: boolean
  viewportBox: { left: number; top: number; right: number; bottom: number } | null
  /** 有上游边的卡 uuid 集合（未接入树的文档置灰提示） */
  upstreamEdgeSet: Set<string>
  /** exam / superdoc 的宿主文档 uuid 缓存（空白卡上生成按钮用） */
  leafOwnerCache: Map<string, string | null>
  byId: Map<string, CardView>
  edges: CanvasEdge[]
  store: LearnStore
  goalId: string
  docs: NodeDocActions
  exams: ExamActions
  editingSlot: SlotEditState | null
  setEditingSlot: Dispatch<SetStateAction<SlotEditState | null>>
  /** Escape 退出的那一拍先翻 true，onBlur 看到就不提交 */
  cancelledEditRef: RefObject<boolean>
  commitEditingSlot: (targetSlot: { uuid: string; slotKey: string; originalTitle: string }, newText: string) => void
  addingSlotUuid: string | null
  setAddingSlotUuid: Dispatch<SetStateAction<string | null>>
  addingSlotText: string
  setAddingSlotText: Dispatch<SetStateAction<string>>
  /** 同上：Escape 取消新建目标项 */
  cancelledAddRef: RefObject<boolean>
  commitAddingSlot: (outlineUuid: string, text: string) => void
  /** 指针停在某个目标项上：对应的那条子文档连线发光 */
  setHoverSlot: Dispatch<SetStateAction<{ parentId: string; key: string } | null>>
  setMenu: Dispatch<SetStateAction<MenuState | null>>
  setMenuText: Dispatch<SetStateAction<string>>
  onRenameOutlineEntry?: (outlineUuid: string, slotKey: string, nextTitle: string) => void
  onDeleteOutlineEntry?: (outlineUuid: string, slotKey: string) => void
  /** 从归纳卡移除一行引用（不动节点本身） */
  onRemoveFromGroup?: (groupUuid: string, memberUuid: string) => void
  onGenerateOutline?: (docUuid: string) => void
  onGenerateDoc?: (nodeUuid: string, hint?: string) => void
  projExpanded: Record<string, Set<string>>
  projTrees: Record<string, Record<string, ProjDirState>>
  projTreeRows: (uuid: string) => ProjRow[]
  toggleProjRoot: (uuid: string) => void
  toggleProjDir: (uuid: string, dirPath: string) => void
  onOpenProjectFile?: (absPath: string) => void
  onUpdateVideoNode?: (nodeUuid: string, patch: { input?: string; title?: string; titleCustomized?: boolean }) => ChannelResult
  onGenerateClassroom?: (classroomId: string) => void
  /** 打开网页节点页签：注解统计里点条目时先开页，再靠 annotationJump 定位 */
  onOpenFileNode?: (nodeUuid: string) => void
  onBindFile?: (nodeUuid: string, patch: { fileKind?: FileNodeKind; url?: string; title?: string; titleCustomized?: boolean; pathBound?: boolean; manualPath?: boolean }) => ChannelResult
  /** 待绑定的网页卡：把卡面输入框里的地址写进节点（写一次就锁死，见 learn/v4/kinds/web） */
  onBindWebUrl?: (nodeUuid: string, raw: string) => ChannelResult
  /** 用户按到一张卡：清掉这张卡的新节点标记（创建时自动选中不算） */
  onMarkNodeSeen?: (nodeUuid: string) => void
  onToast?: (msg: string) => void
}

/** 教学假数据里的那几张卡：新手教学靠 data-tour-node 找它们挖洞 */
const TOUR_NODE_ATTR: Record<string, string> = {
  'tour-mock-entry-doc': 'entry-doc',
  'tour-mock-outline': 'outline',
  'tour-mock-video': 'video',
  'tour-mock-exam': 'exam',
  'tour-mock-note': 'note',
  'tour-mock-superdoc': 'superdoc',
}

export const CanvasCards = memo(function CanvasCards({
  displayCards,
  selectedId,
  focusRootId,
  onFocusNode,
  multiIds,
  focusIds,
  height,
  draft,
  flashId,
  candidateIds,
  tourOpen,
  viewportBox,
  upstreamEdgeSet,
  leafOwnerCache,
  byId,
  edges,
  store,
  goalId,
  docs,
  exams,
  editingSlot,
  setEditingSlot,
  cancelledEditRef,
  commitEditingSlot,
  addingSlotUuid,
  setAddingSlotUuid,
  addingSlotText,
  setAddingSlotText,
  cancelledAddRef,
  commitAddingSlot,
  setHoverSlot,
  setMenu,
  setMenuText,
  onRenameOutlineEntry,
  onDeleteOutlineEntry,
  onRemoveFromGroup,
  onGenerateOutline,
  onGenerateDoc,
  projExpanded,
  projTrees,
  projTreeRows,
  toggleProjRoot,
  toggleProjDir,
  onOpenProjectFile,
  onUpdateVideoNode,
  onGenerateClassroom,
  onOpenFileNode,
  onBindFile,
  onBindWebUrl,
  onMarkNodeSeen,
  onToast,
}: CanvasCardsProps) {
  const onOpenTeach = docs.onOpenTeach
  /**
   * 点拓扑卡上的某条注解：先把请求放进队列，再打开对应页签。
   * 打开是异步的，目标文档 / 网页挂载后会自己消费请求：locate 滚过去闪一下，
   * edit 直接打开这条注解的输入框。
   */
  const openAnnotation = useCallback(
    (card: CardView, annotation: Annotation, action: 'locate' | 'edit'): void => {
      if (card.kind === 'web') {
        requestAnnotationJump(card.uuid, annotation, 'web', action)
        if (onOpenFileNode) onOpenFileNode(card.uuid)
        else onToast?.(t('无法打开网页节点'))
        return
      }
      if (card.kind === 'file' && card.file?.fileKind === 'local') {
        requestAnnotationJump(card.uuid, annotation, 'file', action)
        if (onOpenFileNode) onOpenFileNode(card.uuid)
        else onToast?.(t('无法打开文件节点'))
        return
      }
      requestAnnotationJump(card.uuid, annotation, 'teaching', action)
      onOpenTeach(card.uuid)
    },
    [onOpenTeach, onOpenFileNode, onToast],
  )

  return (
    <>
      {displayCards.map((card) => {
        const selected = selectedId === card.uuid
        const multi = multiIds?.has(card.uuid) ?? false
        const dimmed = focusIds !== null && !focusIds.has(card.uuid)
        const h = height(card)
        const slots = card.slots ?? []
        const lifted = !!draft && (draft.id === card.uuid || (draft.moves !== undefined && card.uuid in draft.moves))
        /*
         * 树的上游：线可能落在文档卡上，也可能落在大纲卡上（接大纲的嵌套子级）。
         * 没接进树的置灰提示（游离）；每张文档卡都可能有上游，没有“入口根”豁免。
         */
        const hasUpstream = upstreamEdgeSet.has(card.uuid) || upstreamEdgeSet.has(outlineUuid(card.uuid))
        const unassigned = card.kind === 'doc' && !hasUpstream
        const leafOwnerNodeId = leafOwnerCache.get(card.uuid) ?? null

        const isWebCard =
          card.kind === 'file' &&
          (card.file?.fileKind === 'web' ||
            /^(https?:\/\/|\/\/)/i.test(card.file?.url ?? '') ||
            (card.file?.url ?? '').includes('://'))
        // 网页节点是独立类型（见 learn/v4/kinds/web）：卡面上只说「哪一页」，不显示 url
        const isWebNode = card.kind === 'web'
        /** 徽章与色调按哪个类型画：文件卡绑了网址就按网页画 */
        const tone: NodeKind = isWebCard ? 'web' : card.kind
        const annotations = card.annotations ?? EMPTY_ANNOTATIONS
        const showAnnotStats = (card.kind === 'doc' || isWebNode || (card.kind === 'file' && card.file?.fileKind === 'local')) && annotations.length > 0

        // 视口包围盒裁剪：视口外的普通卡片仅渲染轻量占位容器，削减数千个复杂子 DOM
        const inView =
          !viewportBox ||
          (card.x <= viewportBox.right &&
            card.x + cardWidthOf(card.kind) >= viewportBox.left &&
            card.y <= viewportBox.bottom &&
            card.y + h >= viewportBox.top)
        const mustRender =
          inView ||
          selected ||
          multi ||
          lifted ||
          flashId === card.uuid ||
          (candidateIds?.has(card.uuid) ?? false) ||
          tourOpen
        const tourNode = TOUR_NODE_ATTR[card.uuid]

        return (
          <Fragment key={card.uuid}>
            <div
              data-node-id={card.uuid}
              {...(tourNode ? { 'data-tour-node': tourNode } : {})}
              data-kind={tone}
              onPointerDownCapture={card.isNew ? () => onMarkNodeSeen?.(card.uuid) : undefined}
              className={`topo-card absolute flex flex-col ${toneOf(tone)} ${card.blank ? 'is-blank' : ''} ${
                unassigned ? 'is-unassigned' : ''
              } ${selected ? 'is-selected' : multi ? 'is-multi' : ''} ${
                lifted ? 'is-lifted' : ''
              } ${mustRender ? '' : 'is-ghost'} ${flashId === card.uuid ? 'moji-structure-flash' : ''} ${
                candidateIds?.has(card.uuid) ? 'moji-structure-candidate' : ''
              } ${dimmed ? 'is-dimmed' : ''}`}
              style={(() => {
                const cached = cardStyleCache.get(card)
                if (cached && cached.h === h) return cached.style
                const style: CSSProperties = {
                  ...toneStyleOf(card),
                  left: card.x,
                  top: card.y,
                  width: cardWidthOf(card.kind),
                  // 笔记卡带总结时：高度**随内容长**、250 封顶（maxHeight）——内容少就矮，
                  // 装不下在卡里滚；其余卡片按内容公式给 minHeight
                  ...(card.kind === 'note' && card.summary ? { maxHeight: NOTE_SUMMARY_CARD_H } : { minHeight: h }),
                  // 悬停不抢光标（箭头就好），拖起来才换成抓住的手——「可拖」由选中态与阴影说
                  cursor: lifted ? 'grabbing' : undefined,
                }
                cardStyleCache.set(card, { h, style })
                return style
              })()}
            >
              {card.isNew && mustRender ? (
                <span className="topo-new-badge" aria-label={t('新节点')} title={t('新节点：进入视野并关闭拓扑图后自动标记为已读')}>
                  NEW
                </span>
              ) : null}
              {mustRender ? (
                <>
                  <NodeFocusButton
                    uuid={card.uuid}
                    active={focusRootId === card.uuid}
                    onFocusNode={onFocusNode}
                  />
                  <CardHeader
                    card={card}
                    tone={tone}
                    isWebNode={isWebNode}
                    annotations={annotations}
                    showAnnotStats={showAnnotStats}
                    onOpenAnnotation={openAnnotation}
                  />
                  {card.kind !== 'outline' && card.kind !== 'group' && <CardMeta card={card} />}

                  {card.kind === 'outline' ? (
                    <OutlineBody
                      card={card}
                      slots={slots}
                      editingSlot={editingSlot}
                      setEditingSlot={setEditingSlot}
                      cancelledEditRef={cancelledEditRef}
                      commitEditingSlot={commitEditingSlot}
                      addingSlotUuid={addingSlotUuid}
                      setAddingSlotUuid={setAddingSlotUuid}
                      addingSlotText={addingSlotText}
                      setAddingSlotText={setAddingSlotText}
                      cancelledAddRef={cancelledAddRef}
                      commitAddingSlot={commitAddingSlot}
                      setHoverSlot={setHoverSlot}
                      setMenu={setMenu}
                      onRenameOutlineEntry={onRenameOutlineEntry}
                      onDeleteOutlineEntry={onDeleteOutlineEntry}
                      onGenerateOutline={onGenerateOutline}
                    />
                  ) : card.kind === 'group' ? (
                    <GroupBody card={card} onRemoveFromGroup={onRemoveFromGroup} />
                  ) : card.kind === 'doc' || card.kind === 'classroom' ? (
                    <DocBody
                      card={card}
                      byId={byId}
                      edges={edges}
                      onGenerateDoc={onGenerateDoc}
                      onGenerateClassroom={onGenerateClassroom}
                    />
                  ) : card.kind === 'exam' || card.kind === 'superdoc' ? (
                    <ExamBody
                      card={card}
                      store={store}
                      docs={docs}
                      exams={exams}
                      leafOwnerNodeId={leafOwnerNodeId}
                      onToast={onToast}
                    />
                  ) : card.kind === 'video' ? (
                    /*
                      视频卡：两行结构。第一行徽章 + 标题，第二行视频唯一标识输入框（URL/BV号）。
                      确定为视频资源后，第二行固化（只读展示，不再提供修改换绑等操作）。
                    */
                    <VideoCardRow
                      card={card}
                      store={store}
                      goalId={goalId}
                      onUpdateVideoNode={onUpdateVideoNode}
                    />
                  ) : isWebNode ? (
                    <WebCardRow card={card} onBindUrl={onBindWebUrl} />
                  ) : card.kind === 'file' ? (
                    /*
                      文件卡：两行结构。第二行是响应式输入框（文件 / 网页自动判断），
                      内部右侧带「选本地文件」按钮（先上传到 files/ 并按 SHA-256 去重，再引用）。
                    */
                    <FileCardRow card={card} store={store} goalId={goalId} onBindFile={onBindFile} onToast={onToast} />
                  ) : card.kind === 'project' ? (
                    <ProjectBody
                      card={card}
                      projExpanded={projExpanded}
                      projTrees={projTrees}
                      projTreeRows={projTreeRows}
                      toggleProjRoot={toggleProjRoot}
                      toggleProjDir={toggleProjDir}
                      onOpenProjectFile={onOpenProjectFile}
                      setMenu={setMenu}
                      setMenuText={setMenuText}
                    />
                  ) : card.kind !== 'note' ? (
                    <div title={card.subtitle} className="truncate px-3 pb-2 text-[11px] text-ink-soft">
                      {card.subtitle}
                    </div>
                  ) : null}

                  {/*
                    笔记总结（右键「生成总结」生成，≤200 字）：**完整展示、卡内滚动**——
                    带总结的笔记卡固定 250 高，总结区 flex-1 撑满余下空间，装不下就在卡里滚。
                  */}
                  {card.kind === 'note' && card.summary && (
                    <div
                      title={card.summary}
                      className="min-h-0 flex-1 select-none overflow-y-auto border-t border-line/40 px-3 pt-1.5 pb-2 text-[10.5px] leading-snug text-ink-soft"
                    >
                      {card.summary}
                    </div>
                  )}

                  <CardPorts card={card} />
                </>
              ) : (
                <div
                  title={card.title}
                  className="line-clamp-2 flex h-full w-full items-center justify-center px-2 text-center text-[11px] font-medium break-words text-ink-faint/45 select-none"
                >
                  {card.title}
                </div>
              )}
            </div>
            {/*
              注释：**贴在卡片外面**、跟着节点走的一条便签。
              不塞进卡片里——它会撑高卡片、把连线的锚点和自动排列都带偏；
              挂在外面之后，它只是一个跟着坐标走的标签，节点怎么长都不影响。
            */}
            {card.note && (
              <div
                className={`topo-note absolute ${dimmed ? 'is-dimmed' : ''}`}
                style={{ left: card.x, top: card.y + h + 6, width: cardWidthOf(card.kind) }}
                title={card.note}
              >
                {card.note}
              </div>
            )}
          </Fragment>
        )
      })}
    </>
  )
})
