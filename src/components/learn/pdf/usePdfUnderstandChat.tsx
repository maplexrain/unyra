/**
 * Gloss panel and follow-up chat for the PDF side: state, persistence, and overlay all live
 * here; PdfDocView only wires it up.
 *
 * The two UIs GlossPanel / UnderstandChatPanel are shared with the document page; the only
 * difference is storage — PDF glosses hang on the PdfAnnotation (`glosses`), and here they go
 * through pdfGlossPatch onto annotationModel's add/remove/update. Persistence is done
 * automatically by usePdfFileNode.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { AnnotationTurn } from '../../../learn/types'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import {
  primaryGlossOf,
  withGloss,
  withPrimaryGloss,
  withoutGloss,
} from '../../../learn/annotationModel'
import type { GlossOpenMode } from '../../../lib/annotation'
import { GlossPanel, type GlossMarkerRect } from '../note/GlossPanel'
import UnderstandChatPanel from '../understand/UnderstandChatPanel'
import { pdfAsAnnotation, pdfGlossList, pdfGlossPatch, type PdfAnnotation } from './pdfAnnotations'
import { annotationHighlightOf, withAnnotationHighlight } from '../../../learn/annotationHighlight'
import { t } from '../../../i18n'

interface Options {
  name: string
  annotations: PdfAnnotation[]
  setAnnotations: Dispatch<SetStateAction<PdfAnnotation[]>>
}

interface PanelState {
  id: string
  term: string
  mode: GlossOpenMode
  tab: UnderstandTabContext
  at?: { x: number; y: number }
  /** Hover/click marker rect in app viewport coords; the unified GlossPanel hugs it */
  markerRect?: GlossMarkerRect
  /** Force an initial card level (e.g. "annotate" opens the gloss manager even when a gloss exists) */
  initialLevel?: 1 | 2 | 3
  /** Opened by hovering a marker (close after pointer leaves marker + card) */
  hover?: boolean
  /** Interacted with: stays until outside click / Esc */
  pinned?: boolean
}

interface ChatState {
  id: string
  glossId: string
  term: string
  tab: UnderstandTabContext
  at?: { x: number; y: number }
}

