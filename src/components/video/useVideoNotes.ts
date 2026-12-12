/*
 * 视频笔记机制（VideoStudyTab 拆分模块）。
 *
 * 笔记节点已删除：旧的视频笔记已在迁移中变成 @files/notes/… 下的 .md 文件节点，
 * 这里不再创建/读取 note 节点，只保留页签需要的空列表与编辑态占位 API，
 * 避免视频页与悬浮笔记窗口因节点类型移除而崩掉。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { t } from '../../i18n'
import { videoLinkMarkdown } from '../../lib/videoLink'
import type { LearnStore, NoteFile, VideoResource } from '../../learn/types'

/** 笔记机制需要宿主（页签门面）提供的入参 */
export interface VideoNotesDeps {
  /** 整个目标的 store */
  store?: LearnStore
  /** 提交 store 修改 */
  onCommitStore?: (next: LearnStore) => void
  /** 关联的视频节点 id（如果有） */
  videoNodeId?: string
  /** 绑定的视频资源：新建笔记兜底登记视频节点时要它的 id/input/title */
  video: VideoResource | null
  /** 初始输入（来自视频节点）：兜底匹配视频节点、新建节点补 input/title */
  initialInput: string
  /** 播放器此刻的位置（ms）：时间戳链接用 */
  currentMs: number
  /** 当前解析到的分页（选集）：时间戳链接带 page 用（只读 page 字段） */
  currentPage?: { page: number }
}

/**
 * 视频笔记机制：返回笔记列表/编辑态与全部笔记操作回调（悬浮笔记窗口直接用）。
 */
export function useVideoNotes({
  currentMs,
  currentPage,
}: VideoNotesDeps) {
  /** 当前在二级页面编辑的笔记 id；null 为列表页 */
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)

  /** 当前编辑态的笔记对象暂存，保证即时切入二级页面不闪烁 */
  const [activeEditingNote, setActiveEditingNote] = useState<NoteFile | null>(null)

  /**
   * 笔记节点已删除：视频笔记不再单独建 note 节点。
   * 旧视频笔记已在迁移中变成 @files/notes/… 下的 .md 文件节点，可在拓扑/文件页签打开。
   */
  const videoNotes = useMemo<NoteFile[]>(() => [], [])

  /** 编辑态的草稿正文（标题直接在列表页中原地重命名） */
  const [draftContent, setDraftContent] = useState('')
  const saveTimerRef = useRef<number | null>(null)

  const noteTextareaRef = useRef<HTMLTextAreaElement | null>(null)

  /** 当前正在编辑的笔记对象：只要 editingNoteId 有值，永不返回 null */
  const currentEditingNote = useMemo<NoteFile | null>(() => {
    if (!editingNoteId) return null
    const found = videoNotes.find((n) => n.id === editingNoteId)
    if (found) return found
    if (activeEditingNote && activeEditingNote.id === editingNoteId) {
      return {
        ...activeEditingNote,
        content: draftContent,
      }
    }
    return {
      id: editingNoteId,
      name: t('未命名笔记'),
      content: draftContent,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
  }, [videoNotes, editingNoteId, activeEditingNote, draftContent])

  useEffect(() => {
    if (currentEditingNote && currentEditingNote.content !== draftContent) {
      setDraftContent(currentEditingNote.content)
    }
  }, [currentEditingNote?.id])

  /** 提交笔记正文变更并写回 store：笔记节点已删除，这里不再持久化。 */
  const commitNoteDraft = useCallback((_content: string) => {
    return
  }, [])

  /** 在笔记列表中原地重命名某篇笔记：笔记节点已删除，无可重命名实体。 */
  const handleRenameNote = useCallback((_noteId: string, _newTitle: string) => {
    return
  }, [])

  const handleContentChange = (val: string) => {
    setDraftContent(val)
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      commitNoteDraft(val)
    }, 400)
  }

  /** 返回笔记列表：有未落盘定时器立即落盘并清空 editingNoteId */
  /** 点击切换进入某份笔记的二级编辑页 */
  const handleSelectNote = (noteId: string) => {
    const found = videoNotes.find((n) => n.id === noteId)
    if (found) {
      setActiveEditingNote(found)
      setDraftContent(found.content)
    }
    setEditingNoteId(noteId)
  }

  /** 返回笔记列表：有未落盘定时器立即落盘并清空 editingNoteId */
  const handleBackToList = () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    commitNoteDraft(draftContent)
    setEditingNoteId(null)
    setActiveEditingNote(null)
  }

  /** 在当前光标处（或末尾）插入当前视频时间戳超链接（moji:video 协议） */
  const handleInsertTimestamp = () => {
    const pageNum = currentPage?.page
    const mdLink = videoLinkMarkdown({ page: pageNum, timeMs: currentMs }) + ' '
    const textarea = noteTextareaRef.current
    if (!textarea) {
      const next = draftContent ? `${draftContent}\n${mdLink}` : mdLink
      setDraftContent(next)
      commitNoteDraft(next)
      return
    }

    const start = textarea.selectionStart ?? draftContent.length
    const end = textarea.selectionEnd ?? draftContent.length
    const next = draftContent.slice(0, start) + mdLink + draftContent.slice(end)
    setDraftContent(next)
    commitNoteDraft(next)

    // 光标移到插入的时间戳超链接之后
    window.setTimeout(() => {
      textarea.focus()
      textarea.setSelectionRange(start + mdLink.length, start + mdLink.length)
    }, 0)
  }

  /** 新建一条笔记：笔记节点已删除，不再创建。 */
  const handleCreateNote = () => {
    return
  }

  /** 删除某条笔记：笔记节点已删除，无可删除实体。 */
  const handleDeleteNote = (_noteId: string, _e: ReactMouseEvent) => {
    return
  }

  return {
    videoNotes,
    editingNoteId,
    currentEditingNote,
    draftContent,
    noteTextareaRef,
    handleContentChange,
    handleCreateNote,
    handleRenameNote,
    handleDeleteNote,
    handleSelectNote,
    handleBackToList,
    handleInsertTimestamp,
  }
}
