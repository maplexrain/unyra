/**
 * Host-side controller for opaque-origin guest surfaces (super-doc sandbox).
 *
 * The guest (which cannot share DOM with the host) reports selection/menu actions through
 * postMessage using the same protocol as the web tab:
 * - menu click → shared `planSelectionAction` → persist browse anchor → open host GlossPanel;
 * - in-page card action → open host GlossPanel / follow-up window.
 * Persistence goes through the same `SurfaceAnnotationStore` as all other browse surfaces.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Annotation, AnnotationAnchor } from '../../../learn/types'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import type { GlossOpenMode } from '../../../lib/annotation'
import {
  annotationAnchorOf,
  annotationDomKey,
  findAnnotationById,
  glossesOf,
  newAnnotationId,
  primaryGlossOf,
  withGloss,
  withoutGloss,
  withPrimaryGloss,
  textAnchorsOverlap,
} from '../../../learn/annotationModel'
import { planSelectionAction, type SelectionMenuActionKey } from '../selection/selectionActions'
import { GlossPanel } from '../note/GlossPanel'
import UnderstandChatPanel from '../understand/UnderstandChatPanel'
import { t } from '../../../i18n'
import type { SurfaceAnnotationStore } from '../surface/useSurfaceSelection'

export interface GuestSelectionPayload {
  text?: string
  term?: string
  occurrence?: number
  start?: number
  end?: number
  action?: string
}

export interface GuestMarkRect {
  left: number
  top: number
  width: number
  height: number
}

export interface GuestSelectionBridgeResult {
  handleSelection: (payload: GuestSelectionPayload) => void
  handleMarkAction: (id: string, actionId: string) => void
  /** Marker hovered in the guest: open the shared GlossPanel hugging this host-viewport rect */
  handleMarkHover: (id: string, rect: GuestMarkRect) => void
  /** Pointer left a guest marker: close the hover tip after a short grace period */
  handleMarkLeave: (id: string) => void
  overlay: ReactNode
}

