import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { LearnStore, LearnTab, TabRef, WebTabMeta } from '../../learn/types'
import { isBlankTab, isTabPinned, orderSystemPinnedTabs, tabNodeId, type TabCloseMode } from '../../learn/tabs'
import type { ChipPayload } from '../../lib/docChip'
import { TAB_EXIT_MS, useTabPresence } from '../../lib/tabPresence'
import { useHorizontalScrollEdges, horizontalFadeMask } from '../../lib/scrollFade'
import { buildDirectedDistanceMaps, computeTabRelationWithMaps, type TabRelation } from './tabbar/tabRelation'
import { sameLearnTab, tabIdOf } from './tabbar/barGeometry'
import { TabStrip } from './tabbar/TabStrip'
import { useActiveTabGlider } from './tabbar/useActiveTabGlider'
import { BarMenu, TabMenu } from './tabbar/TabBarMenu'
import { useTabBarDnd } from './tabbar/useTabBarDnd'
import { playTabBarMorph, takeTabBarMorph } from './workspace/tabBarMorph'
import { t } from '../../i18n'

/*
 * Facade: this file keeps only the Props and the TabBar body assembly; block
 * mechanisms are split under ./tabbar/ — tabRelation (knowledge-graph relation) /
 * StackedChevron (folded-corner icon) / TabIcons (tab small icons) / barGeometry
 * (constants and drag geometry) / useTabBarDnd (in-bar drag reorder) / TabStrip
 * (tab strip rendering) / TabBarMenu (the two context menus).
 * Everything exported is forwarded from here on the original path — tests and upper
 * layers (GroupBody etc.) need no change to their references.
 */
export { directedDistance, isTeachDocTab, buildDirectedDistanceMaps, computeTabRelationWithMaps, computeTabRelation } from './tabbar/tabRelation'
export type { TabRelationKind, TabRelation } from './tabbar/tabRelation'
export { StackedChevron } from './tabbar/StackedChevron'

/**
 * Document-area tab bar: open files freely like vscode. **One per slot** (every
 * split slot has its own).
 *
 * Various tabs sit level on the same bar (node teaching document / a note / local
 * file / exam copy), so this only recognizes TabRef, not 'where it came from' —
 * adding another source only needs values filled into the two small tables below.
 *
 * The bar holds **tabs only**: the former right-side 'source / preview / export'
 * group moved into the document area's top-right floating group (see
 * components/learn/DocFloat) — those are 'things done to this document', a different
 * kind from 'which documents are open'. Crowding them into the tab bar both takes
 * space and makes a bar that should only answer 'which documents' require reading
 * twice.
 *
 * Dragging is **in-bar reorder** only: split (drag to another slot's edge to
 * split) is fully retired. Tabs can still be **really dragged out**: past this bar,
 * an identical shadow follows the pointer across the window; dropped on the chat
 * input it becomes a document reference (see lib/docChip), dropped outside the
 * document area it cancels back to place.
 */

