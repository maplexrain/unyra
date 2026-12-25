import { importGoalFromPackage, parseUnrPackage } from '../../../learn/export/unrPackage'
/*
 * What this file owns: 'library' actions — node note create / rename / delete /
 * locate file, plus local file add-to-list, open, remove, dialog pick and
 * whole-window drag.
 *
 * Their common thread: all point to 'files outside the node document' — notes are
 * standalone .md, local files are not in the data directory at all. Touching them
 * does not go through the document save draft flow (see useDocSaveFlow); after
 * creation the tab opens on the spot, because the user's next step after clicking
 * 'new' is definitely 'write into it'.
 */

import { useCallback, useEffect } from 'react'
import type { LearnStore, TabRef } from '../../../learn/types'
import { notesOf } from '../../../learn/types'
import { createNote, deleteNote, forgetRecentNode, nodeById, renameNoteFile } from '../../../learn/v4/view'
import type { RecentOpen } from '../../../learn/recents'
import { deleteNodeInStore } from '../../../learn/v4/storeOps'
import { getSuperdocsOfDoc } from '../../../learn/v4/selectors'
import { captureLocalRemove, captureNoteDelete, captureSuperDelete, type ExplorerUndo } from '../../../learn/undo'
import { nodeDocRel } from '../../../learn/store'
import { addLocalFile, removeLocalFile } from '../../../learn/localfiles'
import { claimTab, openGroupedDoc, openInGroup, withOwners } from '../../../learn/groups'
import { tabKey } from '../../../learn/tabs'
import { revealPath } from '../../../lib/storage'
import { droppedFilePath, pickLocalFiles } from '../../../lib/localFiles'
import { t } from '../../../i18n'

/** Host capabilities the library actions need */
export interface LibraryActionsDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  /** Persist before locating the file: changes are 500ms debounced; locating right after writing shows the previous version */
  flush: () => void | Promise<void>
  onToast: (msg: string) => void
  openTab: (ref: TabRef) => void
  /** Delete-type actions push the undo entry onto this stack before acting (the cargo for Ctrl+Z, see useExplorerUndo) */
  pushUndo: (entry: ExplorerUndo) => void
}

/**
 * Note and local file actions.
 * All returned to the host: the sidebar document row, floating group, and confirm
 * dialog each take what they need — but 'delete' types only handle deletion; the
 * confirm dialog's popup and state are the host's job (see pendingNoteDelete
 * etc.).
 */
