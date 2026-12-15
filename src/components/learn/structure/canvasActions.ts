/**
 * Write-back and unified-channel actions hook for the structure canvas: coordinate-table undo stack
 * (commit/undo), drag-position write-back (writePos/writePositions), unified-channel receipt → toast
 * (report), node deletion (removeNode), connect (tryConnect), open content (openNode), auto arrange
 * (autoArrange), note and rename (saveNote/saveRename), external file drop onto canvas (onCanvasDrop).
 * The canvas's own state is only coordinates and notes; create/delete/connect/rename all go through
 * the host's unified channel (V4 operators).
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

/** Host capabilities and shared state the action hook needs. */
export interface CanvasActionsDeps {
  store: LearnStore
  goalId: string
  /** Coordinate table (store.structure[goalId]), the baseline for write-back. */
  saved: StructureMap | undefined
  /** Coordinate table changed (the canvas's own state is only coordinates and notes). */
  onChange: (next: StructureMap) => void
  onToast?: (msg: string) => void
  /** Delete a node (unified channel: delete only what it says). */
  onDeleteNode?: (uuid: string) => ChannelResult
  /** Connect (two-sided negotiation in the service layer). */
  onConnect?: (fromUuid: string, toUuid: string) => ChannelResult
  /** Node lands (unified channel). */
  onCreateNode?: (
    kind: NodeKind,
    under: string | null,
    at?: { x: number; y: number },
    extra?: Record<string, unknown>,
  ) => { uuid: string; title?: string } | { error: string }
  /** Rename a note (host goes through the note node's editContent). */
  onRenameNote?: (noteUuid: string, to: string) => ChannelResult
  /** Generic rename: every node title goes through this one. */
  onRenameNode?: (nodeUuid: string, title: string) => ChannelReply
  onBindFile?: (nodeUuid: string, patch: { fileKind?: FileNodeKind; url?: string; title?: string; titleCustomized?: boolean; pathBound?: boolean; manualPath?: boolean; contentEmpty?: boolean; viewerMeta?: Record<string, number> }) => ChannelResult
  onUpdateVideoNode?: (nodeUuid: string, patch: { input?: string; title?: string; titleCustomized?: boolean }) => ChannelResult
  onOpenVideo?: (videoId: string) => void
  onOpenVideoNode?: (nodeUuid: string) => void
  onOpenFileNode?: (nodeUuid: string) => void
  onOpenClassroom?: (classroomId: string) => void
  docs: NodeDocActions
  exams: ExamActions
  /** Project card expand (useProjectTrees): project cards have no tab; open = expand the directory tree. */
  toggleProjRoot: (uuid: string) => void
  /** Whether to reframe the camera after the next cards change (used after auto arrange); held by the host. */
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

  /* ---------- Write-back (canvas own state = coordinate table; entities go through the unified channel) ---------- */

  /**
   * Undo stack: the coordinate table's own history (drag / note / connect drawing).
   * Entity operations (create / delete / connect / rename) go through the unified channel, owned by
   * the workspace's undo — the two action kinds do not mix in one stack; each undoes its own.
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
    // The undo itself does not go onto the stack, otherwise Ctrl+Z would bounce back and forth between the two versions.
    onChange(prevMap)
    setDraft(null)
    setSelectedId(null)
    setSelectedEdge(null)
    setMultiIds(null)
  }, [onChange, setDraft, setSelectedId, setSelectedEdge, setMultiIds])

  /** Clear on goal switch: goal A's undo should not roll back into goal B. */
  useEffect(() => {
    historyRef.current = []
    setCanUndo(false)
  }, [goalId])

  /** Write one card's position (the note follows the position; drag must not lose it). */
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

  /** Commit a batch of positions at once (drop of a multi-select group drag): one entry on the undo stack, Ctrl+Z undoes the whole group at once. */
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

  /** Place / move / recall the single locating red flag on the canvas; one entry on the undo stack. */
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

  /** Unified-channel receipt → toast (rejection always carries human-readable wording). */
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
      // A node has no 'root' identity: deleting one card deletes only that node, never the goal along with it; goal deletion goes through the explicit goal entry.
      // The channel relays two confirmation tiers (same path as the explorer); here we go through the unified channel as usual.
      report(onDeleteNode(uuid))
      setSelectedId(null)
      setMenu(null)
    },
    [onDeleteNode, report, onToast, setSelectedId, setMenu],
  )

  /* ---------- Connect (both ends validated centrally by the service layer) ---------- */

  const tryConnect = useCallback(
    (fromUuid: string, toUuid: string) => {
      if (!onConnect) return false
      return report(onConnect(fromUuid, toUuid))
    },
    [onConnect, report],
  )

  /* ---------- Open content ---------- */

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
      // Opening a tab needs the 'real document': follow upstream to the nearest document; a summary node must not serve as host.
      const docHost = findUpstreamDoc(store, card.uuid) ?? (host?.kind === 'doc' ? host : null)
      // The tab shape of loose entities (super doc / paper) depends on the host; give a direction line first.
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
        // Directory cards have no openable tab: those with a path expand (the tree is its body), those without point to settings.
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

  /* ---------- Auto arrange (clear coordinates, hand off to derived layout; notes retained) ---------- */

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

  /* ---------- Note and rename ---------- */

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
                // Note: the file info must go into `data` here — the create channel only recognizes the `extra.data` layer.
                // (see create in workspace/canvasNodeOps). It was once written as flat fields, and only the title landed;
                // the card's 'file path' stayed empty forever (bug reported by the user on 2026-12-03).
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