interface Props {
  tabs: LearnTab[]
  /**
   * This slot's **physical** tab total (including those hidden by goal filter, see
   * groups/goals's visibleTabs). 'Close all' is scoped to the whole slot; count and
   * hint must follow it — counting only what is drawn on the bar makes the menu report
   * 3 while closing tabs hidden under another goal too. Omit to compute by tabs.length
   * (equal in scenarios without goal split).
   */
  paneTotal?: number
  activeId: string | null
  /** Tab title: teaching documents show the node name (no longer the four words 'teaching document', see learn/tabs's tabTitle) */
  titleOf: (ref: TabRef) => string
  /**
   * Path suffix for same-name tabs (only given when there really are duplicates, see
   * LearnWorkspace's tabTrails). Without it this is an ordinary tab: title centered,
   * no prefix.
   */
  trailOf?: (ref: TabRef) => string
  onActivate: (id: string) => void
  /** Double-click the active tab (or its title): turn into a normal tab. Omit and promotion relies on in-document interaction only */
  onPromoteActivity?: (id: string) => void
  onClose: (id: string, mode: TabCloseMode, opts?: { closingIds?: string[] }) => void
  /** New order given after drag ends (tab id list, used only for in-bar reorder) */
  onReorder: (ids: string[]) => void
  /** Ids of tabs with unsaved changes (its body is in the draft, see learn/drafts): close button draws as a dot */
  unsaved: ReadonlySet<string>
  /**
   * The information handed over when a tab is dragged into the chat input (display
   * name + path info, see lib/docChip). Computed in the upper layer — it knows the
   * store and exam names; omit this and the tab cannot be dragged into the input box.
   */
  docPayloadOf?: (ref: TabRef) => ChipPayload | null
  /**
   * References dragged in from the explorer / outside land on this slot's tab bar:
   * restore to a tab opened in this slot. If the upper layer cannot resolve a
   * TabRef (e.g. an exam original), ignore — that is not a document that can open a
   * tab.
   */
  onDropChip?: (p: ChipPayload) => void
  /**
   * Live meta for web tabs (real title / site icon / loading state, see WebTabMeta):
   * when present it overrides titleOf — the page's real title only exists after
   * loading, and tabTitle can only fall back to the domain (see learn/tabs).
   */
  webMetaOf?: (tab: LearnTab) => WebTabMeta | undefined
  /**
   * Whether this slot is the focus slot.
   *
   * The diamond marker follows the right-click only on the focus slot's bar (see
   * lib/tabMark): after splitting into several slots each has its own bar, so
   * letting 'the last attached one' decide is wrong.
   */
  focused?: boolean
  /**
   * The two favorite things this slot's tab context menu needs: whether it is
   * favorited (decides showing 'Favorite' vs 'Unfavorite'), and toggling it — pass
   * the **whole tab**: web favorites record this page's live title and site icon
   * along the way (see learn/favorites); a ref alone cannot look them up. Omit
   * these two and there is no favorite item in the menu.
   */
  favoriteOf?: (ref: TabRef) => boolean
  onToggleFavorite?: (tab: LearnTab) => void
  /** Pin / unpin tab */
  onTogglePin?: (tab: LearnTab) => void
  /**
   * The context menu's 'generate node': put this right-clicked web tab into the node
   * universe (create card + cache + focus). Omit and the item is absent; non-web
   * items are not shown anyway (see tabbar/TabBarMenu).
   */
  onMakeNode?: (tab: LearnTab) => void
  /**
   * The context menu's 'open in explorer': appears only for tabs backed by a real
   * standalone file such as local / ws (see tabbar/tabReveal); omit and the item is
   * absent.
   */
  onReveal?: (tab: LearnTab) => void
  /**
   * The two things the menu needs when right-clicking **empty bar space** (not any
   * tab): open a new browser tab, and close all tabs in this slot. Omit and there is
   * no this menu.
   */
  onOpenWebTab?: () => void
  /**
   * The 'new tab' button (after the last tab).
   *
   * It used to live on the top bar right, squeezed together with 'save state /
   * account / window controls' — but what it does is **this slot's document-area
   * business**, not the same kind as those top-bar global entries. After moving
   * here, the place to add a tab is exactly 'where tabs grow'; no need to run to the
   * top-right for it. Omit this and the button is not drawn (e.g. some read-only
   * scenarios).
   */
  onNewTab?: () => void
  /** Global store: used to compute parent / child / same-concept relations between tabs */
  store?: LearnStore
  /**
   * Left-edge alignment (used by the strip at the side pane top, see TabStrip's
   * same-name note): top-bar mode keeps an 8px paper-color padding, side-pane mode
   * hugs the edge — otherwise the tab corners + that padding look like a missing
   * corner.
   */
  flush?: boolean
  /**
   * Where this bar lands now: top bar or side pane.
   * It does not participate in layout; it only gives the FLIP animation a reliable
   * trigger point for 'translate from old container to new container on mode switch'
   * (see workspace/tabBarMorph): when the portal switches containers the component
   * may be reused, and the mount effect alone may not run; on mode value change, the
   * layout effect can measure the new landing point in the first frame after
   * commit.
   */
  layout?: 'top' | 'pane'
  /**
   * The bar-head 'switch mode' button (see workspace/PaneToggle): resident in both
   * top-bar / side-pane states; kept on non-agents pages too — clicking it first
   * switches to the current goal's agents page, then opens the side pane. It does
   * not scroll horizontally with the tabs, fixed at the bar's far left.
   */
  leading?: ReactNode
  /**
   * The second bar-head button: **collapse side pane** (given only in side-pane
   * mode, see workspace/PaneToggle's renderPaneClose). Right after the mode-switch
   * button, same group — the two have different duties (one collapses the bar and
   * jumps to the tab, the other stays on the agents page after collapse) but both
   * belong to 'where this bar sits', so they read better side by side (user
   * 2026-12-04).
   */
  afterLeading?: ReactNode
}