export function useGuestSelectionBridge(opts: {
  scope: string
  annotations: Annotation[]
  store: SurfaceAnnotationStore
  tab: UnderstandTabContext
  aiContext: (term: string, occurrence?: number) => UnderstandTabContext
  onToast?: (msg: string) => void
}): GuestSelectionBridgeResult {
  const { scope, annotations, store, tab, aiContext, onToast } = opts
  const [gloss, setGloss] = useState<{
    id: string
    term: string
    mode: GlossOpenMode
    initialLevel?: 1 | 2 | 3
    at?: { x: number; y: number }
    markerRect?: GuestMarkRect
    hover?: boolean
    pinned?: boolean
  } | null>(null)
  const hideTimerRef = useRef<number>(0)
  const clearHideTimer = () => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = 0
    }
  }
  useEffect(() => () => clearHideTimer(), [])
  const scheduleHide = (id: string) => {
    clearHideTimer()
    hideTimerRef.current = window.setTimeout(() => {
      setGloss((cur) => (cur && cur.hover && !cur.pinned && cur.id === id ? null : cur))
      hideTimerRef.current = 0
    }, 220)
  }
  const [chat, setChat] = useState<{
    id: string
    glossId: string
    term: string
    tab: UnderstandTabContext
  } | null>(null)

  const toast = (msg: string) => onToast?.(msg)
  const annoOf = (id: string): Annotation | undefined => findAnnotationById(annotations, id)

  const handleSelection = (payload: GuestSelectionPayload) => {
    const term = (payload.term ?? payload.text ?? '').trim()
    if (!term) return
    const action = (
      payload.action === 'understand' || payload.action === 'note' || payload.action === 'mark'
        ? payload.action
        : null
    ) as SelectionMenuActionKey | null
    if (!action) return
    const occurrence = Math.max(0, payload.occurrence ?? 0)
    const start = typeof payload.start === 'number' && Number.isFinite(payload.start) && payload.start >= 0 ? payload.start : NaN
    const end = typeof payload.end === 'number' && Number.isFinite(payload.end) && payload.end > start ? payload.end : NaN
    const anchor: AnnotationAnchor =
      Number.isFinite(start) && Number.isFinite(end)
        ? {
            type: 'browse',
            scope,
            start: Math.floor(start),
            end: Math.floor(end),
            quote: term,
          }
        : { type: 'term', term, occurrence }

    const existing =
      (anchor.type === 'browse'
        ? annotations.find((a) => {
            const other = annotationAnchorOf(a)
            if (other.type === 'browse' || other.type === 'doc' || other.type === 'web') {
              return textAnchorsOverlap(other, anchor)
            }
            return false
          })
        : undefined) ??
      annotations.find((a) => a.term === term && (a.occurrence ?? 0) === occurrence)

    const plan = planSelectionAction({
      key: action,
      term,
      ...(existing ? { existingId: annotationDomKey(existing) } : {}),
    })
    if (!plan) return
    if (plan.type === 'open') {
      clearHideTimer()
      setGloss({
        id: plan.id,
        term: existing?.term || term,
        mode: plan.ai ? 'ai' : 'browse',
        ...(plan.level === 2 && !plan.ai ? { initialLevel: 2 } : {}),
        pinned: true,
        ...(action === 'mark'
          ? { at: { x: window.innerWidth - 40, y: window.innerHeight / 3 } }
          : {}),
      })
      return
    }
    const id = newAnnotationId()
    store.save({ id, term, body: '', occurrence, anchor })
    if (plan.toast) {
      toast(t(plan.toast))
      return
    }
    toast(t(plan.ai ? '已标记，正在让 AI 写释义' : '已标记，稍后可在释义面板里写释义'))
    clearHideTimer()
    setGloss({
      id,
      term,
      mode: plan.ai ? 'ai' : 'browse',
      ...(plan.level === 2 && !plan.ai ? { initialLevel: 2 } : {}),
      pinned: true,
    })
  }

  const handleMarkHover = (id: string, rect: GuestMarkRect) => {
    const anno = annoOf(id)
    if (!anno) return
    if (gloss?.pinned) return
    clearHideTimer()
    setGloss((prev) => ({
      id: annotationDomKey(anno),
      term: anno.term,
      mode: 'browse',
      markerRect: rect,
      hover: true,
      pinned: false,
      ...(prev && prev.id === annotationDomKey(anno) ? { at: prev.at } : {}),
    }))
  }

  const handleMarkLeave = (id: string) => {
    if (!gloss || !gloss.hover || gloss.pinned || gloss.id !== id) return
    scheduleHide(id)
  }

  const handleMarkAction = (id: string, actionId: string) => {
    const anno = annoOf(id)
    if (!anno) return
    if (actionId === 'followup') {
      const primary = primaryGlossOf(anno)
      if (!primary?.body.trim()) return
      setChat({ id: annotationDomKey(anno), glossId: primary.id, term: anno.term, tab: aiContext(anno.term, anno.occurrence ?? 0) })
      setGloss(null)
      return
    }
    if (actionId === 'edit') {
      clearHideTimer()
      setGloss({ id: annotationDomKey(anno), term: anno.term, mode: 'browse', pinned: true })
    }
  }

  const glossTarget = gloss ? annoOf(gloss.id) : undefined
  const chatAnno = chat ? annoOf(chat.id) : undefined
  const chatGloss = chatAnno && chat ? glossesOf(chatAnno).find((g) => g.id === chat.glossId) : undefined

  const updateAnno = (next: Annotation) => store.update(next)
  const overlay = useMemo<ReactNode>(() => {
    const out: ReactNode[] = []
    if (gloss && glossTarget) {
      out.push(
        <GlossPanel
          key={`gloss:${gloss.id}`}
          term={gloss.term}
          glosses={glossesOf(glossTarget)}
          {...(glossTarget.primaryGlossId ? { primaryGlossId: glossTarget.primaryGlossId } : {})}
          global={glossTarget.global === true}
          globalSupported={false}
          mode={gloss.mode}
          {...(gloss.initialLevel ? { initialLevel: gloss.initialLevel } : {})}
          {...(gloss.markerRect ? { markerRect: gloss.markerRect } : {})}
          {...(gloss.at ? { anchor: gloss.at } : {})}
          tab={tab}
          onMouseEnter={clearHideTimer}
          onMouseLeave={() => {
            if (gloss.hover && !gloss.pinned) scheduleHide(gloss.id)
          }}
          onInteract={() => {
            clearHideTimer()
            setGloss((cur) => (cur ? { ...cur, pinned: true, hover: false } : cur))
          }}
          onSaveGloss={(next) => {
            let updated = withGloss(glossTarget, next)
            if (glossTarget.global !== true) updated = withPrimaryGloss(updated, next.id)
            updateAnno(updated)
          }}
          onDeleteGloss={(glossId) => updateAnno(withoutGloss(glossTarget, glossId))}
          onSetPrimary={(glossId) => updateAnno(withPrimaryGloss(glossTarget, glossId))}
          onToggleGlobal={(next) => {
            const updated: Annotation = { ...glossTarget }
            if (next) updated.global = true
            else delete updated.global
            updateAnno(updated)
          }}
          onUnmark={() => {
            setGloss(null)
            store.remove(annotationDomKey(glossTarget))
          }}
          onFollowUp={(g) => {
            clearHideTimer()
            setChat({ id: annotationDomKey(glossTarget), glossId: g.id, term: gloss.term, tab })
            setGloss(null)
          }}
          onClose={() => {
            clearHideTimer()
            setGloss(null)
          }}
        />,
      )
    }
    if (chat && chatAnno && chatGloss) {
      out.push(
        <UnderstandChatPanel
          key={`chat:${chat.id}:${chat.glossId}`}
          term={chat.term}
          tabLabel={chat.tab.title}
          request={{ term: chat.term, tab: chat.tab }}
          explanation={chatGloss.body}
          {...(chatGloss.thread ? { initialThread: chatGloss.thread } : {})}
          onPersist={(patch) => {
            const latest = annoOf(chat.id)
            if (!latest) return
            const list = glossesOf(latest)
            const at = list.findIndex((g) => g.id === chat.glossId)
            if (at < 0) return
            store.update(withGloss(latest, { ...list[at]!, ...patch }))
          }}
          onClose={() => setChat(null)}
        />,
      )
    }
    return out.length ? <>{out}</> : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gloss, glossTarget, chat, chatAnno, chatGloss, annotations])

  return { handleSelection, handleMarkAction, handleMarkHover, handleMarkLeave, overlay }
}