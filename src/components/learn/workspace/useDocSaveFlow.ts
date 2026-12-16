/*
 * This file owns everything between "the user edited text" and "it's on disk / the tab is
 * closed": staging (source / local file), saving (the shared routine for Ctrl+S and the close
 * flow), the close-tab confirmation flow, the local-file vs external-change conflict flow, and
 * the main-process file watcher.
 *
 * Why **one** file rather than three ("save" / "close" / "conflict"): they share the same state
 * (draft area, conflict markers, the two confirm dialogs) and each treats the other as the next
 * step — a save in the close flow that hits a conflict must pop the conflict dialog, and after
 * choosing overwrite there, the remaining tabs must be closed. Split apart, this chain would
 * have to be threaded through layer after layer of callbacks; a missed stitch is an accident
 * like "saved but not closed".
 *
 * Where the save lands (store or disk) is routed by saveTab; this file renders nothing. The
 * render layer (renderGroup / the confirm dialogs) takes what it needs from the returned value.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { type LearnStore, type LearnTab, type TabRef } from '../../../learn/types'
import { draftOf, dropDraft, dropDrafts, putDraft, stageDraft } from '../../../learn/drafts'
import { isBinaryDocDirty, saveBinaryDoc } from '../../../learn/binaryDocs'
import { formatSourceOnSave } from '../../../lib/formatSource'
import {
  closeTabs,
  draftFileName,
  tabTitle,
  fileNameOf as localFileNameOf,
  type TabCloseMode,
} from '../../../learn/tabs'
import { parseExamXml } from '../../../learn/exam/xml'
import type { NodeRecord } from '../../../learn/v4/types'
import {
  allTabs,
  findTab,
  focusedTab,
  groupOf,
  retargetTabRef,
} from '../../../learn/groups'
import { nodeById } from '../../../learn/v4/view'
import { getNode } from '../../../learn/v4/selectors'
import { updateNodeInStore } from '../../../learn/v4/storeOps'
import { addLocalFile } from '../../../learn/localfiles'
import { readLocalFile, writeLocalFile } from '../../../lib/localFiles'
import { lineEndingOf, normalizeEditorText, withLineEnding } from '../../../lib/editorText'
import { diskPathKey, readUserText, userAbsPath, userAbsPrefix, writeUserText } from '../../../lib/storage'
import type { SyncResult } from '../../../lib/vimCommands'
import { markSelfWritingPath, consumeSelfWritingPath } from './selfSaveGuard'
import { wsRelOfTab } from '../../../learn/workspace'
import { native } from '../../../lib/native'
import { savedTextOf } from './labels'
import { t } from '../../../i18n'
import {
  type DocSaveFlowDeps,
  type SaveTabResult,
  closeInStore,
  diskPathOf,
  localConflictsOf,
  openLocalPathsOf,
} from './docSaveFlowModel'

/**
 * The document save / close / conflict flow.
 *
 * The return value exposes only what the **render layer uses directly**: source and local-file
 * staging entries, Ctrl+S, close-tab (shared by the tab bar and shortcuts), the two confirm
 * dialogs' state and submissions, and the external version number for local files (LocalDoc's
 * key reads it). Purely internal steps like saveTab / applyClose are not exposed — the more that
 * leaks out, the easier it is to bypass the confirm flow and touch the draft area directly.
 */