export default function TabBar({
  tabs,
  paneTotal,
  activeId,
  titleOf,
  trailOf,
  onActivate,
  onPromoteActivity,
  onClose,
  onReorder,
  unsaved,
  docPayloadOf,
  webMetaOf,
  onDropChip,
  favoriteOf,
  onToggleFavorite,
  onTogglePin,
  onMakeNode,
  onReveal,
  onOpenWebTab,
  onNewTab,
  focused: _focused = false,
  store,
  flush,
  layout = 'top',
  leading,
  afterLeading,
}: Props) {
  const activeTab = useMemo(
    () => (activeId ? tabs.find((t) => t.id === activeId) ?? null : null),
    [activeId, tabs],
  )
  /**
   * Tab enter/exit (see lib/tabPresence): the closed tab must be **held a moment**
   * before release, otherwise once React unmounts the node the exit animation never
   * gets a chance to run. What the bar draws is this copy (including exiting ones);
   * other logic (menu, drag landing) still recognizes only the live `tabs`.
   */
  const presence = useTabPresence(tabs, tabIdOf, TAB_EXIT_MS, sameLearnTab)
  /** Pinned region (including settings): settings page sorts left of agents in system order; both resident on the left */
  const pinnedPresence = useMemo(
    () => orderSystemPinnedTabs(presence.filter((p) => isTabPinned(p.item)), (p) => p.item.ref.kind),
    [presence],
  )
  const normalPresence = useMemo(() => presence.filter((p) => !isTabPinned(p.item)), [presence])
  const pinnedStripRef = useRef<HTMLDivElement | null>(null)
  const activeBaseNodeId = activeTab ? tabNodeId(activeTab.ref) : null
  const edges = store?.edges

  const { ancestorDistMap, descendantDistMap } = useMemo(() => {
    return buildDirectedDistanceMaps(edges, activeBaseNodeId)
  }, [edges, activeBaseNodeId])

  const tabRelationMap = useMemo(() => {
    const map = new Map<string, TabRelation>()
    if (!activeTab) return map
    for (const tab of tabs) {
      map.set(
        tab.id,
        computeTabRelationWithMaps(tab, activeTab, ancestorDistMap, descendantDistMap),
      )
    }
    return map
  }, [tabs, activeTab, ancestorDistMap, descendantDistMap])
  const activeTabTitle = activeTab ? titleOf(activeTab.ref) : ''
  const hasBlankTab = useMemo(() => tabs.some(isBlankTab), [tabs])
  const rootRef = useRef<HTMLDivElement | null>(null)
  const stripRef = useRef<HTMLDivElement | null>(null)
  /**
   * Top bar ⇄ side pane: in the first frame the new landing mounts, translate the
   * bar from the old rect to its current position.
   *
   * Must run in the layout effect: by then the new `.topbar-tabs` / side-pane
   * container is laid out, and `getBoundingClientRect()` measures the real target
   * position; doing it in a plain effect flashes the target state for a frame
   * first. `layout` is the dependency: across a portal container switch the
   * component may be reused, and the mount effect may not fire.
   */
  useLayoutEffect(() => {
    const el = rootRef.current
    const from = takeTabBarMorph()
    if (!el || !from) return
    el.style.zIndex = '40'
    const animation = playTabBarMorph(el, from)
    if (!animation) {
      el.style.zIndex = ''
      return
    }
    const clear = () => {
      el.style.zIndex = ''
    }
    animation.finished.then(clear, clear)
  }, [layout])
  /** The whole bar shares one bottom highlight, sliding with the current tab and tweening width; the animation runs transform only (see tabbar/useActiveTabGlider) */
  const gliderRef = useActiveTabGlider(rootRef, activeId, presence)
  /**
   * Register the element of the scrolling tab strip here: this bar's scroll effect
   * needs it.
   */
  const registerStrip = (el: HTMLDivElement | null) => {
    stripRef.current = el
  }
  const tabEdges = useHorizontalScrollEdges(stripRef)
  const tabMask = horizontalFadeMask(tabEdges, 28)
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  /** Menu on right-clicking empty bar space (not a tab): open new web tab / close all */
  const [barMenu, setBarMenu] = useState<{ x: number; y: number } | null>(null)
  /** What the context menu header line says: what this item is called (if not found, say nothing — it is already closed) */
  const menuTab = menu ? tabs.find((tab) => tab.id === menu.id) : undefined
  const menuLabel = menuTab ? titleOf(menuTab.ref) : ''

  /* ---------- Drag reorder ---------- */

  const { drag, settle, snap, justDragged, onTabDown, onTabMove, endDrag } = useTabBarDnd({
    tabs,
    presence,
    pinnedPresence,
    normalPresence,
    rootRef,
    stripRef,
    pinnedStripRef,
    onReorder,
    docPayloadOf,
  })

  /**
   * The active tab should land **as close to center as possible**: with many tabs
   * overflow is inevitable; jumping from an outline link, or switching tabs by
   * right-dragging horizontally, the newly activated one may show only half, or
   * even still be outside the visible area.
   *
   * scrollIntoView is not used: it only guarantees 'visible', while here we want
   * 'in the middle'. And it scrolls ancestor containers along — those layers are
   * already where they should be and should not be dragged by this. When either end
   * is out of reach, the calculation below naturally stops at the limit (clamped to
   * 0 and max scroll).
   */
  useEffect(() => {
    if (!activeId) return

    /*
     * Do not measure scrollWidth / offsetLeft in this effect round.
     *
     * On tab switch the body just came out of display:none and the whole document
     * layout is dirty; any geometry read here pulls 'whole-page layout' onto the
     * synchronous path (same pit as tabbar/useActiveTabGlider). Measure after this
     * frame paints: tabs light up first, slide to center next frame.
     */
    let raf = 0
    let raf2 = 0
    const run = () => {
      const strip = stripRef.current
      if (!strip) return
      /*
       * Compare data-tab one by one rather than composing an attribute selector: a
       * local file tab's id is a Windows path, and backslash is an **escape char** in
       * a CSS string — [data-tab="l:C:\a\b.md"] would be looked up as
       * 'l:C:ab.md', never matching, so tabs opened from the local file list never
       * scroll to center. Comparing the dataset string has no such issue (the drag
       * segment already does it this way).
       */
      const el = [...strip.querySelectorAll<HTMLElement>('[data-tab]')].find(
        (n) => n.dataset.tab === activeId,
      )
      if (!el) return
      const max = strip.scrollWidth - strip.clientWidth
      const target = el.offsetLeft - (strip.clientWidth - el.offsetWidth) / 2
      const clampedTarget = Math.max(0, Math.min(max, target))
      if (Math.abs(strip.scrollLeft - clampedTarget) < 4) return
      /*
       * Ease-scroll over, no instant jump (same convention as the agent bar tabs, see
       * AgentTabStrip's same-name effect): jumping from an outline link, or switching
       * tabs by drag, the user sees which side the tab slid in from. Falls back to
       * instant jump when the system has 'reduce motion' on.
       */
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      strip.scrollTo({
        left: clampedTarget,
        behavior: still ? 'auto' : 'smooth',
      })
    }
    raf = requestAnimationFrame(() => {
      raf = 0
      raf2 = requestAnimationFrame(() => {
        raf2 = 0
        run()
      })
    })
    /*
     * presence is in the dependencies too: the **newly opened tab** enters the bar
     * one frame later than props (see tabPresence's technique). Without this entry,
     * 'open a new document → its tab scrolls to center' silently stops working: in
     * the frame activeId changed, that tab is not in the DOM yet, so not finding it
     * returns right away.
     */
    return () => {
      if (raf) cancelAnimationFrame(raf)
      if (raf2) cancelAnimationFrame(raf2)
    }
  }, [activeId, presence])

  /*
   * Wheel horizontal scroll: the mouse's vertical wheel also scrolls this bar
   * (trackpad horizontal gestures already scroll; note above at
   * workspace.css's moji-tab-strip). React's onWheel is a passive listener;
   * preventDefault gets refused by the browser — same path as the agent bar tabs:
   * native listener, passive: false.
   */
  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const dx = Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      if (!dx || el.scrollWidth <= el.clientWidth) return
      el.scrollLeft += dx
      e.preventDefault()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  return (
    <div
      ref={rootRef}
      data-tab-bar-root=""
      data-tab-bar-layout={layout}
      className={
        // Cannot shrink-0 in the top bar: with many tabs it pushes the whole bar out of the middle, under the right plugins / tool buttons.
        // Let it shrink within available width; the inner TabStrip scrolls horizontally itself.
        'no-print relative flex h-full min-w-0 max-w-full shrink items-stretch gap-2 py-0 ' +
        (snap ? ' moji-tab-snap' : '')
      }
    >
      {/* The active tab's top highlight: the outer window handles clipping, the inner strip runs transform animation only */}
      <span className="moji-tab-glider-window" aria-hidden="true">
        <span ref={gliderRef} className="moji-tab-glider" />
      </span>
      {/* Leading button group: the layout toggle + (sidebar mode only) 'collapse sidebar', pinned to the
          bar's left edge so it does not scroll with the tabs. The two sit in one gap-1 group, keeping gap-2 from the tab strip */}
      {(leading || afterLeading) && (
        <div className="flex shrink-0 items-center gap-1">
          {leading}
          {afterLeading}
        </div>
      )}
      {/* Pinned tab region + thin divider + horizontally scrolling tab strip (see tabbar/TabStrip) */}
      <TabStrip
        pinnedPresence={pinnedPresence}
        normalPresence={normalPresence}
        tabs={tabs}
        hasBlankTab={hasBlankTab}
        onNewTab={onNewTab}
        onDropChip={onDropChip}
        pinnedStripRef={pinnedStripRef}
        registerStrip={registerStrip}
        tabMask={tabMask}
        flush={flush}
        onBarMenu={(x, y) => setBarMenu({ x, y })}
        activeId={activeId}
        activeTab={activeTab}
        activeTabTitle={activeTabTitle}
        drag={drag}
        settle={settle}
        unsaved={unsaved}
        relationMap={tabRelationMap}
        titleOf={titleOf}
        trailOf={trailOf}
        webMetaOf={webMetaOf}
        justDragged={justDragged}
        onActivate={onActivate}
        onPromoteActivity={onPromoteActivity}
        onClose={onClose}
        onMenuOpen={(id, x, y) => setMenu({ x, y, id })}
        onTabDown={onTabDown}
        onTabMove={onTabMove}
        onEndDrag={endDrag}
      />

      {/* Health warning capsule when there are too many tabs */}
      {tabs.length >= 25 && (
        <div
          className="flex items-center gap-1.5 px-2 py-0.5 mr-2 rounded-full text-[10.5px] font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 select-none shrink-0"
          title={t('{0} tabs open. Background tabs are automatically suspended for performance; click to wake.', tabs.length)}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
          <span>{tabs.length} {t('Tabs (sleep keep-alive)')}</span>
        </div>
      )}

      {/* No bottom divider on the bar: in the top bar this strip floats, so any bottom edge would read as a bright line */}
      {barMenu && onOpenWebTab && typeof document !== 'undefined' &&
        createPortal(
          <BarMenu
            menu={barMenu}
            canCloseAll={tabs.some((t) => !isTabPinned(t))}
            count={tabs.filter((t) => !isTabPinned(t)).length}
            onOpenWebTab={() => {
              onOpenWebTab()
              setBarMenu(null)
            }}
            onCloseAll={() => {
              onClose(activeId ?? tabs[0]?.id ?? '', 'all')
              setBarMenu(null)
            }}
            onClose={() => setBarMenu(null)}
          />,
          document.body,
        )}

      {menu && typeof document !== 'undefined' &&
        createPortal(
          <TabMenu
            menu={menu}
            label={menuLabel}
            tabs={tabs}
            paneTotal={paneTotal}
            store={store}
            favorited={menuTab ? (favoriteOf?.(menuTab.ref) ?? false) : false}
            onToggleFavorite={() => {
              if (menuTab && onToggleFavorite) onToggleFavorite(menuTab)
              setMenu(null)
            }}
            onTogglePin={onTogglePin}
            onMakeNode={
              onMakeNode
                ? (tab) => {
                    onMakeNode(tab)
                    setMenu(null)
                  }
                : undefined
            }
            onReveal={onReveal}
            onClose={() => setMenu(null)}
            onPick={(mode, closingIds) => {
              onClose(menu.id, mode, { closingIds })
              setMenu(null)
            }}
          />,
          document.body,
        )}
    </div>
  )
}
