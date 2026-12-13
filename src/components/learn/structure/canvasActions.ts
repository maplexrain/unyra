/**
 * 结构画布的写回与统一通道动作 hook：坐标表撤回栈（commit/undo）、拖动落点写回
 * （writePos/writePositions）、统一通道回执→吐司（report）、删除节点（removeNode）、
 * 连线（tryConnect）、打开内容（openNode）、自动排列
 * （autoArrange）、便条与改名（saveNote/saveRename）、外部文件拖入落图（onCanvasDrop）。
 * 画布自有状态只有坐标与便条；建/删/连/改名一律走宿主的统一通道（V4 算子）。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { FileNodeKind, LearnStore } from '../../../learn/types'
import type { StructureMap, StructureFlag, LayoutMode } from '../../../learn/structure'
import { layoutModeOf } from '../../../learn/structure'
import { deriveCanvas } from './structureView'
import { FILES_DIR } from '../../../learn/v4/paths'
import { sanitizeFileName } from '../../../learn/v4/fileOps'
import { goalDirOf } from '../../../learn/static/location'
import { writeUserBinary } from '../../../lib/storage'
import type { ExamActions, NodeDocActions } from '../explorer/types'
import type { NodeKind } from '../../../learn/v4/types'
import { findUpstreamDoc, getNode, getNodeOfKind, getParent } from '../../../learn/v4/selectors'
import { examRecordOf } from '../../../learn/v4/examOps'
import { t } from '../../../i18n'
import type { ChannelReply, ChannelResult, MenuState } from './canvasTypes'
import type { CardView, CanvasEdge } from './structureView'

/** 动作 hook 需要的宿主能力与共享状态 */
export interface CanvasActionsDeps {
  store: LearnStore
  goalId: string
  /** 坐标表（store.structure[goalId]），写回的基准 */
  saved: StructureMap | undefined
  /** 坐标表变了（画布自有状态只有坐标与便条） */
  onChange: (next: StructureMap) => void
  onToast?: (msg: string) => void
  /** 删除节点（统一通道：删谁只删谁） */
  onDeleteNode?: (uuid: string) => ChannelResult
  /** 连线（双边协商在服务层） */
  onConnect?: (fromUuid: string, toUuid: string) => ChannelResult
  /** 节点落地（统一通道） */
  onCreateNode?: (
    kind: NodeKind,
    under: string | null,
    at?: { x: number; y: number },
    extra?: Record<string, unknown>,
  ) => { uuid: string; title?: string } | { error: string }
  /** 改笔记名（宿主走笔记节点的 editContent） */
  onRenameNote?: (noteUuid: string, to: string) => ChannelResult
  /** 通用改名：所有节点标题都走这一条 */
  onRenameNode?: (nodeUuid: string, title: string) => ChannelReply
  onBindFile?: (nodeUuid: string, patch: { fileKind?: FileNodeKind; url?: string; title?: string; titleCustomized?: boolean; pathBound?: boolean; manualPath?: boolean; contentEmpty?: boolean; viewerMeta?: Record<string, number> }) => ChannelResult
  onUpdateVideoNode?: (nodeUuid: string, patch: { input?: string; title?: string; titleCustomized?: boolean }) => ChannelResult
  onOpenVideo?: (videoId: string) => void
  onOpenVideoNode?: (nodeUuid: string) => void
  onOpenFileNode?: (nodeUuid: string) => void
  onOpenClassroom?: (classroomId: string) => void
  docs: NodeDocActions
  exams: ExamActions
  /** 项目卡展开（useProjectTrees）：项目卡没有页签，打开 = 展开目录树 */
  toggleProjRoot: (uuid: string) => void
  /** 下一次 cards 变了之后要不要自动对镜头（自动排列之后用），宿主持有 */
  fitNextRef: RefObject<boolean>
  setDraft: Dispatch<SetStateAction<{ id: string; x: number; y: number; moves?: Record<string, { x: number; y: number }> } | null>>
  setSelectedId: Dispatch<SetStateAction<string | null>>
  setSelectedEdge: Dispatch<SetStateAction<CanvasEdge | null>>
  setMultiIds: Dispatch<SetStateAction<Set<string> | null>>
  setMenu: Dispatch<SetStateAction<MenuState | null>>
  toWorld: (clientX: number, clientY: number) => { x: number; y: number }
}

