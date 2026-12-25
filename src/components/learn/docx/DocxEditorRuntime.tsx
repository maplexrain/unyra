/*
 * **Re-runtime** of the built-in DOCX editor: OOXML parsing, pagination/layout and editing all
 * live in this lazy-loaded package.
 *
 * Why split it out: @docx-editor.dev/core is a sizable bundle, downloaded only when a .docx is
 * actually opened; the tab loader (DocxDocView) reads the bytes first, then mounts this component.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { DocxEditor, type DocxEditorRef } from '@docx-editor.dev/react'
import { zhCN } from '@docx-editor.dev/i18n'
import { AlertCircle, Eye, Pencil, RotateCw, X } from 'lucide-react'
import type { Annotation, DocView } from '../../../learn/types'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import { excerptAround } from '../../../lib/contentSurface'
import { useLocalBrowseStore } from '../browse/useLocalBrowseStore'
import { useBrowseSurface } from '../browse/useBrowseSurface'
import {
  goToHeading as jumpToHeading,
  ZOOM_MAX,
  ZOOM_MIN,
} from '@docx-editor.dev/core/editor'
import '@docx-editor.dev/react/styles.css'
import { t } from '../../../i18n'
import { isDarkAppearance, useAppearance } from '../../../lib/appearance'
import { markBinaryDocDirty, registerBinaryDoc, unregisterBinaryDoc } from '../../../learn/binaryDocs'
import DocxSidebar, { type DocxOutlineHeading } from './DocxSidebar'
import { isUserDocxChange } from './docxDirty'
import './docx-theme.css'

/** Topbar reveal zone: moving the mouse within the 70px above the editing area fades the collapsed topbar in */
const TOPBAR_REVEAL_HEIGHT = 70

export interface DocxEditorRuntimeProps {
  tabId: string
  path: string
  bytes: Uint8Array
  title: string
  /** In focus: Ctrl+S takes over only while this tab is active */
  active: boolean
  /** true = editable (DOCX tabs default to edit mode, see viewOf in learn/tabs); false = read-only browse */
  editing: boolean
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  onUpdateNode?: (patch: { annotations?: Annotation[] }) => void
  onViewChange: (view: DocView) => void
  /** Write back to the original file; return null on success, a ready-to-show message on failure */
  onSaveBytes: (bytes: Uint8Array) => Promise<string | null>
  onToast: (message: string) => void
  /** Dirty flag change (the outer layer decides whether to auto-reload on an external file change) */
  onDirtyChange?: (dirty: boolean) => void
}

/**
 * The save button and Ctrl+S share one save chain.
 *
 * The editor keeps the undo stack and selection internally; here we only take the current
 * serialized result from the ref and write it back at a fixed binary slot, without rebuilding the
 * document, so the cursor isn't lost after saving.
 */