export function usePdfGlossPanel({ name, annotations, setAnnotations }: Options) {
  const [panel, setPanel] = useState<PanelState | null>(null)
  const panelRef = useRef<PanelState | null>(null)
  panelRef.current = panel
  const hideTimerRef = useRef<number | null>(null)
  const [chat, setChat] = useState<ChatState | null>(null)

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current != null) {
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }, [])

  useEffect(() => clearHideTimer, [clearHideTimer])

  const tabFor = useCallback(
    (pageNum: number): UnderstandTabContext => ({
      kind: 'pdf',
      title: name,
      detail: t('Page {0}', pageNum),
    }),
    [name],
  )

  /**
   * Open the gloss panel: id is this marker, mode decides whether a gloss is generated right away
   * or waits for the user to write one.
   *
   * On a newly created marker, `setAnnotations` was just queued and the annotations in this
   * closure do not include it yet; do not return early because of that — open the panel anyway,
   * and the next render with the fresh annotations will paint it.
   * Fall back to the caller-supplied pageNum when the marker is not found (for a new marker that
   * is the page of the current selection).
   */
  const openGloss = useCallback(
    (
      id: string,
      term: string,
      mode: GlossOpenMode = 'browse',
      at?: { x: number; y: number },
      pageNum?: number,
      initialLevel?: 1 | 2 | 3,
    ) => {
      clearHideTimer()
      const a = annotations.find((x) => x.id === id)
      const page = a?.pageNum ?? pageNum ?? 1
      setPanel({
        id,
        term: a?.text || term,
        mode,
        tab: tabFor(page),
        ...(at ? { at } : {}),
        ...(initialLevel ? { initialLevel } : {}),
        pinned: true,
        hover: false,
      })
    },
    [annotations, clearHideTimer, tabFor],
  )

  const closeGloss = useCallback(() => {
    clearHideTimer()
    setPanel(null)
  }, [clearHideTimer])

  /** Hovering a PDF marker opens the same GlossPanel used by every other tab */
  const hoverGloss = useCallback(
    (id: string, term: string, markerRect: GlossMarkerRect, pageNum?: number) => {
      clearHideTimer()
      setPanel((prev) => {
        if (prev && prev.pinned) return prev
        if (prev && prev.id === id) return { ...prev, markerRect, hover: true }
        const a = annotations.find((x) => x.id === id)
        const page = a?.pageNum ?? pageNum ?? 1
        return {
          id,
          term: a?.text || term,
          mode: 'browse',
          tab: tabFor(page),
          markerRect,
          hover: true,
          pinned: false,
        }
      })
    },
    [annotations, clearHideTimer, tabFor],
  )

  const openGlossAtMarker = useCallback(
    (id: string, term: string, markerRect: GlossMarkerRect, pageNum?: number) => {
      clearHideTimer()
      const a = annotations.find((x) => x.id === id)
      const page = a?.pageNum ?? pageNum ?? 1
      setPanel((prev) =>
        prev && prev.id === id
          ? { ...prev, markerRect, hover: false, pinned: true }
          : { id, term: a?.text || term, mode: 'browse', tab: tabFor(page), markerRect, hover: false, pinned: true },
      )
    },
    [annotations, clearHideTimer, tabFor],
  )

  const enterGloss = useCallback(() => clearHideTimer(), [clearHideTimer])

  const leaveGloss = useCallback(() => {
    clearHideTimer()
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null
      const cur = panelRef.current
      if (cur && cur.hover && !cur.pinned) setPanel(null)
    }, 220)
  }, [clearHideTimer])

  const pinGloss = useCallback(() => {
    clearHideTimer()
    setPanel((prev) => (prev ? { ...prev, hover: false, pinned: true } : prev))
  }, [clearHideTimer])

  const panelAnchor = (p: PanelState): { x: number; y: number } | undefined =>
    p.at ?? (p.markerRect ? { x: p.markerRect.left + p.markerRect.width / 2, y: p.markerRect.top } : undefined)

  const current = panel ? annotations.find((a) => a.id === panel.id) : undefined
  const currentGlosses = useMemo(() => (current ? pdfGlossList(current) : []), [current])

  const mutate = useCallback(
    (id: string, fn: (anno: ReturnType<typeof pdfAsAnnotation>) => ReturnType<typeof pdfAsAnnotation>) => {
      setAnnotations((prev) => pdfGlossPatch(prev, id, fn))
    },
    [setAnnotations],
  )

  /*
   * The panel renders off `panel` only: on a new marker annotations carry that entry one render
   * later, so using `current` as the render gate would swallow the just-opened panel (user:
   * clicking the marker does nothing).
   * When that entry is actually deleted, onUnmark / switching files closes it; this layer does
   * not fall back here.
   */
  const glossLayer = panel ? (
    <GlossPanel
      key={panel.id}
      term={panel.term}
      glosses={currentGlosses}
      {...(current?.primaryGlossId ? { primaryGlossId: current.primaryGlossId } : {})}
      global={current?.global === true}
      globalSupported={false}
      highlight={annotationHighlightOf(current ? pdfAsAnnotation(current) : undefined)}
      onSetHighlight={(color) => mutate(panel.id, (anno) => withAnnotationHighlight(anno, color))}
      mode={panel.mode}
      {...(panel.initialLevel ? { initialLevel: panel.initialLevel } : {})}
      tab={panel.tab}
      {...(panel.at ? { anchor: panel.at } : {})}
      {...(panel.markerRect ? { markerRect: panel.markerRect } : {})}
      onMouseEnter={enterGloss}
      onMouseLeave={leaveGloss}
      onInteract={pinGloss}
      onSaveGloss={(gloss) => mutate(panel.id, (anno) => withGloss(anno, gloss))}
      onDeleteGloss={(glossId) => mutate(panel.id, (anno) => withoutGloss(anno, glossId))}
      onSetPrimary={(glossId) => mutate(panel.id, (anno) => withPrimaryGloss(anno, glossId))}
      onToggleGlobal={(next) =>
        mutate(panel.id, (anno) => {
          const updated = { ...anno }
          if (next) updated.global = true
          else delete updated.global
          return updated
        })
      }
      onUnmark={() => {
        clearHideTimer()
        setAnnotations((prev) => prev.filter((a) => a.id !== panel.id))
        setPanel(null)
      }}
      onFollowUp={(gloss) => {
        const anchor = panelAnchor(panel)
        clearHideTimer()
        setChat({
          id: panel.id,
          glossId: gloss.id,
          term: panel.term,
          tab: panel.tab,
          ...(anchor ? { at: anchor } : {}),
        })
        setPanel(null)
      }}
      onClose={closeGloss}
    />
  ) : null

  const chatAnno = chat ? annotations.find((a) => a.id === chat.id) : undefined
  const chatGloss = chatAnno && chat ? pdfGlossList(chatAnno).find((g) => g.id === chat.glossId) : undefined

  const chatLayer =
    chat && chatAnno && chatGloss ? (
      <UnderstandChatPanel
        key={`${chat.id}:${chat.glossId}`}
        term={chat.term}
        tabLabel={`${name} · ${chat.tab.detail ?? ''}`}
        request={{ term: chat.term, tab: chat.tab }}
        explanation={chatGloss.body}
        {...(chatGloss.thread ? { initialThread: chatGloss.thread } : {})}
        {...(chat.at ? { anchor: chat.at } : {})}
        onPersist={(patch) => {
          const body = patch.body
          const thread: AnnotationTurn[] | undefined = patch.thread
          mutate(chat.id, (anno) => {
            const list = anno.glosses ?? []
            const at = list.findIndex((g) => g.id === chat.glossId)
            if (at < 0) return anno
            const next = list.map((g, i) =>
              i === at ? { ...g, ...(body !== undefined ? { body } : {}), ...(thread !== undefined ? { thread } : {}) } : g,
            )
            return { ...anno, glosses: next }
          })
        }}
        onClose={() => setChat(null)}
      />
    ) : null

  /** "Follow up" on the hover card: follow the primary gloss (if there is none, open the panel first to write one) */
  const followUp = useCallback(
    (id: string, term: string, at?: { x: number; y: number }) => {
      const a = annotations.find((x) => x.id === id)
      if (!a) return
      const primary = primaryGlossOf(pdfAsAnnotation(a))
      if (!primary) {
        openGloss(id, term, 'manual', at)
        return
      }
      setPanel(null)
      setChat({ id, glossId: primary.id, term: a.text || term, tab: tabFor(a.pageNum), ...(at ? { at } : {}) })
    },
    [annotations, openGloss, tabFor],
  )

  return {
    openGloss,
    closeGloss,
    followUp,
    glossLayer,
    chatLayer,
    hoverGloss,
    openGlossAtMarker,
    enterGloss,
    leaveGloss,
    pinGloss,
  }
}