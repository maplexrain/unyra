/**
 * Host-side browse layer for guest-rendered content (webview pages, sandboxed super-doc).
 *
 * Guest DOM cannot join the host browse root, so this hook provides the same contract as
 * `useSurfaceSelection` over a small relay protocol:
 * - the guest measures the selection into canonical text/mark offsets + a viewport rect;
 * - the host owns the one shared selection menu (`SelectionMenuPopup`), the shared
 *   `planSelectionAction` semantics, persistence, the shared `GlossPanel` tip and chat panel;
 * - marker hover/click geometry is converted to host coordinates by the caller and fed here.
 *
 * All surfaces using this hook therefore behave identically to document / PDF / iframe tabs:
 * same menu, same three actions, same tip, same follow-up window.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import type { Annotation, AnnotationAnchor, AnnotationStyle, Gloss } from '../../../learn/types'
import { clamp } from '../../../lib/num'
import type { SurfaceSelection } from '../../../lib/contentSurface'
import type { GlossOpenMode } from '../../../lib/annotation'
import {
  annotationDomKey,
  findAnnotationById,
  glossesOf,
  newAnnotationId,
  primaryGlossOf,
  withGloss,
  withPrimaryGloss,
  withoutGloss,
} from '../../../learn/annotationModel'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import { t } from '../../../i18n'
import { SelectionMenuPopup, type MenuAction } from '../note/selectionMenu'
import { GlossPanel } from '../note/GlossPanel'
import UnderstandChatPanel from '../understand/UnderstandChatPanel'
import { useSelectionMenuHotkeys } from '../selection/useSelectionMenuHotkeys'
import type { HighlightColorKey } from '../../../../shared/annotationHighlights'
import {
  annotationHighlightOf,
  styleForHighlight,
  withAnnotationHighlight,
} from '../../../learn/annotationHighlight'
import { planSelectionAction, type SelectionMenuActionKey } from '../selection/selectionActions'
import type { SurfaceAnnotationStore } from '../surface/useSurfaceSelection'
import type { SelectionMenuItem } from '../selection/SelectionMenuCard'
import {
  SELECTION_METRICS,
  selectionArrowFor,
  type SelectionArrow,
} from '../../../../shared/selectionMenuDefs'
import {
  buildSelectionAnchor,
  findExistingGuestAnnotation,
  type GuestBrowseRect,
  type GuestBrowseSelection,
} from './guestBrowseAnchor'

export type { GuestBrowseRect, GuestBrowseSelection }

export interface GuestBrowseSurfaceOptions {
  /** Browse scope stored on anchors ('web', 'superdoc', ...) */
  scope: string
  /** Whether start/end offsets come from the web page text flow (kept in anchor.locator) */
  webLocator?: boolean
  annotations: Annotation[]
  store: SurfaceAnnotationStore
  /** AI / follow-up tab context; undefined means this surface cannot run AI here */
  tabContext: (term: string, occurrence?: number) => UnderstandTabContext | undefined
  /** Label on the follow-up window; defaults to the tab title */
  chatLabel?: (tab: UnderstandTabContext) => string
  /** Save a new empty mark; return false when the caller handled/deferred it (unbound-node gate) */
  saveMark: (input: {
    id: string
    term: string
    occurrence: number
    anchor: AnnotationAnchor
    action: SelectionMenuActionKey
    rect: GuestBrowseRect
    /** Present for a shortcut color pick; even 'theme' signals "quick mark without opening the tip" */
    highlight?: HighlightColorKey
    /** Style to persist on the new mark (explicit highlight color, or empty for theme default) */
    style?: AnnotationStyle
  }) => boolean
  onToast?: (msg: string) => void
  /** Called when the selection menu opens/closes so the guest can enable/disable number keys */
  onMenuActiveChange?: (active: boolean) => void
  /** Extra menu items after the built-ins (plugin selection actions), built for the current selection */
  extraItems?: (selection: { text: string; term: string; occurrence: number }) => SelectionMenuItem[]
}

