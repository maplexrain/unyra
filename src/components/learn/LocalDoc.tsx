import { useEffect, useMemo, useRef, useState } from 'react'
import { TriangleAlert as FileWarning, Loader2 } from 'lucide-react'
import type { DocView } from '../../learn/types'
import type { Annotation } from '../../learn/types'
import type { FileOcrCache } from '../../learn/v4/model'
import { extOf, fileNameOf, isMediaFile, isPdfFile, isPreviewable } from '../../learn/tabs'
import { readLocalFile, readLocalMediaFile } from '../../lib/localFiles'
import { isElectron } from '../../lib/native'
import { isStreamableMedia, mediaStreamUrl, streamableMediaMime } from '../../../shared/media-stream'
import { renderNoteGfm } from '../../lib/markdown'
import { renderTypst } from '../../lib/typst/render'
import { renderLatex } from '../../lib/latex/render'
import { maskChipTokens, restoreChipTokens } from '../../lib/chipSyntax'
import { createLocalDocImageResolver } from '../../lib/docImages'
import { normalizeEditorText, sameEditorText } from '../../lib/editorText'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import { copySelectionAsMarkdown } from '../../lib/copySource'
import { fadeMask, useScrollEdges } from '../../lib/scrollFade'
import { readUserImage, readUserText, userAbsPrefix } from '../../lib/storage'
import type { OutlineHandle } from '../../lib/outline'
import type { SyncResult } from '../../lib/vimCommands'
import { localRevealKey, subscribeSourceReveal } from '../../lib/docReveal'
import MarkdownView from '../MarkdownView'
import SourceEditor, { type SaveState } from './SourceEditor'
import LiveSplitPreview from './editor/LiveSplitPreview'
import { toggleEditorPreview } from './editor/previewBus'
import { DocContextMenu } from './note/docContextMenu'
import { useDocContextMenu, type SourceSpan } from './note/useDocContextMenu'
import { useSurfaceSelection, type SurfaceAnnotationStore } from './surface/useSurfaceSelection'
import { sanitizeSandboxHtml } from '../../lib/sanitizeSandboxHtml'
import { useLocalDocAnnotations } from './localDocAnnotations'
import { setAnnotHost, type AnnotHost } from './annotStatsHost'
import { annotationDomKey, annotationAnchorOf } from '../../learn/annotationModel'
import { revealAnnotation, revealAnnotationById } from '../../lib/annotation/locate'
import { excerptAround } from '../../lib/contentSurface'
import type { UnderstandTabContext } from '../../learn/ai/understand'
import ZenResizeHandles from './workspace/ZenResizeHandles'
import { useDocOutline, useDocZoom } from './note/useDocView'
import { DocZoomHud } from './DocZoomHud'
import PdfDocView from './pdf/PdfDocView'
import { PlainDocPreview } from './browse/PlainDocPreview'
import { IframeBrowseSurface } from './browse/IframeBrowseSurface'
import { t } from '../../i18n'

/**
 * Document view for local files (dropped-in txt / markdown / html).
 *
 * The biggest difference from node docs: **it is not in the data directory** — its content does
 * not enter the store's document tree and is not diffed; instead it is read fresh on open and
 * written back to the original file on save (see lib/localFiles).
 *
 * "Read fresh" is more accurate in this version than before: the editor body comes from the
 * **draft stage** (the unsaved copy, see learn/drafts); hitting disk only happens on Ctrl+S. An
 * older version managed debounced disk writes itself (saved 0.7s after you stopped typing),
 * which meant "half-edited" content would also be written to that file on the user's disk — and
 * it may be a file another program is using.
 *
 * Preview supports markdown, html, typst, and LaTeX source (see learn/tabs' isPreviewable);
 * other plain text is shown as-is in the browse layer (`PlainDocPreview`), so it keeps the
 * same unified selection menu / annotations as rendered documents; switch to source to edit.
 */

