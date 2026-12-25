/*
 * Video notes mechanism (VideoStudyTab split module).
 *
 * Note nodes are removed: old video notes became .md file nodes under @files/notes/… during
 * migration; this file no longer creates / reads note nodes, only keeps the empty list and
 * editing-state placeholder API the tab needs, so the video page and floating note window do
 * not break from the node-type removal.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { t } from '../../i18n'
import { videoLinkMarkdown } from '../../lib/videoLink'
import type { LearnStore, NoteFile, VideoResource } from '../../learn/types'

/** Inputs the notes mechanism needs from the host (tab facade) */
export interface VideoNotesDeps {
  /** The whole target's store */
  store?: LearnStore
  /** Commit store changes */
  onCommitStore?: (next: LearnStore) => void
  /** Associated video node id (if any) */
  videoNodeId?: string
  /** Bound video resource: when registering a fallback video node for a new note, its id/input/title are needed */
  video: VideoResource | null
  /** Initial input (from the video node): fallback match on the video node, new node fills input/title */
  initialInput: string
  /** Player position at this moment (ms): for timestamp links */
  currentMs: number
  /** Current resolved page (episode): timestamp links carry page (read-only page field) */
  currentPage?: { page: number }
}

/**
 * Video notes mechanism: returns the note list / editing state and all note operation callbacks
 * (the floating note window uses them directly).
 */
export function useVideoNotes({
  currentMs,
  currentPage,
}: VideoNotesDeps) {
  /** Note id currently edited in the secondary page; null = list page */
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)

  /** Current editing note object staged, so switching into the secondary page instantly does not flash */
  const [activeEditingNote, setActiveEditingNote] = useState<NoteFile | null>(null)

  /**
   * Note nodes are removed: video notes no longer create a separate note node.
   * Old video notes became .md file nodes under @files/notes/… during migration, openable in the
   * topology / file tab.
   */
  const videoNotes = useMemo<NoteFile[]>(() => [], [])

  /** Draft body in editing state (title is renamed in place on the list page directly) */
  const [draftContent, setDraftContent] = useState('')
  const saveTimerRef = useRef<number | null>(null)

  const noteTextareaRef = useRef<HTMLTextAreaElement | null>(null)

  /** Currently edited note object: as long as editingNoteId has a value, never return null */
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
      name: t('Untitled note'),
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

  /** Commit body changes and write back to store: note nodes are removed, nothing is persisted here anymore. */
  const commitNoteDraft = useCallback((_content: string) => {
    return
  }, [])

  /** Rename a note in place in the note list: note nodes are removed, there is no entity to rename. */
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

  /** Return to the note list: if there is an unpersisted timer, persist immediately and clear editingNoteId */
  /** Click to switch into a note's secondary edit page */
  const handleSelectNote = (noteId: string) => {
    const found = videoNotes.find((n) => n.id === noteId)
    if (found) {
      setActiveEditingNote(found)
      setDraftContent(found.content)
    }
    setEditingNoteId(noteId)
  }

  /** Return to the note list: if there is an unpersisted timer, persist immediately and clear editingNoteId */
  const handleBackToList = () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    commitNoteDraft(draftContent)
    setEditingNoteId(null)
    setActiveEditingNote(null)
  }

  /** Insert a hyperlink to the current video timestamp (moji:video protocol) at the caret (or end) */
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

    // Move the caret after the inserted timestamp hyperlink
    window.setTimeout(() => {
      textarea.focus()
      textarea.setSelectionRange(start + mdLink.length, start + mdLink.length)
    }, 0)
  }

  /** Create a note: note nodes are removed, not created anymore. */
  const handleCreateNote = () => {
    return
  }

  /** Delete a note: note nodes are removed, there is no entity to delete. */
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
