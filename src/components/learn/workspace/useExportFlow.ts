/*
 * What this file owns: all the mechanisms for handing a document out of the app —
 * export popup open/close, the shared meta line between popup and export artifact
 * (exportMeta), and the three md / html / pdf export paths.
 *
 * There are three entries (Ctrl+E, focus-slot floating group, explorer context menu
 * 'Export'); they all converge on this one openExport / runExport — writing three
 * sets each would sooner or later forget to carry the latest body from the draft.
 * The moment to capture the function image is also fixed here: the moment the popup
 * opens (see openExport), not when 'Export' is clicked.
 */

import { useCallback, useMemo, useState } from 'react'
import type { KnowledgeNode, LearnStore, LearnTab, SuperDocFile, TabRef } from '../../../learn/types'
import { draftOf } from '../../../learn/drafts'
import { groupOf, setFocus } from '../../../learn/groups'
import { viewOf } from '../../../learn/tabs'
import { nodePathOf } from '../../../learn/paths'
import { fileNameOf, findResource, isImageExt, loadResourceImage } from '../../../learn/static'
import { wsRelOfTab } from '../../../learn/workspace'
import { native } from '../../../lib/native'
import { readUserText } from '../../../lib/storage'
import { exportBody, exportFileName, plotSnapshots, standaloneHtml } from '../../../lib/exportDoc'
import { renderEmbeddedMarkdown } from '../../../lib/superdocHtml'
import { docBodyOf } from '../../../lib/docDom'
import { emptyNote } from './panes'
import type { ExportOptions, ExportResult } from '../ExportDialog'
import type { DocSource } from '../NodeNote'
import { t } from '../../../i18n'

/** Capabilities and ready-derived values the host gives the export flow (all things of 'the document in the focus slot') */
export interface ExportFlowDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  /** The tab currently shown in the focus slot (the export object is it) */
  activeTab: LearnTab | null
  docNode: KnowledgeNode | null
  docSource: DocSource | null
  docTitle: string
  /** The document the super document tab points to (including unsaved draft), see paneInfo */
  superDoc: SuperDocFile | null
  store: LearnStore
  openTab: (ref: TabRef) => void
}

/**
 * Document export flow and state.
 * Returned exportOpen / setExportOpen / exportPlots / exportMeta are for the popup
 * JSX; openExport / exportTab / runExport are the three entries.
 */