export function useLibraryActions({ getLatest, set, flush, onToast, openTab, pushUndo }: LibraryActionsDeps) {
  /**
   * Create a note and open it on the spot.
   *
   * After creation **open the tab directly** (not just add a row to the list): the
   * user's next step after 'new' is definitely 'write into it'; making them click
   * the list again is a wasted step. The name is assigned by learn/notes (default
   * 'Note', suffix number on collision), so no name is asked from the user here.
   */
  const createNodeNote = useCallback(
    (nodeId: string) => {
      const s = getLatest()
      const r = createNote(s, nodeId)
      if (!r.name) return
      const host = nodeById(r.store, nodeId)
      const note = host ? notesOf(host).find((n) => n.name === r.name) : undefined
      if (!note) return
      const ref: Extract<TabRef, { kind: 'note' }> = { kind: 'note', nodeId: note.id }
      const node = nodeById(r.store, nodeId)
      const goalId = node?.goalId ?? null
      const anchorId = (node && r.store.goals.find((g) => g.id === node.goalId)?.rootNodeId) || goalId
      const goalOf = (id: string) => nodeById(r.store, id)?.goalId ?? null
      // A note is also a node document: first open the goal anchor outline to establish/restore the goal group, then drop the empty note into the group.
      const opened = openGroupedDoc(r.store.docArea, ref, anchorId, goalOf, Date.now(), 'source')
      const docArea = withOwners(opened, node ? claimTab(opened.tabOwners, node.goalId, tabKey(ref)) : opened.tabOwners)
      set({
        ...r.store,
        docArea,
        activeNodeId: nodeId,
      })
      onToast(t('Created note "{0}"', r.name))
    },
    [getLatest, set, onToast],
  )

  /** Rename a note. The name is the file name, so the tab must follow along (renameNoteFile handles it together) */
  const renameNodeNote = useCallback(
    (nodeId: string, from: string, to: string) => {
      const r = renameNoteFile(getLatest(), nodeId, from, to)
      if (!r.name) {
        onToast(t('Rename failed: this note no longer exists'))
        return
      }
      set(r.store)
      onToast(r.name === to ? t('Renamed to "{0}"', r.name) : t('A note with that name exists; renamed to "{0}"', r.name))
    },
    [getLatest, set, onToast],
  )

  /** Delete a note (there is a confirm step before, see pendingNoteDelete); undoable with Ctrl+Z */
  const commitRemoveNote = useCallback(
    (nodeId: string, name: string) => {
      const entry = captureNoteDelete(getLatest(), nodeId, name)
      if (entry) pushUndo(entry)
      set(deleteNote(getLatest(), nodeId, name))
      onToast(t('Deleted note "{0}" — Ctrl+Z to undo', name))
    },
    [getLatest, set, onToast, pushUndo],
  )

  /** Delete a super document (same confirm step before, see pendingSuperDelete); undoable with Ctrl+Z */
  const commitRemoveSuperDoc = useCallback(
    (nodeId: string, name: string) => {
      const entry = captureSuperDelete(getLatest(), nodeId, name)
      if (entry) pushUndo(entry)
      const sup = getSuperdocsOfDoc(getLatest(), nodeId).find((d) => d.title === name)
      if (!sup) return
      const res = deleteNodeInStore(getLatest(), sup.id)
      if (res.ok) set(res.store)
      onToast(t('Deleted super doc "{0}" — Ctrl+Z to undo', name))
    },
    [getLatest, set, onToast, pushUndo],
  )

  /** Locate a note's .md file in the explorer */
  const revealNoteFile = useCallback(
    async (nodeId: string, name: string) => {
      const rel = nodeDocRel(getLatest(), nodeId, { kind: 'note', note: name })
      if (!rel) {
        onToast(t('This note has no file yet (one appears once it has content)'))
        return
      }
      await flush()
      if (!(await revealPath(rel))) onToast(t('Couldn\'t locate the file in the file manager'))
    },
    [getLatest, flush, onToast],
  )

  /**
   * Bring several external files into the 'local files' list and open them.
   *
   * Currently anything goes (see learn/localfiles): text opens an editor, media
   * opens a preview tab; paths are all recorded in 'recently opened'. When several
   * are dragged in at once they all open as tabs, but only the first is active —
   * the rest queue there; click whichever you want to view, no need to go back to
   * the file manager.
   */
  const addLocalFiles = useCallback(
    (paths: string[]) => {
      const s = getLatest()
      const usable = paths.filter(Boolean)
      if (!usable.length) return
      let next = s
      let at = Date.now()
      let docArea = s.docArea
      const goalOf = (id: string) => nodeById(next, id)?.goalId ?? null
      for (const p of usable) {
        next = { ...next, localFiles: addLocalFile(next.localFiles, p, at++) }
        docArea = openInGroup(docArea, docArea.focus, { kind: 'local', path: p }, at, undefined, goalOf)
      }
      // All open as tabs, but **only the first is active**: the rest queue there; click whichever you want to view
      const first: TabRef = { kind: 'local', path: usable[0] }
      set({ ...next, docArea: openInGroup(docArea, docArea.focus, first, at, undefined, goalOf) })
    },
    [getLatest, set],
  )

  /**
   * Open a local file from the list.
   *
   * Also bump it to the front of 'recently opened': this list's semantics is
   * recently opened (see learn/localfiles), and opening an old file from the list
   * is also 'open' — without the bump, the most-used one stays buried at the
   * bottom.
   */
  const openLocalFile = useCallback(
    (path: string) => {
      const s = getLatest()
      set({ ...s, localFiles: addLocalFile(s.localFiles, path, Date.now()) })
      openTab({ kind: 'local', path })
    },
    [getLatest, set, openTab],
  )

  /** Remove an entry from the list (the file on disk is untouched); one fewer row in the list is also undoable */
  const dropLocalFile = useCallback(
    (path: string) => {
      const s = getLatest()
      const entry = captureLocalRemove(s, path)
      if (entry) pushUndo(entry)
      set({ ...s, localFiles: removeLocalFile(s.localFiles, path) })
    },
    [getLatest, set, pushUndo],
  )

  /**
   * Delete an entry from 'recently opened': a node only clears the recent time
   * (node and body untouched); a local file is only moved out of localFiles (disk
   * file untouched, reusing the undoable dropLocalFile).
   */
  const removeRecent = useCallback(
    (item: RecentOpen) => {
      if (item.kind === 'local') {
        dropLocalFile(item.id)
        return
      }
      set(forgetRecentNode(getLatest(), item.id))
    },
    [dropLocalFile, getLatest, set],
  )

  /** Open the native dialog to pick a file (the second entry besides drag, also for cases that cannot be dragged in) */
  const pickLocal = useCallback(
    async () => {
      const paths = await pickLocalFiles()
      if (paths.length) addLocalFiles(paths)
    },
    [addLocalFiles],
  )

  /**
   * Drag: files dropped anywhere in the window are accepted.
   *
   * Only handle drops that 'look like text files this app can browse'; anything
   * else (images, folders, a piece of text dragged from an editor) is not
   * intercepted at all — image drop in the AI chat bar lives on the same layer;
   * preventDefault-ing everything would eat that too.
   */
  useEffect(() => {
    const usable = (e: DragEvent): File[] => {
      const list = e.dataTransfer?.files
      if (!list?.length) return []
      return [...list]
    }
    const onOver = (e: DragEvent) => {
      const hasFiles = (e.dataTransfer?.types ? Array.from(e.dataTransfer.types).includes('Files') : false) || usable(e).length > 0
      if (!hasFiles) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const onDrop = async (e: DragEvent) => {
      const files = usable(e)
      if (!files.length) return
      e.preventDefault()
      const unrFiles = files.filter((f) => f.name.toLowerCase().endsWith('.unr'))
      const normalFiles = files.filter((f) => !f.name.toLowerCase().endsWith('.unr'))
      if (unrFiles.length > 0) {
        for (const file of unrFiles) {
          try {
            const buf = await file.arrayBuffer()
            const pkg = await parseUnrPackage(new Uint8Array(buf))
            const { store: nextStore, goal } = importGoalFromPackage(getLatest(), pkg)
            set(nextStore)
            await flush()
            openTab({ kind: 'outline', nodeId: goal.rootNodeId || goal.id, goalId: goal.id })
            onToast(t('Imported goal "{0}"', goal.title || ''))
          } catch (err) {
            onToast(t('Failed to import goal: {0}', err instanceof Error ? err.message : String(err)))
          }
        }
      }
      if (normalFiles.length > 0) {
        // The path must be asked from preload (File.path is gone since Electron 32, see lib/localFiles)
        addLocalFiles(normalFiles.map((f) => droppedFilePath(f)))
      }
    }
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [addLocalFiles, flush, getLatest, onToast, openTab, set])

  return {
    createNodeNote,
    renameNodeNote,
    commitRemoveNote,
    commitRemoveSuperDoc,
    revealNoteFile,
    addLocalFiles,
    openLocalFile,
    dropLocalFile,
    removeRecent,
    pickLocal,
  }
}