export default function DocxEditorRuntime({
  tabId,
  path,
  bytes,
  title,
  active,
  editing,
  fileNodeId,
  nodeAnnotations,
  onUpdateNode,
  onViewChange,
  onSaveBytes,
  onToast,
  onDirtyChange,
}: DocxEditorRuntimeProps) {
  const editorRef = useRef<DocxEditorRef | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const docxRootRef = useRef<HTMLDivElement | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [outline, setOutline] = useState<DocxOutlineHeading[]>([])
  const [topbarOpen, setTopbarOpen] = useState(false)
  const inFlightRef = useRef<Promise<boolean> | null>(null)
  const appearance = useAppearance()
  // The editor only knows light/dark/system; custom palettes use their declared base.
  const colorMode = appearance.theme === 'system' ? 'system' : isDarkAppearance(appearance) ? 'dark' : 'light'

  const markDirty = useCallback(
    (next: boolean) => {
      setDirty(next)
      markBinaryDocDirty(tabId, next)
      onDirtyChange?.(next)
    },
    [onDirtyChange, tabId],
  )

  const save = useCallback((): Promise<boolean> => {
    // Reuse the same promise while saving is in flight: if the user saves then closes the tab
    // right away, the close flow waits for it to land; don't call failure just because saving=true.
    if (inFlightRef.current) return inFlightRef.current
    const editor = editorRef.current
    if (!editor) return Promise.resolve(false)
    const run = (async (): Promise<boolean> => {
      setSaving(true)
      setSaveError(null)
      try {
        const buf = await editor.save()
        if (!buf) {
          setSaveError(t('The editor is not ready yet; try again in a moment'))
          return false
        }
        const error = await onSaveBytes(new Uint8Array(buf))
        if (error) {
          setSaveError(error)
          onToast(error)
          return false
        }
        markDirty(false)
        onToast(t('Saved "{0}"', title))
        return true
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setSaveError(message || t('Save failed'))
        onToast(message || t('Save failed'))
        return false
      } finally {
        setSaving(false)
      }
    })()
    inFlightRef.current = run
    void run.finally(() => {
      if (inFlightRef.current === run) inFlightRef.current = null
    })
    return run
  }, [markDirty, onSaveBytes, onToast, title])

  // The save function rebuilds with the saving state; registering it in the close flow goes through
  // a ref, to avoid "unregister → clear dirty → re-register" on every saving change and wiping the unsaved flag.
  const saveRef = useRef<() => Promise<boolean>>(async () => false)
  useEffect(() => {
    saveRef.current = save
  }, [save])
  useEffect(() => {
    registerBinaryDoc(tabId, () => saveRef.current())
    return () => unregisterBinaryDoc(tabId)
  }, [tabId])

  const refreshOutline = useCallback((): void => {
    const editor = editorRef.current?.getEditor()
    setOutline(editor ? [...editor.getOutline()] : [])
  }, [])

  const goToOutline = useCallback((blockId: string): void => {
    const editor = editorRef.current?.getEditor()
    if (editor) jumpToHeading(editor, blockId)
  }, [])

  // Ctrl+wheel zooms the view directly (trackpad pinch also carries ctrlKey). Intercept in the
  // capture phase, both to stop Chromium's own whole-window zoom and to keep the editor's other wheel handlers from taking over.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return
      const editor = editorRef.current?.getEditor()
      if (!editor) return
      event.preventDefault()
      event.stopPropagation()
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
      const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(editor.getZoom() * factor * 100) / 100))
      editor.setZoom(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false, capture: true })
    return () => el.removeEventListener('wheel', onWheel, true)
  }, [])

  // Ctrl+S: intercept in the capture phase first, so the global "save current document" doesn't treat it as a plain text tab.
  useEffect(() => {
    if (!active) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault()
        event.stopImmediatePropagation()
        void save()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [active, save])

  // Read-only preview DOM is a browse surface; editing modes keep their native editor selection.
  const { annotations, store } = useLocalBrowseStore({ path, fileNodeId, nodeAnnotations, onUpdateNode })
  const aiContext = (term: string, occurrence = 0): UnderstandTabContext => ({
    kind: 'doc',
    title,
    detail: path,
    surroundings: excerptAround(docxRootRef.current?.innerText ?? '', term, occurrence),
  })
  const selection = useBrowseSurface({
    rootRef: docxRootRef,
    scope: 'docx',
    kind: 'docx',
    annotations,
    store,
    aiContext,
    onToast,
    active: !editing && active,
  })

  return (
    <div ref={containerRef} className="unyra-docx relative flex min-h-0 flex-1 bg-paper-deep">
      <DocxSidebar
        dirty={dirty}
        editing={editing}
        saving={saving}
        saveError={saveError}
        onSave={() => void save()}
        outline={outline}
        onRefreshOutline={refreshOutline}
        onGoTo={goToOutline}
      />
      <div
        className="unyra-docx-editor-area relative min-h-0 min-w-0 flex-1"
        data-topbar-open={topbarOpen ? 'true' : undefined}
        onMouseMove={(event) => {
          const top = event.currentTarget.getBoundingClientRect().top
          setTopbarOpen(event.clientY - top <= TOPBAR_REVEAL_HEIGHT)
        }}
        onMouseLeave={() => setTopbarOpen(false)}
      >
        <div ref={docxRootRef} className="h-full">
          <DocxEditor
            ref={editorRef}
          document={bytes}
          // Only fonts the host can use; if the document declares a face missing locally, layout falls back on its own.
          // The font-replacement notice only interrupts reading and editing, so it's disabled here; a missing font isn't the user's problem.
          fonts={[]}
          fontNotice={false}
          mode={editing ? 'edit' : 'view'}
          title={title}
          i18n={zhCN}
          locale="zh-CN"
          measurementUnit="cm"
          colorMode={colorMode}
          menu={false}
          rulers={false}
          navigation={false}
          onSave={() => void save()}
          onReady={() => markDirty(false)}
          onChange={(change) => {
            if (isUserDocxChange(change)) markDirty(true)
          }}
          className="h-full"
          />
        </div>

        {/*
          Saving is an action that only gives feedback when the user presses the button; on failure,
          a red icon in the sidebar plus a toast can easily read as "no response". Here a persistent
          error bar keeps the reason and retry in view — especially when WPS / Word has the original
          file locked.
        */}
        {saveError && (
          <div className="unyra-docx-save-error" role="alert">
            <AlertCircle size={14} className="unyra-docx-save-error__icon" />
            <span className="unyra-docx-save-error__text">{saveError}</span>
            <button
              type="button"
              className="unyra-docx-save-error__retry"
              onClick={() => void save()}
              disabled={saving}
            >
              <RotateCw size={12} className={saving ? 'animate-spin' : undefined} />
              {t('Retry')}
            </button>
            <button
              type="button"
              className="unyra-docx-save-error__close"
              aria-label={t('Close')}
              title={t('Close')}
              onClick={() => setSaveError(null)}
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>
      {/* Read-only browse by default; editing is an explicit action, with buttons fixed top-left/top-right, no menu to dig through */}
      <button
        type="button"
        className="unyra-docx-mode-toggle"
        aria-pressed={editing}
        title={editing ? t('Switch to preview mode') : t('Switch to edit mode')}
        onClick={() => onViewChange(editing ? 'preview' : 'source')}
      >
        {editing ? <Eye size={14} /> : <Pencil size={14} />}
        <span>{editing ? t('Preview') : t('Edit')}</span>
      </button>
      {selection.overlay}
      {selection.tipPanel}
      {selection.chatPanel}
    </div>
  )
}