interface Props {
  path: string
  view: DocView
  /** Body font-size factor (shared with node docs, same setting) */
  scale: number
  editorScale?: number
  /** This copy's body in the draft stage (undefined if untouched; the editor shows the on-disk copy) */
  draft?: string
  /**
   * The body version just saved successfully: it is newer than "the copy read on open".
   *
   * Without it, after save the draft is cleared and the editor falls back to the copy read on
   * open, so the body **jumps back to the old version on the spot** — looking as if the save
   * failed (or even as if someone reverted it). The upper layer hands that copy down once the
   * disk write succeeds.
   */
  savedText?: string
  /** Changes go into the draft stage; passing null means "changed back to match disk again", clearing this entry */
  onDraft: (text: string | null) => void
  /** Saving: the bottom bar shows "Saving…" (disk writing is done by the upper layer, see LearnWorkspace's saveDocNow) */
  saving: boolean
  /** Reason the save failed */
  saveError?: string
  /** File can no longer be read (deleted / moved away): the upper layer removes it from the list and closes the tab accordingly */
  onMissing: () => void
  /** Outline handle slot (see OutlineHandle in lib/outline): external md mounts a heading outline too (see DocFloat) */
  outlineSlot?: { current: OutlineHandle | null }
  /**
   * "Reveal source" in the body context menu: hands the selection's position in the source to
   * the upper layer, which switches this tab to source view (switching views is a per-tab
   * choice; this component only forwards the request, see lib/docReveal).
   */
  onRevealSource?: (loc: SourceSpan) => void
  onCloseTab?: (force?: boolean) => void
  onCloseOtherTabs?: (force?: boolean, opts?: { skipDirty?: boolean }) => void
  onNewTab?: () => void
  /** External-change notification version (only increments on real external changes, triggering a smooth re-read without destroying the component tree) */
  tick?: number
  /** Say a line (clipboard unavailable, copy succeeded, etc.): routed to the global toast */
  onToast?: (message: string) => void
  /** Manually sync the text file with disk (reads disk; a draft rejects by default, force discards it) */
  onSync?: (force?: boolean) => Promise<SyncResult> | SyncResult
  /** PDF right-click "create node": copies this external PDF into the target files/ and builds a card; returns the node for the annotation gate to continue */
  onPdfCreateNode?: (
    path: string,
    title: string,
    seed?: { annotations: Annotation[]; ocrCache?: FileOcrCache },
  ) => Promise<{ nodeId: string } | null> | void
  /** File node behind this tab (default = unbound; annotations can only be staged locally) */
  fileNodeId?: string
  /** Annotation-statistics scoping key (tab id): the DocFloat in one cell counts only this copy's annotations */
  annotScope?: string
  nodeAnnotations?: Annotation[]
  nodeOcrCache?: FileOcrCache
  /** Write back to the file node: PDF annotations / OCR cache are stored here */
  onPdfUpdateNode?: (patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => void
}

export default function LocalDoc({
  path,
  view,
  scale,
  editorScale,
  draft,
  savedText,
  onDraft,
  saving,
  saveError,
  onMissing,
  outlineSlot,
  onRevealSource,
  onCloseTab,
  onCloseOtherTabs,
  onNewTab,
  tick,
  onToast,
  onSync,
  onPdfCreateNode,
  fileNodeId,
  annotScope,
  nodeAnnotations,
  nodeOcrCache,
  onPdfUpdateNode,
}: Props) {
  const name = fileNameOf(path)
  const previewable = isPreviewable(path)
  const media = isMediaFile(path)
  /**
   * Media source for the file. Video / audio are **streamed** (`moji-media://`, Range-capable) in
   * the desktop app: a 300 MB recording must not be read into memory as a base64 data URL (that is
   * what the 200 MB cap used to reject). Images keep the read-bytes path, and plain-browser mode has
   * no custom schemes at all, so both fall back to a data URL.
   */
  const [mediaSrc, setMediaSrc] = useState<{ mime: string; src: string } | null>(null)
  const [htmlFrame, setHtmlFrame] = useState<HTMLIFrameElement | null>(null)
  /** The copy read from disk on open (initial value of base, see the base note below) */
  const [content, setContent] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | undefined>(undefined)
  /** The "file missing" callback lives in a ref: see that effect's note below (it cannot be in the dependency array) */
  const missingRef = useRef(onMissing)
  useEffect(() => {
    missingRef.current = onMissing
  }, [onMissing])
  /** onDraft is rebuilt every round in FileTabLayer; the cleanup effect should only react to draft/base changes, not rerun every round */
  const onDraftRef = useRef(onDraft)
  useEffect(() => {
    onDraftRef.current = onDraft
  }, [onDraft])

  /*
   * Read disk once on open.
   *
   * Only path is in deps: the upper layer binds key={path} to this component, so swapping files
   * is a remount; the initial state is already "loading, unsaved, no error", so there is no need
   * (and no reason) to sync setState again here — that would waste a render round. More
   * importantly, callbacks like onMissing are taken through a ref: in the parent they are
   * arrow functions rebuilt every render; putting one in the dependency array would make this
   * effect re-read the file on every render, overwriting what you typed with the re-read
   * content.
   */
  useEffect(() => {
    // Media files do not go through text reading (the whitelist rejects them too): a dedicated effect below reads them
    if (media) return
    let alive = true
    void (async () => {
      let r = await readLocalFile(path)
      if (!r.ok) {
        const prefix = userAbsPrefix()
        let rel: string | null = null
        if (prefix && path.startsWith(prefix)) {
          rel = path.slice(prefix.length).replace(/^[/\\]+/, '').replace(/\\/g, '/')
        } else if (!/^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(path)) {
          rel = path.replace(/\\/g, '/')
        }
        if (rel) {
          const userContent = await readUserText(rel)
          if (userContent !== null) {
            r = { ok: true, content: userContent }
          }
        }
      }
      if (!alive) return
      setLoading(false)
      if (!r.ok) {
        setError(r.error ?? t('Failed to read'))
        missingRef.current()
        return
      }
      // The editor keeps LF internally; base is normalized to LF too, so a CRLF file does not
      // read as "changed" right on open. The original newline style is read fresh from disk and
      // restored on save by useDocSaveFlow (see editorText).
      setContent(normalizeEditorText(r.content))
    })()
    return () => {
      alive = false
    }
  }, [path, media, tick])

  // Media files: video / audio are streamed by URL (nothing is read); images are read once as a data
  // URL. Image / audio / video each render by mime (PDF manages its own loading and lazy viewport rendering in PdfDocView)
  useEffect(() => {
    if (!media || isPdfFile(path)) return
    let alive = true
    void (async () => {
      if (isElectron() && isStreamableMedia(path)) {
        if (!alive) return
        setLoading(false)
        setMediaSrc({ mime: streamableMediaMime(path), src: mediaStreamUrl(path) })
        return
      }
      let r = await readLocalMediaFile(path)
      if (!r.ok) {
        const prefix = userAbsPrefix()
        let rel: string | null = null
        if (prefix && path.startsWith(prefix)) {
          rel = path.slice(prefix.length).replace(/^[/\\]+/, '').replace(/\\/g, '/')
        } else if (!/^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(path)) {
          rel = path.replace(/\\/g, '/')
        }
        if (rel) {
          const dataUrl = await readUserImage(rel)
          if (dataUrl) {
            const ext = extOf(path).toLowerCase()
            const mime =
              ext === '.png'
                ? 'image/png'
                : ext === '.jpg' || ext === '.jpeg'
                  ? 'image/jpeg'
                  : ext === '.webp'
                    ? 'image/webp'
                    : ext === '.gif'
                      ? 'image/gif'
                      : 'image/png'
            r = { ok: true, mime, dataUrl }
          }
        }
      }
      if (!alive) return
      setLoading(false)
      if (!r.ok) {
        setError(r.error ?? t('Failed to read'))
        return
      }
      setMediaSrc({ mime: r.mime ?? '', src: r.dataUrl ?? '' })
    })()
    return () => {
      alive = false
    }
  }, [path, media, tick])

  /*
   * Editor base and draft stage (see text / edit below).
   */

  /**
   * Body in the editor: use the draft stage if there is one.
   *
   * The on-disk copy serves only as base, not for display — otherwise after the user edits two
   * lines, switches away and back, they'd see the "pre-edit" copy and think their changes were
   * lost (they're actually in the draft stage, and that dot on the tab is there too).
   */
  const base = savedText ?? content
  const text = draft ?? base
  /** Clear the draft when changed back to original: that "unsaved" dot should disappear with it */
  const edit = (next: string) => onDraft(sameEditorText(next, base) ? null : next)
  /** Sync results all go through toast: the button and :sync share the same callback */
  const handleSync = onSync
    ? async (force?: boolean): Promise<SyncResult> => {
        const result = await onSync(force)
        if (result.message) onToast?.(result.message)
        return result
      }
    : undefined

  /*
   * An older version mistook the "editor normalization" of an opened CRLF file for user input,
   * possibly leaving a fake draft that differed only in newline style. Clear such fake drafts
   * on open; otherwise after the write path was fixed, this tab would still carry "unsaved".
   */
  useEffect(() => {
    if (loading || error || draft === undefined) return
    if (!sameEditorText(draft, base)) return
    onDraftRef.current(null)
  }, [loading, error, draft, base])

  /**
   * Fallback for unsaved body.
   *
   * Attaching annotation styles (MarkdownView's incremental DOM patches) and persisting
   * annotations both re-render here; the draft should only disappear on "save succeeded",
   * "explicit sync", or "the user changed back to original". Otherwise, when draft becomes
   * undefined while base hasn't moved, put the last draft copy back — rather restore one extra
   * time than let the words being typed silently evaporate.
   */
  const draftBackupRef = useRef<string | undefined>(draft)
  const draftWatchRef = useRef<{ draft: string | undefined; base: string; saved: string | undefined }>({
    draft,
    base,
    saved: savedText,
  })
  useEffect(() => {
    const prev = draftWatchRef.current
    draftWatchRef.current = { draft, base, saved: savedText }
    if (draft !== undefined) {
      draftBackupRef.current = draft
      return
    }
    if (prev.draft === undefined) return
    // The version just saved / synced: base has already changed, so the draft should clear
    if (savedText !== prev.saved || !sameEditorText(prev.base, base)) return
    // User changed the body back to base (undid to the end): not lost, just no longer needed
    if (sameEditorText(prev.draft, base)) return
    const backup = draftBackupRef.current
    if (backup === undefined || sameEditorText(backup, base)) return
    onToast?.(t('Restored unsaved changes'))
    onDraftRef.current(backup)
  }, [draft, base, savedText, onToast])

  const state: SaveState = saving
    ? 'saving'
    : saveError
      ? 'error'
      : draft === undefined
        ? 'saved'
        : 'dirty'

  // The preview reads the draft-stage copy too: changing the body then switching to preview
  // still showing the old version is the easiest way to make people think "it didn't take".
  // External md uses strict GFM semantics (soft line breaks do not wrap): badge-style
  // "one per line" writing should flow side by side like GitHub in the preview, instead of being
  // stacked into a column by <br> (see renderNoteGfm in lib/markdown)
  /*
   * Typesetting a whole Typst / LaTeX document is heavy, yet the editor sends this body down
   * once per keystroke. Wait 220ms after you stop typing before typesetting: in split-column
   * editing this cell is a **hidden reading view**, typesetting early buys nothing; if the body
   * just changed when switching to reading view, it appears one beat late at worst — traded for
   * no typing stutter.
   */
  const isTypesetSource = /\.(typ|typst|tex)$/i.test(path)
  const typesetText = useDebouncedValue(text, 220, isTypesetSource)
  const html = useMemo(() => {
    if (!previewable) return ''
    if (/\.(typ|typst)$/i.test(path)) {
      return renderTypst(typesetText)
    }
    if (/\.tex$/i.test(path)) {
      return renderLatex(typesetText)
    }
    if (!path.toLowerCase().endsWith('.md')) return ''
    const { masked, tokens } = maskChipTokens(typesetText)
    return restoreChipTokens(renderNoteGfm(masked), tokens)
  }, [typesetText, previewable, path])
  const isHtml = /\.html?$/i.test(path)
  /**
   * Images beside the document (relative-path references, e.g. `![图](hero.png)`): resolved
   * against this external file's **own directory** and read as data URLs (see lib/docImages).
   * Production CSP does not allow file:, so this hydration channel is the only way an external
   * doc's images can show. When path changes (file swapped), the resolver follows.
   */
  const resolveLocalImage = useMemo(() => createLocalDocImageResolver(path), [path])

  /*
   * Outline for external md (used by the floating outline button, see DocFloat). Same hook set
   * as NodeNote: in source view or non-md files those two body blocks don't render at all, ref
   * is null, and the extracted outline is naturally an empty array. The handle is fitted into
   * the slot the same way as NodeNote — no deps, remounted every render, cleared on unmount.
   */
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const { outline, activeIndex, jumpTo } = useDocOutline({ bodyRef, scrollRef, html })

  /*
   * Ctrl + wheel font zoom in preview: shares the same appearance setting and the same hook as
   * node docs. The listener hangs on the preview area (including the scroll container), not on
   * the iframe / source editor — those two have their own zoom. .tex / .typ previews go through
   * this path too, so they zoom like markdown.
   */
  const zoomRootRef = useRef<HTMLDivElement | null>(null)
  const {
    zoomPct,
    zoomHud,
  } = useDocZoom({
    rootRef: zoomRootRef,
    bodyRef,
    scrollRef,
    scale,
    ready: view === 'preview' && !isHtml && previewable && !loading && !!html,
    enabled: view === 'preview' && !isHtml,
  })

  /*
   * Body context menu (copy / paste / reveal source): wiring and the three actions' landing
   * see note/useDocContextMenu. Paste lands in the **draft stage** (edit), the same as editing
   * directly in source view; reveal source hands the view switch to the upper layer (that is a
   * per-tab choice; this component does not know tabs, it only forwards "which span is selected",
   * see lib/docReveal).
   */
  const {
    menu: ctxMenu,
    menuRef: ctxMenuRef,
    mounted: ctxMenuMounted,
    closing: ctxMenuClosing,
    close: ctxMenuClose,
    runCopy: ctxCopy,
    runPaste: ctxPaste,
    runReveal: ctxReveal,
  } = useDocContextMenu({
    bodyRef,
    content: text,
    onInsert: (snippet, loc) => edit(text.slice(0, loc.start) + snippet + text.slice(loc.end)),
    onRevealSource,
    onError: onToast,
    onCopied: () => onToast?.(t('Copied as Markdown')),
  })

  /*
   * Annotation layer: marks / annotations / "understood" on the file browser page all land
   * here (see localDocAnnotations). When bound to a file node it writes the node; unbound
   * external files fall back to local storage — the same idea as the PDF local fallback.
   * The selection menu and three actions are handed to the content-rendering layer's generic
   * controller; this only gives "where it lives".
   */
  const { annotations, saveAnnotation, deleteAnnotation, updateAnnotation } = useLocalDocAnnotations({
    path,
    fileNodeId,
    nodeAnnotations,
    onUpdateNode: onPdfUpdateNode,
  })

  const surfaceStore = useMemo<SurfaceAnnotationStore>(
    () => ({
      annotations,
      save: ({ term, body, style, occurrence, anchor, existingId, id }) => {
        saveAnnotation(term, body, style, occurrence, anchor, existingId, id)
      },
      remove: deleteAnnotation,
      update: (annotation) => {
        updateAnnotation(annotationDomKey(annotation), {
          ...annotation,
          firstGlossId: annotation.firstGlossId ?? null,
          style: annotation.style ?? null,
        })
      },
    }),
    [annotations, saveAnnotation, deleteAnnotation, updateAnnotation],
  )

  /** Tab context for AI gloss / follow-up: local files have no node tab; title uses the file name, location the path */
  const aiContext = (term: string, occurrence = 0): UnderstandTabContext => ({
    kind: 'doc',
    title: name,
    detail: path,
    surroundings: excerptAround(text, term, occurrence),
  })

  /** Selection menu shares understand / note / mark across tabs; glosses live in the unified GlossPanel tip */
  const selection = useSurfaceSelection({
    rootRef: bodyRef,
    content: text,
    html,
    store: surfaceStore,
    aiContext,
    onToast,
  })

  /*
   * Annotation statistics: the button is on the left DocFloat; data and "reveal / edit /
   * delete" live in this body. Same registration approach as NodeNote, but scoped per tab
   * (annotScope): one cell looks only at its own file, and statistics do not spill over just
   * because another cell has a node doc open.
   */
  const editAnnotationRef = useRef<(a: Annotation) => void>(() => {})
  const deleteAnnotationRef = useRef<(id: string) => void>(() => {})
  deleteAnnotationRef.current = deleteAnnotation
  editAnnotationRef.current = (a) => selection.openGloss(annotationDomKey(a), a.term, 'browse')
  const viewRef = useRef(view)
  viewRef.current = view
  const revealSourceRef = useRef(onRevealSource)
  revealSourceRef.current = onRevealSource
  const toastRef = useRef(onToast)
  toastRef.current = onToast
  const annotHost = useMemo<AnnotHost>(
    () => ({
      annotations,
      onLocate: (a: Annotation) => {
        if (viewRef.current === 'preview' && revealAnnotationById(bodyRef.current, annotationDomKey(a)))
          return
        const anchor = annotationAnchorOf(a)
        if (anchor.type === 'doc') {
          // Source view has no wrapping span: forward the span; the upper layer switches to source and scrolls to that passage
          revealSourceRef.current?.({ start: anchor.start, end: anchor.end })
          return
        }
        if (anchor.type === 'browse' && anchor.locator?.type === 'doc') {
          // Browse anchor keeps the precise Markdown source span as its format locator
          revealSourceRef.current?.({ start: anchor.locator.start, end: anchor.locator.end })
          return
        }
        if (revealAnnotation(bodyRef.current, a.term, a.occurrence ?? 0)) return
        toastRef.current?.(t('That spot is no longer in the document'))
      },
      onEdit: (a: Annotation) => editAnnotationRef.current(a),
      onDelete: (a: Annotation) => deleteAnnotationRef.current(annotationDomKey(a)),
    }),
    [annotations],
  )
  useEffect(() => {
    setAnnotHost(annotScope, annotHost)
  }, [annotHost, annotScope])
  useEffect(() => () => setAnnotHost(annotScope, undefined), [annotScope])

  // Listen for reveal requests (smooth-scroll to the corresponding passage in preview view)
  useEffect(() => {
    return subscribeSourceReveal((key, rev) => {
      if (key !== localRevealKey(path)) return
      if (view === 'preview' && bodyRef.current) {
        const targetSnippet = text.slice(rev.start, rev.end).trim()
        if (!targetSnippet) return

        const firstLineSnippet = targetSnippet.split(/\r?\n/)[0].trim().slice(0, 30)
        if (!firstLineSnippet) return

        const elements = bodyRef.current.querySelectorAll<HTMLElement>('p, h1, h2, h3, h4, h5, h6, li, pre, blockquote')
        for (const el of elements) {
          if (el.textContent && el.textContent.includes(firstLineSnippet)) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' })
            el.classList.add('moji-reveal-flash')
            setTimeout(() => el.classList.remove('moji-reveal-flash'), 1800)
            break
          }
        }
      }
    })
  }, [path, view, text])

