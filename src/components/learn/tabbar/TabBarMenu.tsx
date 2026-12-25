/*
 * This file owns the **two context menus** of the document-area tab bar:
 * TabMenu: right-click on a single **tab** (favorite / pin / various close actions,
 *   including closing by knowledge-graph relation);
 * BarMenu: right-click on **empty space in the bar** (open a new web tab / close all).
 *
 * Both menus share the same skeleton as the sidebar and agent-bar context menus (see the
 * ROW / ICON constants below) and the same dismissal approach (lib/useDismiss). The menus
 * themselves know nothing beyond the store: which tabs can be closed and how many get
 * closed are computed by the facade from the current tabs and passed in.
 */

import { useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { CornerDownRight, CornerLeftUp, FileX, FolderOpen, FoldHorizontal, Globe, Network, OctagonX, Pin, PinOff, Star, Unlink, X } from 'lucide-react'
import type { LearnStore, LearnTab } from '../../../learn/types'
import { TAB_CLOSE_LABEL, isAlwaysPinnedRef, isDocumentTab, isTabPinned, tabNodeId, type TabCloseMode } from '../../../learn/tabs'
import { useClampToViewport, useDismissOn } from '../../../lib/useDismiss'
import { t } from '../../../i18n'
import { tabRevealTarget } from './tabReveal'
import { buildDirectedDistanceMaps, computeTabRelationWithMaps } from './tabRelation'

export function BarMenu({
  menu,
  canCloseAll,
  count,
  onOpenWebTab,
  onCloseAll,
  onClose,
}: {
  menu: { x: number; y: number }
  canCloseAll: boolean
  count: number
  onOpenWebTab: () => void
  onCloseAll: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  useDismissOn({ onClose })
  useClampToViewport(ref, menu)
  return createPortal(
    <div
      ref={ref}
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      className="moji-in-soft fixed z-[9999] min-w-[196px] max-w-[240px] border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
    >
      <button type="button" role="menuitem" onClick={onOpenWebTab} className={ROW}>
        <span className={ICON}>
          <Globe size={13} className="text-ink-soft" />
        </span>
        {t('Open new browser tab')}
      </button>
      <span aria-hidden="true" className="my-1 block h-px bg-line" />
      <button
        type="button"
        role="menuitem"
        disabled={!canCloseAll}
        onClick={onCloseAll}
        className={ROW + ' text-seal-deep hover:bg-seal/10'}
      >
        <span className={ICON}>
          <OctagonX size={13} />
        </span>
        {t(TAB_CLOSE_LABEL.all)}
        <span className={COUNT}>{count}</span>
      </button>
    </div>,
    document.body
  )
}

/** One full-width menu row */
const ROW =
  'flex w-full items-center gap-2.5 rounded-md py-1.5 pl-2 pr-2.5 text-left text-[12px] text-ink transition hover:bg-line/60 disabled:opacity-40 disabled:hover:bg-transparent'
/** The icon cell: fixed width so every label's left edge aligns — **this column is the menu's skeleton** */
const ICON = 'flex w-[14px] shrink-0 items-center justify-center'
/** The faint count on the right: how many items this action closes */
const COUNT = 'ml-auto pl-3 text-[11px] tabular-nums text-ink-faint'

/**
 * Tab context menu: favorite (or unfavorite) / make node (web and external file items) /
 * close / close others / close unrelated / close children / close parents / close
 * non-documents / close all.
 *
 * Layout: one icon + a left-aligned label, icons aligned in one column. The faint count
 * on the right shows how many items get closed. Items with nothing to close are dimmed.
 *
 * Geometry: the menu has a fixed 300px width and square corners (per the user's
 * 2026-12-05 call) — the fixed width keeps this label column from stretching with the
 * longest item name; square corners match the canvas and panels, not a rounded bubble.
 */
export function TabMenu({
  menu,
  label,
  tabs,
  paneTotal: _paneTotal,
  favorited,
  onToggleFavorite,
  onTogglePin,
  onMakeNode,
  onReveal,
  onClose,
  onPick,
  store,
}: {
  menu: { x: number; y: number; id: string }
  /** This item's name (the header row): the context menu first says which one it targets */
  label: string
  tabs: LearnTab[]
  /** Total physical tabs in this pane (close-all counts the whole pane, see TabBar's Props.paneTotal) */
  paneTotal?: number
  /** Whether this item is favorited (decides a solid vs hollow star and the 'favorite' vs 'unfavorite' label) */
  favorited: boolean
  onToggleFavorite: () => void
  onTogglePin?: (tab: LearnTab) => void
  /**
   * 'Make node': puts this page / external file into the node universe (web and local
   * tabs show it). Without this handler the item is absent — e.g. no real browser in WebUI.
   */
  onMakeNode?: (tab: LearnTab) => void
  /**
   * 'Reveal in explorer': shown only for tabs backed by a real standalone file (local / ws).
   * Without this handler the item is absent — WebUI has no system file manager to open.
   */
  onReveal?: (tab: LearnTab) => void
  onClose: () => void
  onPick: (mode: TabCloseMode, closingIds?: string[]) => void
  store?: LearnStore
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const targetTab = useMemo(() => tabs.find((t) => t.id === menu.id) ?? null, [tabs, menu.id])
  const revealTarget = useMemo(() => tabRevealTarget(targetTab), [targetTab])
  const targetIsPinned = targetTab ? isTabPinned(targetTab) : false
  const otherCount = tabs.filter((x) => x.id !== menu.id && !isTabPinned(x)).length
  const targetBaseNodeId = targetTab ? tabNodeId(targetTab.ref) : null

  const { ancestorDistMap, descendantDistMap } = useMemo(() => {
    return buildDirectedDistanceMaps(store?.edges, targetBaseNodeId)
  }, [store?.edges, targetBaseNodeId])

  // 1. Close unrelated: other tabs with no topology / same-node relation to targetTab (excluding outlines)
  const unrelatedIds = useMemo(() => {
    if (!targetTab) return []
    return tabs
      .filter((t) => {
        if (t.id === targetTab.id || isTabPinned(t)) return false
        const rel = computeTabRelationWithMaps(t, targetTab, ancestorDistMap, descendantDistMap)
        return rel.kind === 'none'
      })
      .map((t) => t.id)
  }, [tabs, targetTab, ancestorDistMap, descendantDistMap])

  // 2. Close children: downstream knowledge tabs in the topology (excluding outlines)
  const childrenIds = useMemo(() => {
    if (!targetTab) return []
    return tabs
      .filter((t) => {
        if (isTabPinned(t)) return false
        const rel = computeTabRelationWithMaps(t, targetTab, ancestorDistMap, descendantDistMap)
        return rel.kind === 'child'
      })
      .map((t) => t.id)
  }, [tabs, targetTab, ancestorDistMap, descendantDistMap])

  // 3. Close parents: upstream knowledge tabs in the topology (excluding outlines)
  const parentsIds = useMemo(() => {
    if (!targetTab) return []
    return tabs
      .filter((t) => {
        if (isTabPinned(t)) return false
        const rel = computeTabRelationWithMaps(t, targetTab, ancestorDistMap, descendantDistMap)
        return rel.kind === 'parent'
      })
      .map((t) => t.id)
  }, [tabs, targetTab, ancestorDistMap, descendantDistMap])

  // 4. Close non-documents: non-pure-document tabs that are not teach/note/super/local (web, system settings, etc.; excluding outlines)
  const nonDocIds = useMemo(() => {
    const nonDocs = tabs.filter((t) => !isDocumentTab(t.ref) && !isTabPinned(t))
    if (nonDocs.length <= 1 && nonDocs.some((t) => t.id === targetTab?.id)) return []
    return nonDocs.map((t) => t.id)
  }, [tabs, targetTab])

  const hasRelationClose =
    unrelatedIds.length > 0 ||
    childrenIds.length > 0 ||
    parentsIds.length > 0 ||
    nonDocIds.length > 0

  /*
   * Clicking elsewhere / scrolling / Esc / resizing the window dismisses the menu, and it
   * is clamped to the viewport: both share one implementation with the explorer context
   * menu (why dismiss is bound to mousedown and how the 8px margin is computed, see
   * lib/useDismiss).
   */
  useDismissOn({ onClose })
  useClampToViewport(ref, menu)

  return createPortal(
    <div
      ref={ref}
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      className="moji-in-soft fixed z-[9999] w-[300px] border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
    >
      {/*
        Header: which document this action targets. Same rule as the node and note menus —
        a context menu is "pointed at this item right now", so it says which one first, then
        what can be done.
      */}
      <div className="truncate px-2.5 py-1 text-[10.5px] text-ink-faint" title={label}>
        {label}
      </div>

      {/*
        Favorite: the first item (solid star = favorited; click again to unfavorite). It is a
        different kind of action from close, separated by a divider; favoriting is a gentle
        way to leave a trace, so it sits at the front.
      */}
      <button type="button" role="menuitem" onClick={onToggleFavorite} className={ROW}>
        <span className={ICON}>
          <Star
            size={13}
            className={favorited ? 'text-seal' : 'text-ink-soft'}
            fill={favorited ? 'currentColor' : 'none'}
          />
        </span>
        {favorited ? t('Unfavorite') : t('Favorites')}
      </button>

      {onTogglePin && targetTab && !isAlwaysPinnedRef(targetTab.ref) && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onTogglePin(targetTab)
            onClose()
          }}
          className={ROW}
        >
          <span className={ICON}>
            {targetIsPinned ? (
              <PinOff size={13} className="text-seal" />
            ) : (
              <Pin size={13} className="text-ink-soft" />
            )}
          </span>
          {targetIsPinned ? t('Unpin tab') : t('Pin tab')}
        </button>
      )}

      {/* Make node: web tabs create a web card; local file tabs create a local file card */}
      {onMakeNode &&
        (targetTab?.ref.kind === 'web' || targetTab?.ref.kind === 'local') && (
        <button
          type="button"
          role="menuitem"
          title={
            targetTab.ref.kind === 'web'
              ? t('Add this page to the node universe and store its content on this card (viewable offline)')
              : t('Add this file to the node universe; it can then be opened from the canvas')
          }
          onClick={() => {
            onMakeNode(targetTab)
            onClose()
          }}
          className={ROW}
        >
          <span className={ICON}>
            <Network size={13} className="text-seal" />
          </span>
          {t('Make node')}
        </button>
      )}

      {/* Reveal in explorer: only for tabs backed by a real standalone file (local) */}
      {onReveal && targetTab && revealTarget && (
        <button
          type="button"
          role="menuitem"
          title={t('Reveal this file in the system file manager')}
          onClick={() => {
            onReveal(targetTab)
            onClose()
          }}
          className={ROW}
        >
          <span className={ICON}>
            <FolderOpen size={13} className="text-ink-soft" />
          </span>
          {t('Reveal in explorer')}
        </button>
      )}

      <span aria-hidden="true" className="my-1 block h-px bg-line" />

      {/* Close this item: a plain X in a neutral color */}
      <button type="button" role="menuitem" onClick={() => onPick('self')} className={ROW}>
        <span className={ICON}>
          <X size={13} className="text-ink-soft" />
        </span>
        {t(TAB_CLOSE_LABEL.self)}
      </button>

      {/* Close others: shown only when other tabs exist (excluding outlines). */}
      {otherCount > 0 && (
        <button
          type="button"
          role="menuitem"
          onClick={() => onPick('others', tabs.filter((x) => x.id !== menu.id && !isTabPinned(x)).map((x) => x.id))}
          className={ROW}
        >
          <span className={ICON}>
            <FoldHorizontal size={13} className="text-seal" />
          </span>
          {t(TAB_CLOSE_LABEL.others)}
          <span className={COUNT}>{otherCount}</span>
        </button>
      )}

      {/* Relation and type close group: rendered only when there are actual closable targets */}
      {hasRelationClose && (
        <>
          <span aria-hidden="true" className="my-1 block h-px bg-line" />
          {unrelatedIds.length > 0 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => onPick('unrelated', unrelatedIds)}
              className={ROW}
            >
              <span className={ICON}>
                <Unlink size={13} className="text-seal" />
              </span>
              {t(TAB_CLOSE_LABEL.unrelated)}
              <span className={COUNT}>{unrelatedIds.length}</span>
            </button>
          )}
          {childrenIds.length > 0 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => onPick('children', childrenIds)}
              className={ROW}
            >
              <span className={ICON}>
                <CornerDownRight size={13} className="text-seal" />
              </span>
              {t(TAB_CLOSE_LABEL.children)}
              <span className={COUNT}>{childrenIds.length}</span>
            </button>
          )}
          {parentsIds.length > 0 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => onPick('parents', parentsIds)}
              className={ROW}
            >
              <span className={ICON}>
                <CornerLeftUp size={13} className="text-seal" />
              </span>
              {t(TAB_CLOSE_LABEL.parents)}
              <span className={COUNT}>{parentsIds.length}</span>
            </button>
          )}
          {nonDocIds.length > 0 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => onPick('nonDocs', nonDocIds)}
              className={ROW}
            >
              <span className={ICON}>
                <FileX size={13} className="text-seal" />
              </span>
              {t(TAB_CLOSE_LABEL.nonDocs)}
              <span className={COUNT}>{nonDocIds.length}</span>
            </button>
          )}
        </>
      )}

      {/* Close all: rendered only when closable items exist (excluding outlines). */}
      {tabs.filter((t) => !isTabPinned(t)).length > (targetIsPinned ? 0 : 1) && (
        <>
          <span aria-hidden="true" className="my-1 block h-px bg-line" />
          <button
            type="button"
            role="menuitem"
            title={t('Close all tabs in this pane (pinned tabs unaffected)')}
            onClick={() => onPick('all')}
            className={ROW + ' text-seal-deep hover:bg-seal/10'}
          >
            <span className={ICON}>
              <OctagonX size={13} />
            </span>
            {t(TAB_CLOSE_LABEL.all)}
            <span className={COUNT}>{tabs.filter((t) => !isTabPinned(t)).length}</span>
          </button>
        </>
      )}
    </div>,
    document.body
  )
}