export function useCanvasActions({
  store,
  goalId,
  saved,
  onChange,
  onToast,
  onDeleteNode,
  onConnect,
  onCreateNode,
  onRenameNote,
  onRenameNode,
  onBindFile,
  onUpdateVideoNode,
  onOpenVideo,
  onOpenVideoNode,
  onOpenFileNode,
  onOpenClassroom,
  docs,
  exams,
  toggleProjRoot,
  fitNextRef,
  setDraft,
  setSelectedId,
  setSelectedEdge,
  setMultiIds,
  setMenu,
  toWorld,
}: CanvasActionsDeps) {

  /* ---------- 写回（画布自有状态 = 坐标表；实体走统一通道） ---------- */

  /**
   * 撤回栈：坐标表自己的历史（拖动 / 便条 / 连线画法）。
   * 实体操作（建 / 删 / 连 / 改名）走统一通道，归工作区那边的撤回管——两类动作
   * 不混在同一个栈里，各退各的。
   */
  const historyRef = useRef<StructureMap[]>([])
  const [canUndo, setCanUndo] = useState(false)

  const commit = useCallback(
    (next: StructureMap) => {
      const prev = saved ?? { version: 2 as const, positions: {} }
      historyRef.current.push(prev)
      if (historyRef.current.length > 50) historyRef.current.shift()
      setCanUndo(true)
      onChange(next)
    },
    [saved, onChange],
  )

  const undo = useCallback(() => {
    const prevMap = historyRef.current.pop()
    if (!prevMap) return
    setCanUndo(historyRef.current.length > 0)
    // 撤回本身不再进栈，否则 Ctrl+Z 会在两版之间来回弹
    onChange(prevMap)
    setDraft(null)
    setSelectedId(null)
    setSelectedEdge(null)
    setMultiIds(null)
  }, [onChange, setDraft, setSelectedId, setSelectedEdge, setMultiIds])

  /** 换目标就清空：A 课的撤回不该退到 B 课去 */
  useEffect(() => {
    historyRef.current = []
    setCanUndo(false)
  }, [goalId])

  /** 写一张卡的位置（便条跟着位置走，拖动不能把它弄丢） */
  const writePos = useCallback(
    (uuid: string, x: number, y: number, note?: string) => {
      const base = saved ?? { version: 2 as const, positions: {} }
      const prevNote = note ?? base.positions[uuid]?.note
      commit({
        ...base,
        positions: { ...base.positions, [uuid]: { x, y, ...(prevNote ? { note: prevNote } : {}) } },
      })
    },
    [saved, commit],
  )

  /** 一次提交写一批位置（多选整组拖的落点）：一笔进撤回栈，Ctrl+Z 一次退整组 */
  const writePositions = useCallback(
    (entries: Array<{ uuid: string; x: number; y: number }>) => {
      const base = saved ?? { version: 2 as const, positions: {} }
      const positions = { ...base.positions }
      for (const en of entries) {
        const prevNote = positions[en.uuid]?.note
        positions[en.uuid] = { x: en.x, y: en.y, ...(prevNote ? { note: prevNote } : {}) }
      }
      commit({ ...base, positions })
    },
    [saved, commit],
  )

  /** 放置 / 移动 / 召回画布上唯一的定位红旗；一笔进撤回栈 */
  const writeFlag = useCallback(
    (flag: StructureFlag | null) => {
      const base = saved ?? { version: 2 as const, positions: {} }
      if (!flag) {
        const { flag: _drop, ...rest } = base
        commit(rest)
        return
      }
      commit({ ...base, flag: { x: flag.x, y: flag.y } })
    },
    [saved, commit],
  )

  /** 统一通道的回执 → 吐司（拒绝一定带人话） */
  const report = useCallback(
    (r: ChannelResult) => {
      if ('error' in r) onToast?.(r.error)
      else if (r.note) onToast?.(r.note)
      return 'ok' in r
    },
    [onToast],
  )

  const removeNode = useCallback(
    (uuid: string) => {
      if (!onDeleteNode) {
        onToast?.(t('这个画布没有接入删除通道'))
        return
      }
      // 节点没有“根”身份：删一张卡只删这个节点，绝不顺带删目标；目标删除走显式目标入口
      // 通道里会转接两档确认（与资源管理器同一条路），这里照常走统一通道
      report(onDeleteNode(uuid))
      setSelectedId(null)
      setMenu(null)
    },
    [onDeleteNode, report, onToast, setSelectedId, setMenu],
  )

  /* ---------- 连线（两端都由服务层统一校验） ---------- */

  const tryConnect = useCallback(
    (fromUuid: string, toUuid: string) => {
      if (!onConnect) return false
      return report(onConnect(fromUuid, toUuid))
    },
    [onConnect, report],
  )

  /* ---------- 打开内容 ---------- */

  const openNode = useCallback(
    (card: CardView) => {
      if (card.kind === 'doc') {
        docs.onOpenTeach(card.uuid)
        return
      }
      if (card.kind === 'classroom') {
        if (onOpenClassroom) onOpenClassroom(card.uuid)
        return
      }
      if (card.kind === 'group') {
        onToast?.(t('归纳节点没有自己的页签：点其中一行打开对应的节点'))
        return
      }
      const rec = getNode(store, card.uuid)
      const host = getParent(store, card.uuid) ?? null
      // 打开页签要的是「真文档」：沿上游追到最近文档，不能把归纳节点当宿主
      const docHost = findUpstreamDoc(store, card.uuid) ?? (host?.kind === 'doc' ? host : null)
      // 游离实体（超级文档 / 试卷）的页签形态依赖宿主，先给一句指路。
      if (rec && (rec.kind === 'superdoc' || rec.kind === 'exam') && !docHost) {
        onToast?.(t('这份{0}还没绑到文档上：拖线连到某张文档卡（或把它拖到文档卡上）之后就能打开', card.kind === 'exam' ? t('试卷') : t('超级文档')))
        return
      }
      if (card.kind === 'superdoc' && rec && docHost) {
        docs.onOpenSuperDoc(docHost.id, rec.title)
        return
      }
      if (card.kind === 'exam') {
        const exam = examRecordOf(store, card.uuid)
        const examHost = exam ? docHost : undefined
        if (exam && !examHost) {
          onToast?.(t('这份试卷还没绑到文档上：拖线连到某张文档卡之后就能开考'))
          return
        }
        if (exam && examHost) exams.onStart(examHost.id, exam.id)
        return
      }
      if (card.kind === 'video') {
        if (onOpenVideoNode) {
          onOpenVideoNode(card.uuid)
          return
        }
        const bound = getNodeOfKind(store, card.uuid, 'video')?.data.videoId ?? null
        if (bound && onOpenVideo) onOpenVideo(bound)
        else onToast?.(t('这张视频卡还没有绑定视频'))
        return
      }
      if (card.kind === 'directory') {
        // 目录卡没有可打开的页签：有路径的给展开（目录树就是它的正文），没路径的指去设置
        if (card.project?.path) toggleProjRoot(card.uuid)
        else onToast?.(t('这枚目录节点还没有设置路径：右键卡片 →「设置路径」'))
        return
      }
      if (card.kind === 'file' || card.kind === 'web') {
        if (onOpenFileNode) onOpenFileNode(card.uuid)
        else onToast?.(t('无法打开文件节点'))
        return
      }
      onToast?.(t('大纲节点就在这张画布上，没有另一份页签'))
    },
    [docs, exams, onToast, onOpenVideo, onOpenVideoNode, onOpenFileNode, onOpenClassroom, store, toggleProjRoot],
  )

  /* ---------- 自动排列（清掉坐标、交给派生铺排；便条保留） ---------- */

  const autoArrange = useCallback((mode?: LayoutMode) => {
    const nextMode = mode ?? layoutModeOf(saved)
    const fresh = deriveCanvas(store, goalId, undefined, nextMode)
    const notes = saved?.positions ?? {}
    const positions: StructureMap['positions'] = {}
    for (const card of fresh.cards) {
      const prevNote = notes[card.uuid]?.note
      positions[card.uuid] = {
        x: card.x,
        y: card.y,
        ...(prevNote ? { note: prevNote } : {}),
      }
    }
    fitNextRef.current = true
    commit({ ...(saved ?? { version: 2 as const, positions: {} }), version: 2, positions, layoutMode: nextMode })
  }, [store, goalId, saved, commit, fitNextRef])

  /* ---------- 便条与改名 ---------- */

  const saveNote = useCallback(
    (uuid: string, card: CardView, text: string) => {
      const value = text.trim()
      const base = saved ?? { version: 2 as const, positions: {} }
      const positions = { ...base.positions }
      if (value) positions[uuid] = { x: positions[uuid]?.x ?? card.x, y: positions[uuid]?.y ?? card.y, note: value }
      else if (positions[uuid]) {
        const { note: _drop, ...rest } = positions[uuid]
        positions[uuid] = rest
      }
      commit({ ...base, positions })
      setMenu(null)
    },
    [saved, commit, setMenu],
  )

  const saveRename = useCallback(
    (card: CardView, to: string) => {
      if (onRenameNode) {
        const reply = onRenameNode(card.uuid, to)
        if (reply instanceof Promise) {
          void reply.then((r) => report(r))
        } else {
          report(reply)
        }
        setMenu(null)
        return
      }
      if (card.kind === 'file') {
        if (onBindFile) {
          report(onBindFile(card.uuid, { title: to.trim(), titleCustomized: true }))
        }
        setMenu(null)
        return
      }
      if (card.kind === 'video') {
        if (onUpdateVideoNode) {
          report(onUpdateVideoNode(card.uuid, { title: to.trim(), titleCustomized: true }))
        }
        setMenu(null)
        return
      }
      if (!onRenameNote) {
        setMenu(null)
        return
      }
      report(onRenameNote(card.uuid, to.trim()))
      setMenu(null)
    },
    [onRenameNode, onRenameNote, report, onBindFile, onUpdateVideoNode, setMenu],
  )

  const onCanvasDragOver = useCallback((e: React.DragEvent) => {
    const hasFiles = e.dataTransfer.types ? Array.from(e.dataTransfer.types).includes('Files') : false
    if (hasFiles) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
  }, [])

  const onCanvasDrop = useCallback(
    async (e: React.DragEvent) => {
      const files = Array.from(e.dataTransfer.files || [])
      const normalFiles = files.filter((f) => !f.name.toLowerCase().endsWith('.unr'))
      if (!normalFiles.length) return
      e.preventDefault()
      e.stopPropagation()

      const world = toWorld(e.clientX, e.clientY)
      const goalDir = goalDirOf(store, goalId)
      if (!goalDir) {
        onToast?.(t('找不到当前目标目录，无法保存文件'))
        return
      }

      let offsetX = 0
      let offsetY = 0

      for (const file of normalFiles) {
        const fileName = sanitizeFileName(file.name)
        const relPath = `${goalDir}/${FILES_DIR}/${fileName}`
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result))
            reader.onerror = () => reject(new Error('读取文件失败'))
            reader.readAsDataURL(file)
          })

          const written = await writeUserBinary(relPath, dataUrl)
          if (!written) {
            onToast?.(t('保存文件「{0}」失败', file.name))
            continue
          }

          if (onCreateNode) {
            const r = onCreateNode(
              'file',
              null,
              { x: Math.round(world.x + offsetX), y: Math.round(world.y + offsetY) },
              {
                title: file.name,
                // 注意：这里必须把文件信息放进 `data`——create 通道只认 `extra.data` 这一层
                //（见 workspace/canvasNodeOps 的 create）。以前写成平铺字段，结果只落了标题，
                // 卡片上「文件路径」永远是空的（用户 2026-12-03 报的 bug）。
                data: { fileKind: 'local', url: `@files/${fileName}` },
              },
            )
            if ('uuid' in r) {
              writePos(r.uuid, Math.round(world.x + offsetX), Math.round(world.y + offsetY))
              setSelectedId(r.uuid)
              offsetX += 24
              offsetY += 24
            }
          }
          onToast?.(t('已添加文件节点「{0}」', file.name))
        } catch (err) {
          onToast?.(t('导入文件失败: {0}', err instanceof Error ? err.message : String(err)))
        }
      }
    },
    [store, goalId, toWorld, onCreateNode, writePos, onToast, setSelectedId],
  )

  return {
    canUndo,
    undo,
    writePos,
    writePositions,
    writeFlag,
    report,
    removeNode,
    tryConnect,
    openNode,
    autoArrange,
    saveNote,
    saveRename,
    onCanvasDragOver,
    onCanvasDrop,
  }
}