  useEffect(() => {
    if (outlineSlot) outlineSlot.current = outline.length ? { items: outline, activeIndex, jump: jumpTo } : null
  })
  useEffect(() => {
    const slot = outlineSlot
    return () => {
      if (slot) slot.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /*
   * Fade at both ends (same set as note body, see lib/scrollFade). Hangs here rather than in the
   * final return: the early returns below (loading / error / media / source / html) do not
   * render the scroll container, and the hook must be called unconditionally; the container
   * mounting one beat late is handled by the hook itself.
   */
  const scrollEdges = useScrollEdges(scrollRef)
  const mask = fadeMask(scrollEdges)

  const editorContainerRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (view === 'source') {
      const tryFocus = () => {
        const cm = editorContainerRef.current?.querySelector<HTMLElement>('.cm-content')
        if (cm && document.activeElement !== cm) {
          cm.focus()
          return true
        }
        return false
      }
      if (!tryFocus()) {
        const id1 = requestAnimationFrame(() => {
          if (!tryFocus()) setTimeout(tryFocus, 60)
        })
        return () => cancelAnimationFrame(id1)
      }
    }
  }, [view])

  // PDF file: handed straight to the dedicated PdfDocView for rendering (it carries its own loading state, pagination, and high-res vector rendering)
  if (isPdfFile(path)) {
    return (
      <PdfDocView
        path={path}
        scale={scale}
        onToast={onToast}
        onCreateNode={onPdfCreateNode}
        fileNodeId={fileNodeId}
        nodeAnnotations={nodeAnnotations}
        nodeOcrCache={nodeOcrCache}
        onUpdateNode={onPdfUpdateNode}
      />
    )
  }

  if (loading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-[12.5px] text-ink-faint">
        <Loader2 size={14} className="animate-spin" />
        {t('Reading {0}…', name)}
      </div>
    )
  }