export interface GuestBrowseSurfaceResult {
  /** Guest reported a selection snapshot (null = cleared) */
  handleSelection: (selection: GuestBrowseSelection | null) => void
  /** Guest-level menu action (numeric hotkey pressed while focus stayed in the guest) */
  handleGuestAction: (action: string) => void
  handleMarkHover: (id: string, rect: GuestBrowseRect) => void
  handleMarkLeave: (id: string) => void
  /** Guest reported a blank-area click (webview/superdoc): dismiss the shared tip */
  dismissTip: () => void
  /** Open the shared tip for an existing mark (rail edit / jump / follow-up fallback) */
  openTip: (
    id: string,
    opts?: {
      mode?: GlossOpenMode
      initialLevel?: 1 | 2 | 3
      anchor?: { x: number; y: number }
      markerRect?: GuestBrowseRect
    },
  ) => void
  /** Open follow-up for a mark (uses primary gloss; opens the manager when there is none) */
  openChatForMark: (id: string) => void
  /** Whether the host selection menu is open (guests enable their numeric hotkey relay while true) */
  menuActive: boolean
  menuRef: RefObject<HTMLDivElement | null>
  overlay: ReactNode
  tipPanel: ReactNode
  chatPanel: ReactNode
}

interface TipState {
  id: string
  term: string
  mode: GlossOpenMode
  initialLevel?: 1 | 2 | 3
  at?: { x: number; y: number }
  markerRect?: GuestBrowseRect
  hover?: boolean
  pinned?: boolean
  token: number
}



