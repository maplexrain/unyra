/**
 * 这个文件负责什么：注解输入区（NoteDialog）的**接线**——它什么时候开、开在哪个词条上、
 * 存/删/取消各走哪条路。
 *
 * 身份是 annotation id：同一词条的不同位置是不同记录，打开、保存、删除都按 id 走，
 * 不再用 term 找「第一条」。`term` 只用于输入框标题和新建时的可读词条。
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import NoteDialog from '../NoteDialog'
import type { Annotation, AnnotationAnchor, AnnotationStyle } from '../../../learn/types'
import { annotationDomKey, annotationAnchorOf, findAnnotationById } from '../../../learn/annotationModel'
import type { AnnotationActions } from '../../../lib/annotation'

interface Opts {
  /** 这一份文档上已有的注解（了解 + 用户自己写的） */
  annotations: Annotation[]
  /** 词条还注解得了吗（判断落在渲染结果上，见文件头） */
  cannotAnnotate: (term: string) => boolean
  /** 保存一条自己写的注解；existingId 有值表示改这一条 */
  onSaveAnnotation?: (
    term: string,
    body: string,
    style?: AnnotationStyle,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    existingId?: string,
  ) => void
  /** 删除某一条注解；id 是稳定身份 */
  onDeleteAnnotation?: (id: string) => void
  /** 「了解」浮层上的追问：id + term + 按钮位置，由 NodeNote 打开聊天面板 */
  onFollowUp?: (id: string, term: string, anchor?: { x: number; y: number }) => void
}

type NoteTarget = {
  term: string
  occurrence: number
  /** 稳定身份：编辑既有注解时一定有；新建时为空 */
  id?: string
  /** 新建时的精确锚点 */
  annotationAnchor?: AnnotationAnchor
  /** 浮层在视口里的落点（不是正文锚点） */
  screenAnchor?: { x: number; y: number }
}

type NoteOpener = (term: string, occurrence: number, anchor?: { x: number; y: number }, annotationAnchor?: AnnotationAnchor, id?: string) => void
let noteOpener: NoteOpener | null = null

export function setNoteOpener(opener: NoteOpener | null): void {
  noteOpener = opener
}

export function openGlobalNoteDialog(
  term: string,
  occurrence: number,
  anchor?: { x: number; y: number },
  annotationAnchor?: AnnotationAnchor,
  id?: string,
): void {
  noteOpener?.(term, occurrence, anchor, annotationAnchor, id)
}

/**
 * 注解输入区的状态与接线。返回的 dialog 是一个 fixed 浮层（见 NoteDialog），
 * 由选区落点决定位置；openNote 给选词菜单的「注解」那一项用。
 */
export function useAnnotationLayer({
  annotations,
  cannotAnnotate,
  onSaveAnnotation,
  onDeleteAnnotation,
  onFollowUp,
}: Opts) {
  const [noteDialog, setNoteDialog] = useState<NoteTarget | null>(null)

  /** 按 id 找；没有 id 的旧数据按 anchor 找，绝不再按 term 找第一条 */
  const annotationOf = (target: NoteTarget | null): Annotation | undefined => {
    if (!target) return undefined
    if (target.id) return findAnnotationById(annotations, target.id)
    if (target.annotationAnchor) {
      const key = JSON.stringify(target.annotationAnchor)
      return annotations.find((a) => JSON.stringify(annotationAnchorOf(a)) === key)
    }
    return undefined
  }

  const currentAnnotation = annotationOf(noteDialog)
  const currentNote = (): string => (currentAnnotation?.kind === 'note' ? currentAnnotation.body : '')

  /**
   * 「注解」：打开输入区。优先认当前选区命中的既有注解 id；没有才新建。
   * 新建时把精确 anchor 一并带进对话框，保存时不会退回「第一次出现」。
   */
  const openNote = (
    term: string,
    occurrence: number,
    screenAnchor?: { x: number; y: number },
    annotationAnchor?: AnnotationAnchor,
    id?: string,
  ) => {
    if (!id && cannotAnnotate(term)) return
    setNoteDialog({ term, occurrence, screenAnchor, annotationAnchor, ...(id ? { id } : {}) })
  }

  useEffect(() => {
    setNoteOpener(openNote)
    return () => setNoteOpener(null)
  })

  /**
   * 保存注解。返回 false 表示没存成——NoteDialog 会据此把退场动画撤回，
   * 窗口留在原地，用户刚写的内容不至于丢掉。
   */
  const saveNote = (term: string, body: string, style?: AnnotationStyle): boolean => {
    const target = noteDialog
    if (!target) return false
    if (!target.id && cannotAnnotate(term)) return false
    setNoteDialog(null)
    onSaveAnnotation?.(term, body, style, target.occurrence, target.annotationAnchor, target.id)
    return true
  }

  const deleteNote = (): void => {
    const target = noteDialog
    setNoteDialog(null)
    if (!target) return
    if (target.id) {
      onDeleteAnnotation?.(target.id)
      return
    }
    const a = annotationOf(target)
    if (a) onDeleteAnnotation?.(annotationDomKey(a))
  }

  /** 正文里那条注解浮层上的「修改」，接到同一套开合上（见 DocBody 的 annotationActions） */
  const annotationActions = useMemo<AnnotationActions>(
    () => ({
      onEdit: (id, term) => {
        const a = findAnnotationById(annotations, id)
        if (!a) return
        setNoteDialog({
          term,
          occurrence: a.occurrence ?? 0,
          id: annotationDomKey(a),
          annotationAnchor: annotationAnchorOf(a),
          ...(a.kind === 'note' ? {} : {}),
        })
      },
      ...(onFollowUp ? { onFollowUp } : {}),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [annotations, onFollowUp],
  )

  const dialog: ReactNode = noteDialog ? (
    <NoteDialog
      term={noteDialog.term}
      initial={currentNote()}
      initialStyle={currentAnnotation?.style}
      editing={!!noteDialog.id}
      onSubmit={(body, style) => saveNote(noteDialog.term, body, style)}
      onCancel={() => setNoteDialog(null)}
      onDelete={deleteNote}
      anchor={noteDialog.screenAnchor}
    />
  ) : null

  return { dialog, openNote, annotationActions }
}