  // Show an explanatory page when the file cannot be read — but if there are changes in the draft stage, still enter the editor: that is the user's work, it must stay visible
  if (error && draft === undefined) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <FileWarning size={22} className="text-ink-faint" />
        <p className="text-[13px] text-ink">{error}</p>
        <p className="max-w-[380px] text-[11.5px] leading-relaxed text-ink-faint">
          {t('Unyra only records the path of this file and does not copy its contents into the data directory. Once the file is moved or renamed it can no longer be read here — it has been removed from this list.')}
        </p>
      </div>
    )
  }

  // Media files: image / audio / video each render by mime, centered (there is no such thing as "source" to view)
  if (media) {
    if (loading) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-[12.5px] text-ink-faint">
          <Loader2 size={14} className="animate-spin" />
          {t('Reading {0}…', name)}
        </div>
      )
    }
    if (error || !mediaSrc) {
      return (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <FileWarning size={22} className="text-ink-faint" />
          <p className="text-[13px] text-ink">{error ?? t('Failed to read')}</p>
        </div>
      )
    }
    const mime = mediaSrc.mime
    const controls =
      mime.startsWith('video/') ? (
        <video src={mediaSrc.src} controls preload="metadata" className="max-h-full max-w-full" />
      ) : mime.startsWith('audio/') ? (
        <div className="flex w-full max-w-[520px] flex-col items-center gap-3">
          <span className="text-[12px] text-ink-faint">{name}</span>
          <audio src={mediaSrc.src} controls preload="metadata" className="w-full" />
        </div>
      ) : (
        <img src={mediaSrc.src} alt={name} className="max-h-full max-w-full object-contain" />
      )
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-card p-4">
        {controls}
      </div>
    )
  }

  /*
   * Both editing and reading bodies are **resident** (after the merged page, mode switch only
   * flips hidden, no rebuild): CodeMirror, the split preview's open/share ratio, and the reading
   * scroll position and outline are all kept as-is. Plain text that cannot render Markdown /
   * HTML goes through the browse-layer read-only source view (`PlainDocPreview`). The default
   * view is decided by tabs' viewOf: all local/workspace text files default to preview, and
   * source editing is one toggle away.
   */
  if (!previewable) {
    return (
      <>
        <div
          ref={editorContainerRef}
          className={view === 'source' ? 'relative flex min-h-0 flex-1 flex-col' : 'hidden'}
          {...(view !== 'source' ? { hidden: true } : {})}
        >
          <SourceEditor
            value={text}
            onChange={edit}
            state={state}
            error={saveError ?? error}
            label={path}
            historyKey={'local:' + path}
            scale={editorScale ?? scale}
            ext={extOf(path)}
            revealKey={localRevealKey(path)}
            onCloseTab={onCloseTab}
            onCloseOtherTabs={onCloseOtherTabs}
            onNewTab={onNewTab}
            onSync={handleSync}
          />
        </div>
        <div
          ref={bodyRef}
          className={
            view !== 'source' ? 'print-flat relative min-h-0 flex-1 overflow-auto bg-card' : 'hidden'
          }
          {...(view === 'source' ? { hidden: true } : {})}
        >
          <PlainDocPreview text={text} annotations={annotations} />
          {selection.overlay}
          {selection.tipPanel}
          {selection.chatPanel}
        </div>
      </>
    )
  }

  const safeHtml = isHtml ? sanitizeSandboxHtml(text) : ''

  return (
    <>
      {/*
        Editing state: two-column live preview (split open/share ratio and swap are kept alive
        in LiveSplitPreview). Stays mounted even while hidden — caret, undo stack, and split
        geometry are not lost when switching to reading state.
      */}
      <div
        ref={editorContainerRef}
        className={view === 'source' ? 'relative flex min-h-0 flex-1 flex-col' : 'hidden'}
        {...(view !== 'source' ? { hidden: true } : {})}
      >
        <LiveSplitPreview
          value={text}
          ext={extOf(path)}
          storageKey={'local:' + path}
          resolveLocalImage={resolveLocalImage}
        >
          <SourceEditor
            value={text}
            onChange={edit}
            state={state}
            error={saveError ?? error}
            label={path}
            historyKey={'local:' + path}
            scale={editorScale ?? scale}
            ext={extOf(path)}
            revealKey={localRevealKey(path)}
            onCloseTab={onCloseTab}
            onCloseOtherTabs={onCloseOtherTabs}
            onNewTab={onNewTab}
            onSplitView={() => toggleEditorPreview(true, 'local:' + path)}
            onSync={handleSync}
          />
        </LiveSplitPreview>
      </div>

      {isHtml ? (
        /*
          Reading state (html): iframe + empty sandbox, not content-in-DOM — local html may carry
          its own styles and scripts; injecting them into the host DOM would pollute app styling,
          and the scripts must not run. srcDoc is removed while hidden (undefined), so raw editing
          stops repeated iframe navigation; it loads only when switched back.
        */
        <div
          className={view !== 'source' ? 'print-flat flex min-h-0 flex-1 flex-col bg-white' : 'hidden'}
          {...(view === 'source' ? { hidden: true } : {})}
        >
          <iframe
            ref={setHtmlFrame}
            title={name}
            /*
             * allow-same-origin (without allow-scripts) keeps document scripts blocked while letting the
             * host bind the rendered DOM into the browse layer and attach marks/selection to it.
             */
            sandbox="allow-same-origin"
            srcDoc={view !== 'source' ? safeHtml : undefined}
            className="h-full w-full border-0 bg-white"
          />
          {htmlFrame && view !== 'source' && (
            <IframeBrowseSurface
              iframe={htmlFrame}
              scope="html"
              kind="html"
              annotations={annotations}
              store={surfaceStore}
              aiContext={(term, occurrence = 0) => ({
                kind: 'doc',
                title: name,
                detail: path,
                surroundings: excerptAround(htmlFrame.contentDocument?.body?.textContent ?? '', term, occurrence),
              })}
              onToast={onToast}
            />
          )}
        </div>
      ) : (
        <div
          ref={zoomRootRef}
          className={view !== 'source' ? 'print-flat relative min-h-0 flex-1 flex flex-col bg-card' : 'hidden'}
          {...(view === 'source' ? { hidden: true } : {})}
        >
          {/* The two-end fade mask hangs on a layer outside the scroll container: when both land
              on the same layer, the scroll compositor layer and mask layer nest together, and the
              edge has a history of flickering open a one-pixel seam (same reasoning as the note
              body side, see note/DocBody) */}
          <div className="flex min-h-0 flex-1 flex-col" style={{ maskImage: mask, WebkitMaskImage: mask }}>
            <div ref={scrollRef} className="doc-reader-scroll min-h-0 flex-1 overflow-y-auto overflow-x-auto">
              {/* Copy goes through source text the same way: the passage selected in preview should reach the clipboard as its Markdown form (see lib/copySource) */}
              <div
                ref={bodyRef}
                className="note-preview moji-node-note doc-measure doc-reader relative px-7 pt-2.5 pb-6"
                onCopy={(e) => copySelectionAsMarkdown(e, e.currentTarget, text)}
              >
                <ZenResizeHandles />
                {/* annotationSource carries the source span along with the rendered body (content
                    rendering display layer); selection / right-click "reveal source" all follow
                    this span, no full-text match needed */}
                <MarkdownView
                  html={html}
                  resolveLocalImage={resolveLocalImage}
                  annotations={annotations}
                  annotationSource={text}
                />
              </div>
            </div>
          </div>

          {/* Font-size ratio hint: same as node docs (flashes while Ctrl + wheel zooming) */}
          <DocZoomHud visible={zoomHud} pct={zoomPct} />

          {/* Body context menu (copy / paste / reveal source): fixed-position, mounted outside the
              preview layer so the scroll container does not clip it (see note/useDocContextMenu) */}
          {ctxMenuMounted && (
            <DocContextMenu
              menu={ctxMenu}
              menuRef={ctxMenuRef}
              closing={ctxMenuClosing}
              canPaste
              canReveal={!!onRevealSource}
              onCopy={ctxCopy}
              onPaste={ctxPaste}
              onReveal={ctxReveal}
              onClose={ctxMenuClose}
            />
          )}

          {/* Selection menu (same card as the node doc page): position and open/close both live in the content rendering layer */}
          {selection.overlay}
          {selection.tipPanel}

          {/* Follow-up window; glosses live in the shared GlossPanel tip */}
          {selection.chatPanel}
        </div>
      )}
    </>
  )
}