export function useGuestBrowseSurface(opts: GuestBrowseSurfaceOptions): GuestBrowseSurfaceResult {
  const { scope, webLocator, annotations, tabContext, chatLabel, extraItems } = opts

  const [sel, setSel] = useState<GuestBrowseSelection | null>(null)
  const [tip, setTip] = useState<TipState | null>(null)
  const [chat, setChat] = useState<{ id: string; glossId: string; term: string; anchor?: { x: number; y: number } } | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [menuArrow, setMenuArrow] = useState<SelectionArrow | null>(null)
  const tipHideTimerRef = useRef<number>(0)
  /** True while the host-rendered GlossPanel itself is hovered (guest mouseleave can arrive after mouseenter) */
  const tipPanelHoverRef = useRef(false)
  const selRef = useRef<GuestBrowseSelection | null>(null)
  const tipRef = useRef<TipState | null>(null)
  const latestRef = useRef(opts)
  const tokenRef = useRef(0)

  useEffect(() => {
    latestRef.current = opts
  })
  useEffect(() => {
    selRef.current = sel
  }, [sel])
  useEffect(() => {
    tipRef.current = tip
  }, [tip])

  const clearTipHide = useCallback(() => {
    if (tipHideTimerRef.current) {
      window.clearTimeout(tipHideTimerRef.current)
      tipHideTimerRef.current = 0
    }
  }, [])
  useEffect(() => () => clearTipHide(), [clearTipHide])

  const scheduleTipHide = useCallback(
    (id: string) => {
      clearTipHide()
      // Generous enough to cross the small gap between a guest mark and the host tip; entering the
      // panel cancels it, and a late guest mouseleave while the panel is hovered must not hide it.
      tipHideTimerRef.current = window.setTimeout(() => {
        tipHideTimerRef.current = 0
        if (tipPanelHoverRef.current) return
        setTip((cur) => (cur && cur.id === id && cur.hover && !cur.pinned ? null : cur))
      }, 420)
    },
    [clearTipHide],
  )

  const dismissTip = useCallback(() => {
    tipPanelHoverRef.current = false
    clearTipHide()
    setTip(null)
  }, [clearTipHide])

  const dismissMenu = useCallback(() => {
    selRef.current = null
    setSel(null)
  }, [])

  useEffect(() => {
    if (!tip) {
      tipPanelHoverRef.current = false
      clearTipHide()
    }
  }, [tip, clearTipHide])

  useEffect(() => {
    latestRef.current.onMenuActiveChange?.(Boolean(sel))
  }, [sel])
  useEffect(() => () => latestRef.current.onMenuActiveChange?.(false), [])

  const handleSelection = useCallback((next: GuestBrowseSelection | null) => {
    if (!next) {
      selRef.current = null
      setSel(null)
      return
    }
    const term = (next.term?.trim() || next.text.trim())
    if (!term) {
      selRef.current = null
      setSel(null)
      return
    }
    const clean: GuestBrowseSelection = {
      ...next,
      text: next.text.trim(),
      term,
      occurrence: Math.max(0, Math.floor(next.occurrence ?? 0)),
    }
    selRef.current = clean
    setSel(clean)
  }, [])

  const openTip = useCallback(
    (
      id: string,
      o?: {
        mode?: GlossOpenMode
        initialLevel?: 1 | 2 | 3
        anchor?: { x: number; y: number }
        markerRect?: GuestBrowseRect
      },
    ) => {
      const anno = findAnnotationById(latestRef.current.annotations, id)
      tipPanelHoverRef.current = false
      clearTipHide()
      tokenRef.current++
      setTip({
        id,
        term: anno?.term ?? '',
        mode: o?.mode ?? 'browse',
        ...(o?.initialLevel ? { initialLevel: o.initialLevel } : {}),
        ...(o?.anchor ? { at: o.anchor } : {}),
        ...(o?.markerRect ? { markerRect: o.markerRect } : {}),
        pinned: true,
        hover: false,
        token: tokenRef.current,
      })
    },
    [clearTipHide],
  )

  const runAction = useCallback(
    (key: SelectionMenuActionKey, opts?: { highlight?: HighlightColorKey }) => {
      const picked = selRef.current
      if (!picked) return
      const latest = latestRef.current
      const term = picked.term?.trim() || picked.text.trim()
      if (!term) return
      const occurrence = Math.max(0, Math.floor(picked.occurrence ?? 0))
      const anchor = buildSelectionAnchor({
        scope: latest.scope,
        ...(latest.webLocator ? { webLocator: true } : {}),
        term,
        occurrence,
        ...(typeof picked.start === 'number' ? { start: picked.start } : {}),
        ...(typeof picked.end === 'number' ? { end: picked.end } : {}),
      })
      const existing = findExistingGuestAnnotation(latest.annotations, term, occurrence, anchor, latest.webLocator)
      if (key === 'mark' && opts?.highlight !== undefined) {
        dismissMenu()
        const color = opts.highlight
        if (existing) {
          latest.store.update(withAnnotationHighlight(existing, color))
          latest.onToast?.(t('Highlight color updated'))
          return
        }
        const id = newAnnotationId()
        const style = styleForHighlight(color)
        const saved = latest.saveMark({
          id,
          term,
          occurrence,
          anchor,
          action: key,
          rect: picked.rect,
          highlight: color,
          ...(style ? { style } : {}),
        })
        if (saved) latest.onToast?.(t('Highlighted'))
        return
      }
      const plan = planSelectionAction({
        key,
        term,
        ...(existing ? { existingId: annotationDomKey(existing) } : {}),
      })
      dismissMenu()
      if (!plan) return
      if (plan.type === 'open') {
        let mode: GlossOpenMode = 'browse'
        if (plan.ai) {
          if (latest.tabContext(existing?.term ?? term, existing?.occurrence ?? occurrence)) mode = 'ai'
          else latest.onToast?.(t('AI explanation is unavailable here'))
        }
        openTip(plan.id, {
          mode,
          ...(plan.level === 2 && !plan.ai ? { initialLevel: 2 } : {}),
          markerRect: picked.rect,
        })
        return
      }
      const id = newAnnotationId()
      const saved = latest.saveMark({
        id,
        term,
        occurrence,
        anchor,
        action: key,
        rect: picked.rect,
      })
      if (!saved) return
      if (plan.toast) {
        latest.onToast?.(t(plan.toast))
        return
      }
      latest.onToast?.(t(plan.ai ? 'Marked; AI is writing an explanation' : 'Marked; add an explanation later in the glossary panel'))
      openTip(id, {
        mode: plan.ai ? 'ai' : 'browse',
        ...(plan.level === 2 && !plan.ai ? { initialLevel: 2 } : {}),
        markerRect: picked.rect,
      })
    },
    [dismissMenu, openTip],
  )

  const handleGuestAction = useCallback(
    (action: string) => {
      const key = (action === 'understand' || action === 'note' || action === 'mark' ? action : null) as SelectionMenuActionKey | null
      if (!key) return
      if (!selRef.current) return
      runAction(key)
    },
    [runAction],
  )

  const handleMarkHover = useCallback((id: string, rect: GuestBrowseRect) => {
    const latest = latestRef.current
    const anno =
      findAnnotationById(latest.annotations, id) ??
      latest.annotations.find((a) => `${a.term}#${a.occurrence ?? 0}` === id)
    if (!anno) return
    const canonical = annotationDomKey(anno)
    const cur = tipRef.current
    if (cur?.pinned) return
    if (cur?.id !== canonical) tipPanelHoverRef.current = false
    clearTipHide()
    setTip((prev) => {
      if (prev?.pinned) return prev
      const old = prev?.markerRect
      if (
        prev &&
        prev.id === canonical &&
        prev.hover &&
        old &&
        Math.abs(old.left - rect.left) < 0.5 &&
        Math.abs(old.top - rect.top) < 0.5 &&
        Math.abs(old.width - rect.width) < 0.5 &&
        Math.abs(old.height - rect.height) < 0.5
      ) {
        return prev
      }
      tokenRef.current++
      return {
        id: canonical,
        term: anno.term,
        mode: 'browse',
        markerRect: rect,
        hover: true,
        pinned: false,
        token: tokenRef.current,
      }
    })
  }, [clearTipHide])

  const handleMarkLeave = useCallback(
    (id: string) => {
      const cur = tipRef.current
      if (!cur || !cur.hover || cur.pinned) return
      // Pointer may already have entered the host tip before the guest mouseleave relay arrived.
      if (tipPanelHoverRef.current) return
      const latest = latestRef.current
      const anno =
        findAnnotationById(latest.annotations, id) ??
        latest.annotations.find((a) => `${a.term}#${a.occurrence ?? 0}` === id)
      if (!anno || annotationDomKey(anno) !== cur.id) return
      scheduleTipHide(cur.id)
    },
    [scheduleTipHide],
  )

  const openChatForMark = useCallback(
    (id: string) => {
      const latest = latestRef.current
      const anno = findAnnotationById(latest.annotations, id)
      if (!anno) return
      const primary = primaryGlossOf(anno)
      if (!primary) {
        openTip(annotationDomKey(anno), { mode: 'browse', initialLevel: 2 })
        return
      }
      clearTipHide()
      setTip(null)
      setChat({ id: annotationDomKey(anno), glossId: primary.id, term: anno.term })
    },
    [clearTipHide, openTip],
  )

  // The menu appears next to the selection, flipping below when there is not enough room above
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el || !sel) return
    const menuW = el.offsetWidth
    const menuH = el.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const gap = SELECTION_METRICS.gapToSelection
    const margin = SELECTION_METRICS.viewportMargin
    const r = sel.rect
    const left = clamp(r.left + r.width / 2 - menuW / 2, margin, Math.max(margin, vw - menuW - margin))
    const aboveTop = r.top - menuH - gap
    const belowTop = r.top + r.height + gap
    const placeAbove = aboveTop >= margin
    let top = placeAbove ? aboveTop : Math.min(belowTop, vh - menuH - margin)
    el.style.left = `${left}px`
    el.style.top = `${Math.max(margin, top)}px`
    setMenuArrow(selectionArrowFor(placeAbove ? 'bottom' : 'top', r.left + r.width / 2, left, menuW))
  }, [sel])

  useSelectionMenuHotkeys(menuRef, Boolean(sel))

  // Dismiss on outside click / Esc / host scroll; the guest reports its own scroll dismissal
  useEffect(() => {
    if (!sel) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null
      if (menuRef.current?.contains(target as Node)) return
      if (target?.closest?.('.moji-tip-panel')) return
      dismissMenu()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissMenu()
    }
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return
      dismissMenu()
    }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', dismissMenu)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', dismissMenu)
    }
  }, [sel, dismissMenu])

  // Host-side persist helpers (look up the latest annotation each time)
  const annoOf = (id: string): Annotation | undefined => findAnnotationById(latestRef.current.annotations, id)
  const updateAnno = (next: Annotation) => latestRef.current.store.update(next)

  const tipAnno = tip ? findAnnotationById(annotations, tip.id) : undefined
  const tipTerm = tipAnno?.term ?? tip?.term ?? ''

  // Close the tip only when a mark that was already visible disappears (newly created marks arrive one render later)
  const tipSeenRef = useRef<{ id: string; seen: boolean }>({ id: '', seen: false })
  useEffect(() => {
    if (!tip) {
      tipSeenRef.current = { id: '', seen: false }
      return
    }
    const has = Boolean(findAnnotationById(annotations, tip.id))
    const prev = tipSeenRef.current
    if (prev.id !== tip.id) {
      tipSeenRef.current = { id: tip.id, seen: has }
      return
    }
    if (has) {
      if (!prev.seen) tipSeenRef.current = { id: tip.id, seen: true }
      return
    }
    if (prev.seen) {
      tipSeenRef.current = { id: '', seen: false }
      setTip(null)
    }
  }, [annotations, tip])

  const tipTab = tipAnno ? tabContext(tipAnno.term, tipAnno.occurrence ?? 0) : undefined

  const tipPanel: ReactNode =
    tip && tipAnno ? (
      <GlossPanel
        key={`${tip.id}:${tip.token}`}
        term={tipTerm}
        glosses={glossesOf(tipAnno)}
        {...(tipAnno.primaryGlossId ? { primaryGlossId: tipAnno.primaryGlossId } : {})}
        global={tipAnno.global === true}
        globalSupported={false}
        highlight={annotationHighlightOf(tipAnno)}
        onSetHighlight={(color) => {
          const latest = annoOf(tip.id)
          if (latest) updateAnno(withAnnotationHighlight(latest, color))
        }}
        mode={tip.mode}
        {...(tip.initialLevel ? { initialLevel: tip.initialLevel } : {})}
        {...(tipTab ? { tab: tipTab } : {})}
        {...(tip.at ? { anchor: tip.at } : {})}
        {...(tip.markerRect ? { markerRect: tip.markerRect } : {})}
        onMouseEnter={() => {
          tipPanelHoverRef.current = true
          clearTipHide()
        }}
        onMouseLeave={() => {
          tipPanelHoverRef.current = false
          const cur = tipRef.current
          if (cur?.hover && !cur.pinned) scheduleTipHide(cur.id)
        }}
        onInteract={() => {
          clearTipHide()
          setTip((cur) => (cur ? { ...cur, pinned: true, hover: false } : cur))
        }}
        onSaveGloss={(gloss) => {
          const latest = annoOf(tip.id)
          if (!latest) return
          const body = gloss.body.trim()
          if (!body) return
          const existing = glossesOf(latest).find((g) => g.id === gloss.id)
          if (existing) {
            updateAnno(withGloss(latest, { ...existing, ...gloss, body }))
            return
          }
          const next = withGloss(latest, { ...gloss, body })
          updateAnno(latest.global === true ? next : withPrimaryGloss(next, gloss.id))
        }}
        onDeleteGloss={(glossId) => {
          const latest = annoOf(tip.id)
          if (latest) updateAnno(withoutGloss(latest, glossId))
        }}
        onSetPrimary={(glossId) => {
          const latest = annoOf(tip.id)
          if (latest) updateAnno(withPrimaryGloss(latest, glossId))
        }}
        onToggleGlobal={(next) => {
          const latest = annoOf(tip.id)
          if (!latest) return
          const updated: Annotation = { ...latest }
          if (next) updated.global = true
          else delete updated.global
          updateAnno(updated)
        }}
        onUnmark={() => {
          const latest = annoOf(tip.id)
          dismissTip()
          if (latest) latestRef.current.store.remove(annotationDomKey(latest))
          latestRef.current.onToast?.(t('Removed highlight'))
        }}
        onFollowUp={(gloss: Gloss, at?: { x: number; y: number }) => {
          const latest = annoOf(tip.id)
          if (!latest) return
          const tab = latestRef.current.tabContext(latest.term, latest.occurrence ?? 0)
          if (!tab) {
            latestRef.current.onToast?.(t('Follow-up is unavailable here'))
            return
          }
          clearTipHide()
          tipPanelHoverRef.current = false
          setTip(null)
          const anchor =
            at ??
            tip.at ??
            (tip.markerRect
              ? { x: tip.markerRect.left + tip.markerRect.width / 2, y: tip.markerRect.top }
              : undefined)
          setChat({
            id: tip.id,
            glossId: gloss.id,
            term: latest.term,
            ...(anchor ? { anchor } : {}),
          })
        }}
        onClose={() => {
          dismissTip()
        }}
      />
    ) : null

  const chatAnno = chat ? annoOf(chat.id) : undefined
  const chatGloss = chatAnno ? glossesOf(chatAnno).find((g) => g.id === chat?.glossId) : undefined
  const chatTab = chat && chatAnno ? tabContext(chat.term, chatAnno.occurrence ?? 0) : undefined
  const chatPanel: ReactNode =
    chat && chatAnno && chatGloss && chatTab ? (
      <UnderstandChatPanel
        key={`${chat.id}:${chat.glossId}`}
        term={chat.term}
        tabLabel={chatLabel ? chatLabel(chatTab) : chatTab.title}
        request={{ term: chat.term, tab: chatTab }}
        explanation={chatGloss.body}
        {...(chatGloss.thread ? { initialThread: chatGloss.thread } : {})}
        {...(chat.anchor ? { anchor: chat.anchor } : {})}
        onPersist={(patch) => {
          const latest = annoOf(chat.id)
          if (!latest) return
          const list = glossesOf(latest)
          const at = list.findIndex((g) => g.id === chat.glossId)
          if (at < 0) return
          updateAnno(withGloss(latest, { ...list[at]!, ...patch }))
        }}
        onClose={() => setChat(null)}
      />
    ) : null

  const surfaceMenu: SurfaceSelection | null = sel
    ? (() => {
        const term = sel.term?.trim() || sel.text.trim()
        const occurrence = Math.max(0, Math.floor(sel.occurrence ?? 0))
        const anchor = buildSelectionAnchor({
          scope,
          ...(webLocator ? { webLocator: true } : {}),
          term,
          occurrence,
          ...(typeof sel.start === 'number' ? { start: sel.start } : {}),
          ...(typeof sel.end === 'number' ? { end: sel.end } : {}),
        })
        const existing = findExistingGuestAnnotation(annotations, term, occurrence, anchor, webLocator)
        return {
          kind: 'web' as const,
          text: sel.text,
          term,
          occurrence,
          concept: sel.text.length <= 1000,
          loc:
            typeof sel.start === 'number' && typeof sel.end === 'number'
              ? { start: sel.start, end: sel.end }
              : null,
          anchor,
          targets: existing
            ? [
                {
                  id: annotationDomKey(existing),
                  term: existing.term,
                  occurrence: existing.occurrence ?? 0,
                  mark: true,
                  hasBody: Boolean(primaryGlossOf(existing)?.body.trim()),
                },
              ]
            : [],
          hasMark: Boolean(existing),
          anchorTop: sel.rect.top,
          anchorBottom: sel.rect.top + sel.rect.height,
          anchorLeft: sel.rect.left,
          caretX: sel.rect.left + sel.rect.width / 2,
          caretY: sel.rect.top + sel.rect.height,
        }
      })()
    : null

  const resolvedExtra: SelectionMenuItem[] | undefined =
    surfaceMenu && extraItems
      ? extraItems({
          text: surfaceMenu.text,
          term: surfaceMenu.term,
          occurrence: surfaceMenu.occurrence,
        }).map((it) => ({
          ...it,
          onClick: () => {
            dismissMenu()
            it.onClick()
          },
        }))
      : undefined

  const overlay: ReactNode = surfaceMenu ? (
    <SelectionMenuPopup
      menu={surfaceMenu}
      menuRef={menuRef}
      menuClosing={false}
      arrow={menuArrow}
      runAction={(key: MenuAction['key'], opts) => runAction(key, opts)}
      onClose={dismissMenu}
      {...(resolvedExtra && resolvedExtra.length ? { extraItems: resolvedExtra } : {})}
    />
  ) : null

  return {
    handleSelection,
    handleGuestAction,
    handleMarkHover,
    handleMarkLeave,
    dismissTip,
    openTip,
    openChatForMark,
    menuActive: Boolean(sel),
    menuRef,
    overlay,
    tipPanel,
    chatPanel,
  }
}