export function useExportFlow(deps: ExportFlowDeps) {
  const { getLatest, set, onToast, activeTab, docNode, docSource, docTitle, superDoc, store, openTab } = deps

  /** Export document: popup open/close (both Ctrl+E and the button on the tab bar right go through it) */
  const [exportOpen, setExportOpen] = useState(false)
  /** Function image captured from the preview the moment the popup opens (see lib/exportDoc's plotSnapshots) */
  const [exportPlots, setExportPlots] = useState<string[]>([])

  /** Shared meta line for the export popup and export artifact header: what this document is, where, how long */
  const exportMeta = useMemo(() => {
    const lines: string[] = []
    if (activeTab?.ref.kind === 'local') lines.push(activeTab.ref.path)
    else if (activeTab?.ref.kind === 'ws') {
      // Workspace internal files: show its relative path on disk (docs/…/workspace/…) — that is its real home
      const rel = wsRelOfTab(store, activeTab.ref)
      if (rel) lines.push(rel)
    } else if (docNode) lines.push(nodePathOf(store, docNode.goalId, docNode.id))
    if (activeTab?.ref.kind === 'super') {
      lines.push(t('超级文档「{0}」', superDoc?.name ?? ''))
      if (superDoc?.html.length) lines.push(t('{0} 字符', superDoc.html.length))
    } else if (docSource) {
      lines.push(docSource.kind === 'note' ? t('笔记「{0}」', docSource.note ?? '') : t('教学文档'))
      const chars = (docSource?.content ?? '').replace(/\s/g, '').length
      if (chars) lines.push(t('{0} 字', chars))
    }
    return lines.filter(Boolean)
  }, [activeTab, docNode, docSource, store, superDoc])

  /**
   * Open the export popup.
   *
   * The function image is captured from the preview DOM **at this moment**, not after
   * the user clicks 'Export': first, 'whether there is an image' decides whether that
   * sentence appears in the popup, and render phase should not read DOM; second, what
   * is captured is a copy, so whatever the user clicks in the popup afterward cannot
   * affect it.
   */
  const openExport = useCallback(
    (groupId: string) => {
      const s = getLatest()
      const g = groupOf(s.docArea, groupId)
      const tab = g ? (g.tabs.find((t) => t.id === g.active) ?? null) : null
      if (!tab) {
        onToast(t('没有打开的文档'))
        return
      }
      // System pages have no exportable body: saying one line beats popping an empty export frame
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
      ) {
        onToast(t('这一页没有可以导出的内容'))
        return
      }
      // Capture only the slice shown in **this slot**: resident hidden tabs also have images; mixed in, the count no longer matches the body
      const previewing = viewOf(tab, emptyNote(s, tab)) === 'preview'
      setExportPlots(previewing ? plotSnapshots(docBodyOf(groupId)) : [])
      /*
       * Move focus to this slot. 'Which document is exported' in the popup follows the
       * focus slot (see exportMeta / runExport); without moving, clicking export in the
       * right slot exports the left slot's document — while the popup title is still
       * correct, the hardest kind of bug to notice. Moving focus also makes Ctrl+E,
       * Ctrl+S land on the slot the user just clicked.
       */
      if (s.docArea.focus !== groupId) set({ ...s, docArea: setFocus(s.docArea, groupId) })
      setExportOpen(true)
    },
    [getLatest, onToast, set],
  )

  /**
   * Export **a specified document** (the explorer context menu's 'Export').
   *
   * The export object is 'the document shown in the focus slot' (popup and artifact
   * both compute from it, see exportMeta / runExport), so first open and activate this
   * document, then open the popup — the context menu inherently refers to 'that
   * document', which may not even be open right now. openTab only changes the store
   * (no disk touch), so it is safe.
   */
  const exportTab = useCallback(
    (ref: TabRef) => {
      openTab(ref)
      openExport(getLatest().docArea.focus)
    },
    [openTab, openExport, getLatest],
  )

  /**
   * Export the current document (Ctrl+E).
   *
   * The three formats differ only in the last step:
   * - md: source handed out as-is, not a word processed;
   * - html / pdf: first render into a full-page HTML with its own styles (see
   *   lib/exportDoc), then hand to the main process to persist; PDF layout is done
   *   in the main process's hidden window (see electron/main.ts's file:exportPdf).
   *
   * Source is taken **fresh** here: node documents read the copy in the store
   * (including changes not yet persisted — the user just edited in source view and
   * exports, what they get should be the new version); local file tabs read the file
   * on disk.
   */
  const runExport = useCallback(
    async (opts: ExportOptions): Promise<ExportResult> => {
      const tab = activeTab
      if (!tab) return { ok: false, error: t('没有打开的文档') }
      /*
       * A super document is already a complete HTML itself (scripts only run in the
       * sandbox iframe and do not run in the artifact); storing it as-is in .html is the
       * most meaningful export; the md / pdf processing paths mean nothing for it.
       */
      if (tab.ref.kind === 'super') {
        if (opts.format !== 'html') {
          return { ok: false, error: t('超级文档只支持导出为 HTML（它本身就是一份完整网页）') }
        }
        const html = superDoc?.html ?? ''
        if (!html.trim()) return { ok: false, error: t('这份超级文档还是空的，没有可导出的内容') }
        const saved = await native().saveText({
          suggestedName: exportFileName(docTitle || t('超级文档'), 'html'),
          // Built-in markdown elements are also rendered in the artifact (see lib/superdocHtml): what comes out should be a finished piece openable directly
          content: renderEmbeddedMarkdown(html),
          title: t('导出超级文档（HTML）'),
          filters: [{ name: t('HTML 网页'), extensions: ['html', 'htm'] }],
        })
        if (saved.ok) return { ok: true, path: saved.path }
        return saved.canceled ? { ok: false, canceled: true } : { ok: false, error: saved.error }
      }
      let source = ''
      if (tab.ref.kind === 'local') {
        // Export whatever unsaved changes are in the draft: what is exported should be the on-screen version, not the old one on disk
        const staged = draftOf(store.drafts, tab.id)
        if (staged !== undefined) {
          source = staged
        } else {
          const read = await native().local.read(tab.ref.path)
          if (!read.ok) return { ok: false, error: read.error }
          source = read.content
        }
      } else if (tab.ref.kind === 'ws') {
        // Workspace internal files and local files share one path: draft first, otherwise read fresh from disk (through the guarded user channel)
        const staged = draftOf(store.drafts, tab.id)
        if (staged !== undefined) {
          source = staged
        } else {
          const rel = wsRelOfTab(store, tab.ref)
          const text = rel ? await readUserText(rel) : null
          if (text === null) return { ok: false, error: t('读不到这个工作区文件') }
          source = text
        }
      } else if (tab.ref.kind === 'draft') {
        // New file: no landing point yet, body lives in the draft (baseline empty document). What is exported should be the on-screen version
        source = draftOf(store.drafts, tab.id) ?? ''
      } else {
        // For the node document path, docSource has already folded the draft on top (see its note)
        source = docSource?.content ?? ''
      }
      if (!source.trim()) return { ok: false, error: t('这份文档还是空的，没有可导出的内容') }

      const title = docTitle || t('未命名文档')
      const fileName = exportFileName(title, opts.format)

      if (opts.format === 'md') {
        const saved = await native().saveText({
          suggestedName: fileName,
          content: source,
          title: t('导出 Markdown 源文件'),
          filters: [
            { name: 'Markdown', extensions: ['md', 'markdown'] },
            { name: t('文本文件'), extensions: ['txt'] },
          ],
        })
        if (saved.ok) return { ok: true, path: saved.path }
        return saved.canceled ? { ok: false, canceled: true } : { ok: false, error: saved.error }
      }

      // Resources have a source only in node documents (local files belong to no goal; their moji:static has nowhere to look up either)
      const goalId = tab.ref.kind === 'local' ? null : (docNode?.goalId ?? null)
      const exported = await exportBody({
        source,
        // Annotations are a node-document thing: workspace internal files do not take them (it sits under a node, but its body is not under the annotation rule);
        // a local file's docNode is null by nature, so it does not take them
        annotations: opts.annotations && tab.ref.kind !== 'ws' ? docNode?.annotations : undefined,
        embedImages: opts.embedImages,
        plots: exportPlots,
        resolveAsset: async (uuid) => {
          if (!goalId) return null
          const res = findResource(store, goalId, uuid)
          if (!res) return null
          // Only images have 'embedding'; other resources keep only their name in the artifact
          const url = isImageExt(res.ext)
            ? ((await loadResourceImage(store, goalId, res))?.url ?? null)
            : null
          return { name: fileNameOf(res), url }
        },
      })
      const html = standaloneHtml({
        title,
        meta: exportMeta,
        body: exported.html,
        // Compute one copy of the body's Tailwind utility classes and carry it into the file (see lib/docTailwind):
        // the preview copy is injected into the page; absent in the artifact, the document would lose styling wholesale
        docCss: exported.css,
        theme: opts.theme,
        stamp: new Date().toLocaleString('zh-CN', { hour12: false }),
      })

      if (opts.format === 'html') {
        const saved = await native().saveText({
          suggestedName: fileName,
          content: html,
          title: t('导出 HTML 网页'),
          filters: [{ name: t('HTML 网页'), extensions: ['html', 'htm'] }],
        })
        if (saved.ok) return { ok: true, path: saved.path }
        return saved.canceled ? { ok: false, canceled: true } : { ok: false, error: saved.error }
      }

      const pdf = await native().exportPdf({
        suggestedName: fileName,
        html,
        pageSize: opts.pageSize,
        landscape: opts.landscape,
        pageNumbers: opts.pageNumbers,
      })
      if (pdf.ok) return { ok: true, path: pdf.path }
      return pdf.canceled ? { ok: false, canceled: true } : { ok: false, error: pdf.error }
    },
    [activeTab, docNode, docSource, docTitle, exportMeta, exportPlots, store, superDoc],
  )

  return {
    exportOpen,
    setExportOpen,
    exportPlots,
    exportMeta,
    openExport,
    exportTab,
    runExport,
  }
}