export function useDocSaveFlow(deps: DocSaveFlowDeps) {
  const {
    getLatest,
    set,
    flush,
    retargetNode,
    retargetGoal,
    examTabTitle,
    tabs,
    drafts,
    setDocSaving,
    setDocSaveError,
    setLocalSaved,
    docTitle,
    onGoalsClosed,
    onToast,
  } = deps

  /**
   * Close-tab confirmation: ask first when this batch has unsaved changes (save & close / discard
   * / cancel). Record the original close request (id + mode and the two affected id lists); after
   * confirming, execute as requested — during the dialog the store has no other change (the modal
   * blocks it), but at execution time still take getLatest() fresh, not an old snapshot.
   */
  const [pendingClose, setPendingClose] = useState<{
    /** The group to close (after splitting, one tab id can only be in one group, but the landing point is computed per group) */
    group: string
    id: string
    mode: TabCloseMode
    closingIds: string[]
    dirtyIds: string[]
    names: string[]
  } | null>(null)
  /**
   * Marker that a local file was changed externally (key = absolute path). Recorded only when
   * "the app still has unsaved changes": a file with no draft syncs straight into the tab on an
   * external change (see localTicks), no collision; a file with a draft that collides must be
   * asked at save time — overwrite the external version, or save the current copy as a new file.
   * Record-only, never cleared: the truly "valid" conflict is the localConflicts derived below.
   */
  const [rawConflicts, setRawConflicts] = useState<Record<string, true>>({})
  const conflictsRef = useRef<Record<string, true>>({})
  /**
   * Version number forcing LocalDoc to re-read on an external change (key = absolute path):
   * +1 = re-attach under a new key. The first read after re-attach is the "sync": a tab with no
   * draft shows the new disk content right away; when the file is deleted externally it also runs
   * the existing "unreadable → notice page" flow.
   */
  const [localTicks, setLocalTicks] = useState<Record<string, number>>({})
  /**
   * Confirm dialog when a save hits an external change. Phase 'save' = only this Ctrl+S; 'close' =
   * the save inside the close-tab flow — after resolving the conflict, closing continues (rest is
   * the remaining unsaved tabs).
   */
  const [pendingConflict, setPendingConflict] = useState<{
    path: string
    tabId: string
    phase: 'save' | 'close'
    rest?: string[]
    closingIds?: string[]
    id?: string
    mode?: TabCloseMode
    /** The group when the close flow started (see the same-named field in pendingClose) */
    group?: string
  } | null>(null)
  /**
   * A truly valid conflict = marker present, current draft still there, tab still open. It is
   * **derived** (computed at render time): once the draft is gone (save succeeded, reverted to
   * original, tab closed) the marker auto-invalidates, no effect needed to clear it — a stale
   * marker lingering in rawConflicts has no side effect (consumed only here), and can still serve
   * as "already warned" the next time the same path collides.
   */
  const localConflicts = useMemo(
    () => localConflictsOf(getLatest(), rawConflicts, tabs, drafts),
    [getLatest, rawConflicts, tabs, drafts],
  )
  /**
   * The close action itself: landing point, group-anchor detach, and current-node follow are all
   * computed in closeInStore; here we only write the result back to the store.
   */
  const applyClose = useCallback(
    (group: string, id: string, mode: TabCloseMode, closingIds?: string[]) => {
      set(closeInStore(getLatest(), group, id, mode, closingIds, { retargetNode, retargetGoal, onGoalsClosed }))
    },
    [getLatest, onGoalsClosed, retargetNode, retargetGoal, set],
  )

  /**
   * Close a tab (shared by the tab bar × and the right-click menu).
   *
   * Which one stays open after closing is computed by learn/tabs' closeTabs (nearest to the right).
   * When the landing point is a node-type tab, the current node follows it — after "closing the
   * document you're looking at", the conversation bar and top bar should still describe this
   * screen; when the landing point is a local file, the current node **stays put**: that means the
   * user switched from "some knowledge point" to "a file on disk", and should return to the original
   * knowledge point later.
   *
   * With unsaved changes (this batch's bodies in the draft area), ask first: save & close /
   * discard / cancel. Discard is explicit (dropDrafts) — "close" from then on really means "don't
   * want this version of changes", not leaving the draft in the area for a later encounter.
   * Programmatic close (the fallback for a lost file) passes confirm:false and closes directly
   * as before, without interrupting the flow.
   */
  const closeTab = useCallback(
    (
      group: string,
      id: string,
      mode: TabCloseMode,
      opts?: { confirm?: boolean; closingIds?: string[]; skipDirty?: boolean },
    ) => {
      const s = getLatest()
      const g = groupOf(s.docArea, group)
      if (!g) return
      const r = closeTabs(g.tabs, id, mode, g.active, opts?.closingIds)
      const closingIds = g.tabs.filter((t) => !r.tabs.some((k) => k.id === t.id)).map((t) => t.id)
      const dirtyIds = closingIds.filter((tid) => s.drafts[tid] !== undefined || isBinaryDocDirty(tid))
      /*
       * skipDirty (the gentler version of :tabo): tabs with unsaved changes are **skipped, not closed**;
       * the rest are closed as usual. Interruptive confirmation is tiring during batch close — closing
       * 5 tabs pops one dialog just for the single unsaved one; the skipped one remains visible, and
       * the user decides whether to save or discard it.
       */
      if (dirtyIds.length && opts?.skipDirty) {
        const keepIds = closingIds.filter((tid) => s.drafts[tid] === undefined && !isBinaryDocDirty(tid))
        if (keepIds.length) applyClose(group, id, mode, keepIds)
        return
      }
      if (dirtyIds.length && opts?.confirm !== false) {
        const names = dirtyIds.map((tid) => {
          const tab = g.tabs.find((t) => t.id === tid)
          return tab ? tabTitle(tab.ref, (nid) => nodeById(s, nid)?.title, examTabTitle) : ''
        })
        setPendingClose({ group, id, mode, closingIds, dirtyIds, names })
        return
      }
      applyClose(group, id, mode, opts?.closingIds)
    },
    [examTabTitle, getLatest, applyClose],
  )

  /**
   * Body edited in the source view: write to the **draft area**, touching the document itself not
   * one character.
   *
   * The document waits for Ctrl+S to change (see saveDocNow). So "half-edited" and "finished" are
   * two different states in the data: what the Agent reads is still the saved version. The way to
   * abandon this version is explicit — change the body back to the original (that draft disappears
   * on its own), or pick "discard changes" in the confirm dialog when closing the tab; closing a
   * tab directly is now first stopped by the confirm dialog (see closeTab), nothing is silently
   * lost.
   *
   * The draft area persists with state.json (500ms debounce, see useLearnStore), so "not writing
   * the document" here does not mean "will lose": right now only the action "hasn't pressed
   * Ctrl+S yet" is lost.
   *
   * Take tabId rather than assuming "the current tab": after splitting the source view may be open
   * in the **unfocused** group, and typing there must land on the document shown in that group
   * (see renderGroup).
   */
  const editDocSource = useCallback(
    (tabId: string, content: string) => {
      const s = getLatest()
      const tab = findTab(s.docArea, tabId)
      // Local files, workspace-internal files (each goes through stageLocalDraft in LocalDoc), exam
      // copies, and outline pages don't have the "node document" staging: one manages its own disk
      // write, one is read-only, one isn't a document at all
      if (!tab || tab.ref.kind === 'local' || tab.ref.kind === 'ws' || tab.ref.kind === 'exam' || tab.ref.kind === 'outline') return
      const drafts = stageDraft(s.drafts, tab.id, content, savedTextOf(s, tab.ref))
      if (drafts === s.drafts) return
      set({ ...s, drafts })
    },
    [getLatest, set],
  )
  /**
   * Draft for local files / workspace-internal files (see LocalDoc): it knows what the on-disk
   * copy is; pass null to revert.
   */
  const stageLocalDraft = useCallback(
    (tabId: string, text: string | null) => {
      const s = getLatest()
      const tab = findTab(s.docArea, tabId)
      if (!tab || (tab.ref.kind !== 'local' && tab.ref.kind !== 'ws')) return
      const drafts = text === null ? dropDraft(s.drafts, tab.id) : putDraft(s.drafts, tab.id, text)
      if (drafts === s.drafts) return
      set({ ...s, drafts })
    },
    [getLatest, set],
  )
  /**
   * Draft for new-file tabs (see DraftDoc): its baseline is an **empty document** — there's no
   * landing point yet, nothing on disk. So "reverting to empty string" equals "back to
   * unwritten"; that draft disappears on its own, and the tab's dot goes with it (closing it
   * shouldn't pop "unsaved changes").
   */
  const stageNewFileDraft = useCallback(
    (tabId: string, text: string) => {
      const s = getLatest()
      const tab = findTab(s.docArea, tabId)
      if (!tab || tab.ref.kind !== 'draft') return
      const drafts = stageDraft(s.drafts, tab.id, text, '')
      if (drafts === s.drafts) return
      set({ ...s, drafts })
    },
    [getLatest, set],
  )
  /**
   * Save one tab's staged changes (shared by the Ctrl+S and "close unsaved tabs" paths).
   *
   * `{ ok: true }` = saved (or there was nothing to save); `{ ok: false, canceled: true }` = the
   * user canceled the save-as dialog (nothing happened; the caller **must not** treat it as saved
   * and continue); the rest carry a failure note the **user can read directly** — the caller toasts
   * it as-is and decides whether to continue (the close flow stops on failure, the unsaved
   * content must not be dropped). The conflict dialog doesn't appear here: the Ctrl+S path judges
   * before calling; the close path judges itself while iterating.
   */
  const saveTab = useCallback(
    async (tab: LearnTab): Promise<SaveTabResult> => {
      const s = getLatest()
      const text = draftOf(s.drafts, tab.id)
      if (text === undefined) return { ok: true }
      // Web tabs have no editor and should never have staged body; even if such a draft existed there's nowhere to save it
      if (tab.ref.kind === 'web') return { ok: true }
      // System pages (settings / usage / memory / tutor settings / new goal) likewise have no editor and no staging
      if (
        tab.ref.kind === 'settings' ||
        tab.ref.kind === 'pluginPage' ||
        tab.ref.kind === 'user' ||
        tab.ref.kind === 'terminal' ||
        tab.ref.kind === 'usage' ||
        tab.ref.kind === 'schedule' ||
        tab.ref.kind === 'mind' ||
        tab.ref.kind === 'agentProfile' ||
        tab.ref.kind === 'agentTeam' ||
        tab.ref.kind === 'blank'
      )
        return { ok: true }
      const title = tabTitle(tab.ref, (nid) => nodeById(s, nid)?.title, examTabTitle)
      setDocSaving(true)
      /*
       * New file: **this save step decides what it is**.
       *
       * It had no landing point and no type — the user clicking "new file" on a blank page only said
       * "I want to write something". So what's asked here isn't "save or not", but "where to save,
       * what name, what extension" (.txt by default). The native dialog writes the content along with
       * it (file:saveText does its own fsp.writeFile); after getting the path, the tab switches on the
       * spot to a local tab pointing at that file: whatever the extension is, that's its type
       * (md → preview, txt → editor, image → media preview; see viewOf in learn/tabs).
       */
      if (tab.ref.kind === 'draft') {
        let saved: { ok: boolean; canceled?: boolean; path?: string; error?: string }
        try {
          saved = await native().saveText({
            suggestedName: draftFileName(),
            content: text,
            title: t('保存新建文件'),
            filters: [
              { name: t('文本文件'), extensions: ['txt'] },
              { name: t('Markdown'), extensions: ['md', 'markdown'] },
              { name: t('网页'), extensions: ['html', 'htm'] },
              { name: t('全部文件'), extensions: ['*'] },
            ],
          })
        } catch {
          setDocSaving(false)
          return { ok: false, error: t('保存失败：应用没有跑在 Electron 里') }
        }
        if (!saved.ok) {
          setDocSaving(false)
          // Cancel isn't a failure: do nothing, leave the tab and draft as-is
          return saved.canceled ? { ok: false, canceled: true } : { ok: false, error: saved.error ?? t('保存失败') }
        }
        const path = saved.path
        if (!path) {
          setDocSaving(false)
          return { ok: false, error: t('没有拿到保存路径') }
        }
        /*
         * The new file learns its extension only at this step. Probe the format once against the
         * original already-written draft; if it changed, write again — otherwise the user sees
         * "auto-formatted on save" while the new file holds the original text. A formatting failure
         * doesn't rewrite: the original is safely on disk, and layout must not turn a save into a
         * failure.
         */
        let finalText = text
        const formatted = await formatSourceOnSave(text, path)
        if (formatted !== text && !(await writeLocalFile(path, formatted))) finalText = formatted
        /*
         * The file is already on disk (written by the main process). Re-read once to confirm this
         * extension opens under normalization: the local channel admits only text-like extensions
         * (see the whitelist in electron/storage/local); when the user types another extension by hand,
         * leaving a tab whose content can't be read is worse than explaining. If it won't open, **don't
         * convert**: the draft stays as-is in the editor; the user changes the extension and retries.
         */
        try {
          const probe = await native().local.read(path)
          if (!probe.ok) {
            setDocSaving(false)
            return {
              ok: false,
              error: t('已存到 {0}，但这个后缀归一打不开（只认文本类）。改个后缀再存一次吧', path),
            }
          }
        } catch {
          /* Bridge unavailable: the saveText above already succeeded, so the bridge is there; don't block here */
        }
        markSelfWritingPath(path)
        const ref: TabRef = { kind: 'local', path }
        set({
          ...s,
          docArea: retargetTabRef(s.docArea, tab.ref, ref),
          drafts: dropDraft(s.drafts, tab.id),
          // The newly created file is itself an external file: add it to the "local files" list, so it can be reopened from there later
          localFiles: addLocalFile(s.localFiles, path, Date.now()),
        })
        setLocalSaved({ path, text: finalText })
        setDocSaveError(undefined)
        // Manual save means "write down now": persist immediately, without waiting for the 500ms debounce
        await flush()
        setDocSaving(false)
        return { ok: true }
      }
      if (tab.ref.kind === 'local' || tab.ref.kind === 'ws') {
        /*
         * Local external files and workspace-internal files share one save path; the only difference is
         * **which channel writes back**:
         * - External files go through the local channel (it's whatever arbitrary file the user picked);
         * - Internal files live in the data directory and go through the storage guarded channel
         *   (writing paths "relative to the current user"); this is also how "can't be treated as an
         *   external file" shows up at the disk-write layer.
         * Narrowed properties don't pass into the callback below: extract both up front (same handling
         * as the other branches).
         */
        const ref = tab.ref
        const rel = ref.kind === 'ws' ? wsRelOfTab(s, ref) : null
        const diskPath = ref.kind === 'local' ? ref.path : rel ? userAbsPath(rel) : null
        if (!diskPath) {
          setDocSaving(false)
          return { ok: false, error: t('「{0}」已经不在了，没能保存', title) }
        }
        if (diskPath) markSelfWritingPath(diskPath)
        /*
         * Before saving, read the original file's line-ending style: editor and draft area uniformly
         * use LF (CodeMirror's convention), but txt / md on Windows are often CRLF. Write back only
         * what the user actually changed; don't swap the whole file's line endings along the way. If
         * unreadable (deleted / locked), fall back to LF when writing the new file.
         */
        const previousLocal = ref.kind === 'local' ? await readLocalFile(diskPath) : null
        const previousText =
          ref.kind === 'local'
            ? previousLocal && previousLocal.ok
              ? previousLocal.content
              : null
            : rel
              ? await readUserText(rel)
              : null
        const ending = previousText ? lineEndingOf(previousText) : '\n'
        const formatted = await formatSourceOnSave(text, diskPath)
        const savedText = withLineEnding(formatted, ending)
        const err =
          ref.kind === 'local'
            ? await writeLocalFile(diskPath, savedText)
            : (await writeUserText(rel as string, savedText))
              ? null
              : t('写入失败')
        if (err) {
          setDocSaving(false)
          setDocSaveError(err)
          return { ok: false, error: t('保存「{0}」失败：{1}', title, err) }
        }
        setDocSaveError(undefined)
        /*
         * The upper-layer baseline stays LF: LocalDoc's read, preview, and source-position index all
         * align to CodeMirror's normalized text; CRLF is restored only at the moment of writing to
         * disk, and must not flow back into the UI.
         */
        setLocalSaved({ path: diskPath, text: normalizeEditorText(savedText) })
        // Plain file bound to a file node: once a non-empty body saves, remove the "content generated" empty-shell marker
        if (ref.kind === 'local' && ref.fileNodeId) {
          const bound = getNode(s, ref.fileNodeId)
          if (bound?.kind === 'file') {
            const file = bound as NodeRecord<'file'>
            const patch: Record<string, unknown> = { contentEmpty: savedText.trim().length === 0 }
            /*
             * The exam source file is .exam.xml: after the user saves direct edits to the source, the card
             * summary must follow; otherwise "has questions" still hangs content-generated, or "cleared"
             * still shows an exam. Don't overwrite the old summary when parsing fails.
             */
            const isExam =
              file.data.viewer === 'exam' || /\.exam\.xml$/i.test(file.data.url ?? '')
            if (isExam) {
              const parsed = parseExamXml(savedText)
              if (parsed.ok) {
                const attempts = file.data.exam?.attempts ?? []
                patch.exam = { ...parsed.paper, attempts }
                patch.viewerMeta = {
                  ...(file.data.viewerMeta ?? {}),
                  questions: parsed.paper.questions.length,
                  attempts: attempts.length,
                  examKind: parsed.paper.examKind,
                  level: parsed.paper.level,
                  minutes: parsed.paper.minutes,
                }
              }
            }
            const marked = updateNodeInStore(s, ref.fileNodeId, { data: patch })
            if (marked.ok) set(marked.store)
          }
        }
        // Saved; the external change is covered by this version: clear the conflict marker
        setRawConflicts((m) => {
          if (!m[diskPath]) return m
          const next = { ...m }
          delete next[diskPath]
          return next
        })
        set({ ...s, drafts: dropDraft(s.drafts, tab.id) })
      } else {
        /*
         * Fallback when the referenced thing is gone mid-flight: node deleted, note deleted or renamed —
         * this tab should have been closed along with it, but saving is an async entry (shortcut pressed
         * any time), and when late by a beat we can't pretend it saved: that would make the user think
         * it was written, then clear the only body in the draft area too.
         */
        if (
          tab.ref.kind === 'video' ||
          tab.ref.kind === 'sponsors' ||
          tab.ref.kind === 'vim' ||
          tab.ref.kind === 'classroom' ||
          tab.ref.kind === 'prompt' ||
          tab.ref.kind === 'knowledge'
        ) {
          // These tabs don't point at a node and don't take part in document saving: reaching here means the entry took the wrong path; just don't save
          setDocSaving(false)
          return { ok: false, error: t('这个页签没有可保存的内容') }
        }
        const rec = getNode(s, tab.ref.nodeId)
        const gone =
          !rec ||
          (tab.ref.kind === 'super' && rec.kind !== 'superdoc') ||
          (tab.ref.kind === 'teach' && rec.kind !== 'doc')
        if (gone) {
          setDocSaving(false)
          return { ok: false, error: t('「{0}」已经不在了，没能保存', title) }
        }
        let next: LearnStore | null = null
        if (rec.kind === 'superdoc') {
          const r = updateNodeInStore(s, rec.id, { data: { ...rec.data, html: text } })
          next = r.ok ? r.store : null
        } else if (rec.kind === 'doc') {
          const r = updateNodeInStore(s, rec.id, { data: { ...rec.data, teaching: text } })
          next = r.ok ? r.store : null
        }
        // The superdoc path returns null when the node disappears (gone was checked a beat above; the async entry still needs a fallback)
        if (!next) {
          setDocSaving(false)
          return { ok: false, error: t('「{0}」已经不在了，没能保存', title) }
        }
        set({ ...next, drafts: dropDraft(next.drafts, tab.id) })
      }
      // Persist right after clearing the draft: manual save means "write down now", not "wait for the next debounce"
      await flush()
      setDocSaving(false)
      return { ok: true }
    },
    [examTabTitle, flush, getLatest, set, setDocSaveError, setDocSaving, setLocalSaved],
  )

  /**
   * Save the current document (Ctrl+S; see learn.save in lib/shortcuts).
   *
   * "Save" = write the draft-area copy into the document (node documents / notes into the store,
   * local files back to the original file), then clear the draft and persist immediately. With no
   * staged changes, only trigger one persist — Ctrl+S should respond at any time, not "nothing to
   * save this time", or the user thinks the key is broken.
   *
   * When the local file was changed externally (it's in localConflicts), don't write silently:
   * ask first — overwrite the external version, or save the current copy as a new file (see
   * pendingConflict).
   */
  const saveDocNow = useCallback(async () => {
    const s = getLatest()
    const tab = focusedTab(s.docArea)
    if (!tab) return
    // The DOCX body isn't in drafts; its save is done by the editor instance (see learn/binaryDocs)
    if (isBinaryDocDirty(tab.id)) {
      const ok = await saveBinaryDoc(tab.id)
      if (!ok) onToast(t('保存失败'))
      return
    }
    if (draftOf(s.drafts, tab.id) === undefined) {
      await flush()
      onToast(t('已是最新，没有未保存的改动'))
      return
    }
    const conflictPath = diskPathOf(s, tab.ref)
    if (conflictPath && localConflicts[conflictPath]) {
      setPendingConflict({ path: conflictPath, tabId: tab.id, phase: 'save' })
      return
    }
    const r = await saveTab(tab)
    if (!r.ok) {
      // Canceled on the save-as dialog: say nothing, and don't toast "saved" either — the user knows what they're doing
      if ('error' in r) onToast(r.error)
      return
    }
    // The new-file path switches identity after saving (draft → local): saying "saved 'Untitled'" with its old title right now would be wrong
    onToast(tab.ref.kind === 'draft' ? t('已保存') : t('已保存「{0}」', docTitle))
  }, [docTitle, flush, getLatest, localConflicts, onToast, saveTab])

  /**
   * Make the given tab "write down the unsaved body first".
   *
   * Used as a gate for actions like "put this file into the node universe" (copy the original
   * file, close the original tab): what's copied is the **on-disk copy**, while the draft is only
   * in the draft area; without persisting first, the unsaved body is gone the moment the tab
   * closes (user report: selecting text in a file preview can lose unsaved written data). The
   * caller must stop on failure / conflict and must not continue.
   */
  const saveTabDraft = useCallback(
    async (tabId: string): Promise<{ ok: boolean; error?: string }> => {
      const s = getLatest()
      const tab = findTab(s.docArea, tabId)
      if (!tab) return { ok: true }
      if (isBinaryDocDirty(tab.id)) {
        return (await saveBinaryDoc(tab.id)) ? { ok: true } : { ok: false, error: t('保存失败') }
      }
      if (draftOf(s.drafts, tab.id) === undefined) return { ok: true }
      const conflictPath = diskPathOf(s, tab.ref)
      if (conflictPath && localConflicts[conflictPath]) {
        setPendingConflict({ path: conflictPath, tabId: tab.id, phase: 'save' })
        return {
          ok: false,
          error: t('「{0}」在外部被改过，先处理保存冲突再放进节点宇宙', localFileNameOf(conflictPath)),
        }
      }
      const r = await saveTab(tab)
      if (r.ok) return { ok: true }
      if ('error' in r) return { ok: false, error: r.error }
      return { ok: false, error: t('这份文件还没保存，先保存再放进节点宇宙') }
    },
    [getLatest, localConflicts, saveBinaryDoc, saveTab],
  )

  /* ---------- The two confirm flows: close-tab / save conflict ---------- */

  /**
   * Sequential save in the close flow: when the queue hits a "conflicting local file", stop and
   * pop the conflict dialog (phase: 'close', with the rest of the queue); save the others one by
   * one, and only actually close after everything is saved (or there's nothing to save). Any save
   * failure stops the whole flow — closed tabs can't be recovered, and what didn't save must not be
   * lost either.
   */
  const closeSaveRemaining = useCallback(
    async (queue: string[], closingIds: string[], group: string, id: string, mode: TabCloseMode) => {
      let rest = queue
      for (;;) {
        const s = getLatest()
        const idx = rest.findIndex((tid) => {
          const tab = findTab(s.docArea, tid)
          return !!tab && (s.drafts[tid] !== undefined || isBinaryDocDirty(tid))
        })
        if (idx < 0) break
        const tab = findTab(s.docArea, rest[idx])
        rest = rest.slice(idx + 1)
        if (!tab) continue
        if (isBinaryDocDirty(tab.id)) {
          const ok = await saveBinaryDoc(tab.id)
          if (!ok) {
            onToast(t('保存失败，先不关闭了'))
            return
          }
          continue
        }
        const conflictPath = diskPathOf(s, tab.ref)
        if (conflictPath && conflictsRef.current[conflictPath]) {
          setPendingConflict({
            path: conflictPath,
            tabId: tab.id,
            phase: 'close',
            rest,
            closingIds,
            group,
            id,
            mode,
          })
          return
        }
        const r = await saveTab(tab)
        if (!r.ok) {
          onToast('error' in r ? t('{0}，先不关闭了', r.error) : t('已取消保存，先不关闭了'))
          return
        }
      }
      applyClose(group, id, mode, closingIds)
    },
    [applyClose, getLatest, onToast, saveTab],
  )

  /** Close-tab confirm: save & close (conflicting local files in the queue are stopped by the conflict dialog first) */
  const commitCloseSave = useCallback(() => {
    const p = pendingClose
    if (!p) return
    setPendingClose(null)
    void closeSaveRemaining(p.dirtyIds, p.closingIds, p.group, p.id, p.mode)
  }, [closeSaveRemaining, pendingClose])

  /** Close-tab confirm: discard changes and close — "close" from then on really means "don't want this version of changes" */
  const commitCloseDiscard = useCallback(() => {
    const p = pendingClose
    if (!p) return
    setPendingClose(null)
    const s = getLatest()
    set({ ...s, drafts: dropDrafts(s.drafts, p.dirtyIds) })
    // Discarded local / workspace-internal files: invalidate their conflict markers too — after reopening, the editor's baseline is the on-disk version
    const droppedPaths = p.dirtyIds.flatMap((tid) => {
      const tab = findTab(s.docArea, tid)
      const disk = tab ? diskPathOf(s, tab.ref) : null
      return disk ? [disk] : []
    })
    if (droppedPaths.length) {
      setRawConflicts((m) => {
        if (!droppedPaths.some((x) => m[x])) return m
        const next = { ...m }
        for (const x of droppedPaths) delete next[x]
        return next
      })
    }
    applyClose(p.group, p.id, p.mode, p.closingIds)
  }, [applyClose, getLatest, pendingClose, set])

  /** Conflict dialog: overwrite the external version and save as usual; in the close flow, continue closing the rest afterward */
  const commitConflictOverwrite = useCallback(() => {
    const p = pendingConflict
    if (!p) return
    setPendingConflict(null)
    void (async () => {
      const s = getLatest()
      const tab = findTab(s.docArea, p.tabId)
      if (!tab) return
      const r = await saveTab(tab)
      if (!r.ok) {
        if ('error' in r) onToast(p.phase === 'close' ? t('{0}，先不关闭了', r.error) : r.error)
        else onToast(p.phase === 'close' ? t('已取消保存，先不关闭了') : t('已取消保存'))
        return
      }
      if (p.phase === 'close' && p.rest && p.closingIds && p.group && p.id && p.mode) {
        await closeSaveRemaining(p.rest, p.closingIds, p.group, p.id, p.mode)
      }
    })()
  }, [closeSaveRemaining, getLatest, onToast, pendingConflict, saveTab])

  /** Conflict dialog: save the current version as a new file; in the close flow, discard that draft and continue closing after saving */
  const commitConflictSaveAs = useCallback(() => {
    const p = pendingConflict
    if (!p) return
    setPendingConflict(null)
    void (async () => {
      const s = getLatest()
      const tab = findTab(s.docArea, p.tabId)
      const text = tab ? draftOf(s.drafts, tab.id) : undefined
      if (!tab || text === undefined) return
      try {
        const r = await native().saveText({
          suggestedName: localFileNameOf(p.path),
          content: text,
          title: t('另存为'),
          filters: [{ name: t('文本文件'), extensions: ['md', 'markdown', 'txt', 'html', 'htm'] }],
        })
        // User canceled the save-as dialog: nothing happens; tab and conflict marker stay as-is
        if (!r.ok) return
        if (r.path) markSelfWritingPath(r.path)
        if (p.phase === 'close') {
          set({ ...getLatest(), drafts: dropDraft(getLatest().drafts, tab.id) })
          if (p.rest && p.closingIds && p.group && p.id && p.mode) {
            await closeSaveRemaining(p.rest, p.closingIds, p.group, p.id, p.mode)
          }
        } else {
          onToast(t('已另存到 {0}', r.path ?? ''))
        }
      } catch {
        onToast(t('另存失败：应用没有跑在 Electron 里'))
      }
    })()
  }, [closeSaveRemaining, getLatest, onToast, pendingConflict, set])

  /* ---------- Watch external changes to local files ---------- */

  /**
   * External file changed: whether there's a draft in the app decides two cases:
   * - No draft: the external copy is the new "saved version"; bump the version +1 to re-attach and
   *   re-read the tab, syncing on the spot (when the file is deleted externally the read comes back
   *   "unreadable", going through the existing "notice + close tab" fallback, so deletion also
   *   closes out promptly);
   * - Draft present: the user's current version can't be silently overwritten; record only a
   *   conflict marker, and ask at save time whether to overwrite or save-as.
   *
   * Paths must be compared **normalized** (diskPathKey): what the main-process watcher reports is
   * the raw path.join form (all backslashes on Windows), while a workspace-internal file's path is
   * the mixed form of userAbsPath (backslash root + slash tail) — direct equality never matches,
   * which is exactly how "external file deleted, tab didn't react" happens. After matching, all
   * keys below (conflict markers / version numbers / just-saved body) use **this tab's own path
   * form** (diskPathOf), so they share one scheme with the render side (LocalDoc's key, savedText,
   * localTicks lookup).
   */
  /**
   * Manual sync: re-read the current local / workspace text file from disk.
   *
   * This is "read from disk", not "save": by default it refuses to overwrite the user's current
   * version when a draft exists; only `:sync!` (force) explicitly discards the draft. On a
   * successful read, swap baseline and local version number together; LocalDoc's editor and all
   * derived views get the on-disk version; conflict markers are invalidated too.
   */
  const syncLocalFile = useCallback(
    async (tabId: string, force = false): Promise<SyncResult> => {
      const s = getLatest()
      const tab = findTab(s.docArea, tabId)
      if (!tab || (tab.ref.kind !== 'local' && tab.ref.kind !== 'ws')) {
        return { ok: false, message: t('当前页签不是可同步的本地文件') }
      }
      if (draftOf(s.drafts, tab.id) !== undefined && !force) {
        return { ok: false, message: t('当前文件有未保存改动，未同步（:sync! 可丢弃改动重读）') }
      }
      const ref = tab.ref
      const rel = ref.kind === 'ws' ? wsRelOfTab(s, ref) : null
      const diskPath = ref.kind === 'local' ? ref.path : rel ? userAbsPath(rel) : null
      if (!diskPath) return { ok: false, message: t('这个文件已经不在工作区里了') }

      let text: string | null = null
      if (ref.kind === 'local') {
        const local = await readLocalFile(diskPath)
        if (local.ok) text = local.content
        else {
          const prefix = userAbsPrefix()
          let userRel: string | null = null
          if (prefix && diskPath.startsWith(prefix)) {
            userRel = diskPath.slice(prefix.length).replace(/^[/\\]+/, '').replace(/\\/g, '/')
          } else if (!/^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(diskPath)) {
            userRel = diskPath.replace(/\\/g, '/')
          }
          if (userRel) text = await readUserText(userRel)
        }
      } else if (rel) {
        text = await readUserText(rel)
      }
      if (text === null) {
        return { ok: false, message: t('读取磁盘文件失败，未同步') }
      }

      // Reading from disk is async: the user may have typed more in the meantime; by default don't cover new input with the old disk copy
      const latest = getLatest()
      const hadDraft = draftOf(latest.drafts, tab.id) !== undefined
      if (hadDraft && !force) {
        return { ok: false, message: t('文件刚出现了未保存改动，未同步') }
      }

      const clean = normalizeEditorText(text)
      /*
       * Swap baseline and content together: bumping only the tick without updating localSaved leaves
       * LocalDoc's base on the previous version (draft gone, but the editor can't see the new body).
       * So write the "just-synced body" directly here; the tick only notifies the alive LocalDoc to
       * re-read once.
       */
      setLocalSaved({ path: diskPath, text: clean })
      set({ ...latest, drafts: dropDraft(latest.drafts, tab.id) })
      setRawConflicts((m) => {
        if (!m[diskPath]) return m
        const next = { ...m }
        delete next[diskPath]
        return next
      })
      if (conflictsRef.current[diskPath]) {
        const nextRef = { ...conflictsRef.current }
        delete nextRef[diskPath]
        conflictsRef.current = nextRef
      }
      setLocalTicks((m) => ({ ...m, [diskPath]: (m[diskPath] ?? 0) + 1 }))
      const message = hadDraft
        ? t('已丢弃未保存改动，并从磁盘同步「{0}」', localFileNameOf(diskPath))
        : t('已从磁盘同步「{0}」', localFileNameOf(diskPath))
      onToast(message)
      return { ok: true, message }
    },
    [getLatest, set, setLocalSaved, setLocalTicks, onToast],
  )

  const handleLocalChange = useCallback(
    (p: string) => {
      if (consumeSelfWritingPath(p)) return
      const s = getLatest()
      const wanted = diskPathKey(p)
      const tab = allTabs(s.docArea).find((t) => {
        const dp = diskPathOf(s, t.ref)
        return dp !== null && diskPathKey(dp) === wanted
      })
      if (!tab) return
      const key = diskPathOf(s, tab.ref)
      if (!key) return
      if (s.drafts[tab.id] !== undefined) {
        if (!conflictsRef.current[key]) {
          // Set the ref first (writing a ref in an event handler doesn't violate render discipline): the two beats of one consecutive external save warn only once
          conflictsRef.current = { ...conflictsRef.current, [key]: true }
          onToast(t('「{0}」在外部被改动过；保存时会请你选覆盖还是另存', localFileNameOf(key)))
        }
        setRawConflicts((m) => (m[key] ? m : { ...m, [key]: true }))
        return
      }
      // The "just-saved body" left over after save must be cleared: it's older than the on-disk copy,
      // and if kept it covers the new content after re-attach. Conflict markers are invalidated too:
      // after re-attach the editor's baseline is the on-disk version, and the old "changed externally"
      // no longer holds.
      setLocalSaved((cur) => (cur?.path === key ? null : cur))
      setRawConflicts((m) => {
        if (!m[key]) return m
        const next = { ...m }
        delete next[key]
        return next
      })
      if (conflictsRef.current[key]) {
        const nextRef = { ...conflictsRef.current }
        delete nextRef[key]
        conflictsRef.current = nextRef
      }
      setLocalTicks((m) => ({ ...m, [key]: (m[key] ?? 0) + 1 }))
      // setLocalSaved is the host useState dispatch (stable identity); listed only to pass exhaustive-deps, behavior unchanged
    },
    [getLatest, onToast, setLocalSaved],
  )
  const localChangeRef = useRef(handleLocalChange)
  useEffect(() => {
    localChangeRef.current = handleLocalChange
  })

  /** Open local / workspace-internal file tabs: this is the file list the main process watches (once the tab closes, it's no longer watched) */
  const openLocalPaths = useMemo(
    () => openLocalPathsOf(getLatest(), tabs),
    [getLatest, tabs],
  )
  useEffect(() => {
    let off: (() => void) | undefined
    try {
      void native().local.watch(openLocalPaths)
      off = native().local.onChanged((p) => localChangeRef.current(p))
    } catch {
      // Running outside Electron (pure-browser dev mode) there's no watcher: this feature is entirely absent, others unaffected
    }
    return () => {
      off?.()
    }
  }, [openLocalPaths])

  // Ref mirror of the conflict markers (the raw copy): watcher event callbacks read it for the "warn only once" decision
  useEffect(() => {
    conflictsRef.current = rawConflicts
  }, [rawConflicts])

  return {
    editDocSource,
    stageLocalDraft,
    stageNewFileDraft,
    saveDocNow,
    saveTabDraft,
    closeTab,
    localTicks,
    syncLocalFile,
    pendingClose,
    setPendingClose,
    pendingConflict,
    setPendingConflict,
    commitCloseSave,
    commitCloseDiscard,
    commitConflictOverwrite,
    commitConflictSaveAs,
  }
}
