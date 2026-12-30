/*
 * What this file owns: the **rendering** of the tab strip — two tab regions
 * (pinned region + horizontal scroll region) and each tab inside (TabItem).
 *
 * Pure presentational component: it holds nothing itself. The drag session
 * (useTabBarDnd) and context menu (TabBarMenu) live on the facade (TabBar); whatever
 * callbacks are needed are passed in. Landing and yield positions are computed from
 * 'what is currently drawn on the bar' (including exiting tabs, see lib/tabPresence).
 */

import { BookOpen, Pin, Plus, X } from 'lucide-react'
import type { RefObject } from 'react'
import type { TabPresence } from '../../../lib/tabPresence'
import type { ChipPayload } from '../../../lib/docChip'
import { CHIP_MIME, parseChipJson } from '../../../lib/chipSyntax'
import type { LearnTab, TabRef, WebTabMeta } from '../../../learn/types'
import { isAlwaysPinnedRef, isBlankTab, type TabCloseMode } from '../../../learn/tabs'
import { t } from '../../../i18n'
import { tabShift, type DragState } from './barGeometry'
import { isTeachDocTab, type TabRelation } from './tabRelation'
import { StackedChevron } from './StackedChevron'
import { TabTypeIcon, VideoAudioButton } from './TabIcons'
import { TerminalRunningBadge } from '../../terminal/TerminalRunningBadge'
import { getTerminalMeta } from '../../terminal/terminalRegistry'
import { spawnInkRipple } from '../../../lib/motion'

export function TabItem({
  p,
  index,
  isPinned,
  activeId,
  activeTab,
  activeTabTitle,
  drag,
  settle,
  unsaved,
  relationMap,
  titleOf,
  trailOf,
  webMetaOf,
  justDragged,
  onActivate,
  onPromoteActivity,
  onClose,
  onMenuOpen,
  onTabDown,
  onTabMove,
  onEndDrag,
}: {
  /** This tab's enter/exit state on the bar (including the tab itself): what the bar draws is this copy, not the props list */
  p: TabPresence<LearnTab>
  /** Its index in this region (pinned / scroll region): drag landing and yield displacement are computed from it */
  index: number
  isPinned: boolean
  activeId: string | null
  /** The current active tab itself: the relation note between tabs is reported only when there really is a 'current tab' (see relationTooltip) */
  activeTab: LearnTab | null
  /** The current tab's title: the relation note between tabs must report 'which document it belongs to' */
  activeTabTitle: string
  drag: DragState | null
  settle: { id: string; offset: number } | null
  /** Ids of tabs with unsaved changes: the close button draws as a dot */
  unsaved: ReadonlySet<string>
  /** Tab id → knowledge-graph relation to the current tab (see tabRelation) */
  relationMap: Map<string, TabRelation>
  titleOf: (ref: TabRef) => string
  trailOf?: (ref: TabRef) => string
  webMetaOf?: (tab: LearnTab) => WebTabMeta | undefined
  /** The last drag release does not count as a click (see useTabBarDnd's justDragged) */
  justDragged: RefObject<boolean>
  onActivate: (id: string) => void
  /** Active tab promotion (double-click the tab or its title): the upper layer clears activity */
  onPromoteActivity?: (id: string) => void
  onClose: (id: string, mode: TabCloseMode, opts?: { closingIds?: string[] }) => void
  /** Right-click a tab: hand it to the facade to open its menu */
  onMenuOpen: (id: string, x: number, y: number) => void
  onTabDown: (e: React.PointerEvent<HTMLDivElement>, id: string, from: number, isPinned: boolean) => void
  onTabMove: (e: React.PointerEvent<HTMLDivElement>, id: string) => void
  onEndDrag: (commit: boolean, x?: number, y?: number) => void
}) {
  const { item: tab, leaving, exiting, entering } = p
  const on = tab.id === activeId
  const wmeta = webMetaOf?.(tab)
  const struct = tab.ref.kind === 'outline'
  /** System tabs (settings / agents / structure) are pinned by nature: do not draw a 'pinned' pin icon. */
  const alwaysPinned = isAlwaysPinnedRef(tab.ref)
  /** Agents / settings / knowledge base are resident system pages: the bar gives no close button, and they cannot be closed. */
  const closable =
    tab.ref.kind !== 'agentTeam' && tab.ref.kind !== 'settings' && tab.ref.kind !== 'knowledge'
  const realTitle = titleOf(tab.ref)
  const termMeta = tab.ref.kind === 'terminal' ? getTerminalMeta((tab.ref as any).termId || tab.id) : null
  const termTitle =
    termMeta?.runningPid && termMeta.currentCommand
      ? `${(tab.ref as any).termId || "1"}: ${termMeta.currentCommand}`
      : (termMeta?.title ?? realTitle)
  const title = struct
    ? t('Structure')
    : tab.ref.kind === 'terminal'
      ? termTitle
      : ((tab.ref.kind === 'web' ? wmeta?.title : undefined) ?? realTitle)
  const trail = struct ? '' : (trailOf?.(tab.ref) ?? '')
  const dragging = drag?.id === tab.id
  const settling = settle?.id === tab.id
  const dirty = unsaved.has(tab.id)
  const lifted = dragging && !!drag?.lifted
  const blank = isBlankTab(tab)
  const idleBlank = blank && !on && !dragging && !settling && !exiting
  const shift = tabShift(drag, index, isPinned)
  const offset = dragging && !lifted ? drag.dx : settling ? settle.offset : shift

  const relation = relationMap.get(tab.id) ?? { kind: 'none', depth: 0 }
  const relationCls =
    relation.kind === 'same-node'
      ? 'bg-sky-500/[0.04] hover:bg-sky-500/[0.08] dark:bg-sky-400/[0.03] dark:hover:bg-sky-400/[0.06] text-ink-soft hover:text-ink '
      : relation.kind === 'parent'
        ? 'bg-amber-500/[0.04] hover:bg-amber-500/[0.08] dark:bg-amber-400/[0.03] dark:hover:bg-amber-400/[0.06] text-ink-soft hover:text-ink '
        : relation.kind === 'child'
          ? 'bg-emerald-500/[0.04] hover:bg-emerald-500/[0.08] dark:bg-emerald-400/[0.03] dark:hover:bg-emerald-400/[0.06] text-ink-soft hover:text-ink '
          : ''

  const relationTooltip =
    activeTab && relation.kind === 'parent'
      ? relation.depth === 1
        ? t('(Parent doc, belongs to "{0}")', activeTabTitle)
        : relation.depth === 2
          ? t('(Grandparent doc, belongs to "{0}")', activeTabTitle)
          : relation.depth === 3
            ? t('(Great-grandparent doc, belongs to "{0}")', activeTabTitle)
            : t('(Ancestor level {0} doc, belongs to "{1}")', relation.depth, activeTabTitle)
      : activeTab && relation.kind === 'child'
        ? relation.depth === 1
          ? t('(Child doc, belongs to "{0}")', activeTabTitle)
          : relation.depth === 2
            ? t('(Grandchild doc, belongs to "{0}")', activeTabTitle)
            : relation.depth === 3
              ? t('(Great-grandchild doc, belongs to "{0}")', activeTabTitle)
              : t('(Descendant level {0} doc, belongs to "{1}")', relation.depth, activeTabTitle)
        : activeTab && relation.kind === 'same-node'
          ? t('(Also belongs to node "{0}")', activeTabTitle)
          : ''

  const cls =
    'moji-tab group relative flex h-full shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-[12px] moji-press ' +
    (struct ? 'min-w-0 ' : isPinned ? 'min-w-0 max-w-[180px] ' : 'min-w-[120px] max-w-[220px] ') +
    (on ? 'z-10 font-medium ' : '') +
    (dragging || settling
      ? 'z-10 cursor-grabbing bg-card text-ink-strong shadow-md'
      : struct
        ? on
          ? 'bg-card moji-tab-struct'
          : 'moji-tab-struct hover:bg-line/50'
        : (relationCls ||
            (on
              ? 'bg-card text-ink-strong'
              : 'text-ink-soft hover:bg-line/50 hover:text-ink'))) +
    (lifted ? ' opacity-40' : '') +
    (entering ? ' moji-tab-in' : '') +
    (exiting ? ' moji-tab-out' : '') +
    (idleBlank ? ' moji-tab-attn' : '') +
    (tab.activity ? ' moji-tab-activity' : '')

  return (
    <div
      data-tab={tab.id}
      {...(tab.ref.kind === 'web' ? { 'data-web-owner': tab.ref.owner ?? 'user' } : {})}
      role="tab"
      aria-selected={on}
      {...(leaving ? { inert: true } : { tabIndex: 0 })}
      title={
        (struct ? realTitle : trail ? trail + ' · ' + title : title) +
        (isPinned ? t('(pinned)') : '') +
        relationTooltip +
        (blank ? t(' (blank tab: nothing opened yet)') : '') +
        (tab.ref.kind === 'web' && tab.ref.owner === 'agent' ? t('(agent browser tab)') : '') +
        (tab.activity ? t('(preview tab: double-click or interact to make it a regular tab)') : '') +
        (dirty ? t(' (unsaved changes, Ctrl+S to save)') : '')
      }
      onClick={(e) => {
        if (justDragged.current) return
        spawnInkRipple(e)
        onActivate(tab.id)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onActivate(tab.id)
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onPromoteActivity?.(tab.id)
      }}
      onPointerDown={(e) => onTabDown(e, tab.id, index, isPinned)}
      onPointerMove={(e) => onTabMove(e, tab.id)}
      onPointerUp={(e) => onEndDrag(true, e.clientX, e.clientY)}
      onPointerCancel={() => onEndDrag(false)}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenuOpen(tab.id, e.clientX, e.clientY)
      }}
      style={{ transform: offset ? 'translateX(' + offset + 'px)' : undefined }}
      className={cls}
    >
      {/* The active tab's top highlight is handled by the bar-wide shared glider (see useActiveTabGlider); not drawn per tab here */}
      {isTeachDocTab(tab.ref) && relation.kind === 'parent' ? (
        <div
          className="flex h-4 w-4 shrink-0 items-center justify-center text-amber-500/80 dark:text-amber-400/80"
          title={
            relation.depth === 1
              ? t('Parent knowledge document')
              : relation.depth === 2
                ? t('Grandparent knowledge document')
                : relation.depth === 3
                  ? t('Great-grandparent knowledge document')
                  : t('Ancestor document, level {0} up', relation.depth)
          }
        >
          <StackedChevron
            direction="up"
            count={relation.depth}
            className="h-3.5 w-3.5 shrink-0"
          />
        </div>
      ) : isTeachDocTab(tab.ref) && relation.kind === 'child' ? (
        <div
          className="flex h-4 w-4 shrink-0 items-center justify-center text-emerald-500/80 dark:text-emerald-400/80"
          title={
            relation.depth === 1
              ? t('Child knowledge document')
              : relation.depth === 2
                ? t('Grandchild knowledge document')
                : relation.depth === 3
                  ? t('Great-grandchild knowledge document')
                  : t('Descendant document, level {0} down', relation.depth)
          }
        >
          <StackedChevron
            direction="down"
            count={relation.depth}
            className="h-3.5 w-3.5 shrink-0"
          />
        </div>
      ) : (
        <TabTypeIcon
          tab={tab.ref}
          favicon={tab.ref.kind === 'web' ? wmeta?.favicon : undefined}
          loading={wmeta?.loading}
        />
      )}
      <span className="flex min-w-0 flex-1 justify-center">
        {trail && <span className="min-w-0 truncate text-ink-faint">{trail} · </span>}
        <span className="min-w-0 truncate">{title}</span>
      </span>
      {tab.ref.kind === 'video' && <VideoAudioButton tabId={tab.id} />}
      {tab.ref.kind === 'terminal' && <TerminalRunningBadge termId={(tab.ref as any).termId || tab.id} />}
      <span className="relative -mr-1.5 flex h-full w-5 shrink-0 items-center justify-center">
        {isPinned && !alwaysPinned && !dirty && (
          <span
            aria-hidden="true"
            title={t('Pinned')}
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-seal/80 transition-opacity group-hover:opacity-0"
          >
            <Pin size={11} className="rotate-45" />
          </span>
        )}
        {closable && (
          <button
            type="button"
            title={t('Close')}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onClose(tab.id, 'self')
            }}
            className="group/close flex h-full w-full items-center justify-center opacity-0 transition moji-press focus-visible:opacity-100 group-hover:opacity-70"
          >
            <span className="flex h-4 w-4 items-center justify-center rounded transition-colors group-hover/close:bg-line-strong/60">
              <X size={11} />
            </span>
          </button>
        )}
        {dirty && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-seal/80 transition-opacity group-hover:opacity-0"
          />
        )}
      </span>
    </div>
  )
}

export function TabStrip({
  pinnedPresence,
  normalPresence,
  tabs,
  hasBlankTab,
  onNewTab,
  onDropChip,
  pinnedStripRef,
  registerStrip,
  tabMask,
  onBarMenu,
  flush,
  activeId,
  activeTab,
  activeTabTitle,
  drag,
  settle,
  unsaved,
  relationMap,
  titleOf,
  trailOf,
  webMetaOf,
  justDragged,
  onActivate,
  onPromoteActivity,
  onClose,
  onMenuOpen,
  onTabDown,
  onTabMove,
  onEndDrag,
}: {
  pinnedPresence: TabPresence<LearnTab>[]
  normalPresence: TabPresence<LearnTab>[]
  tabs: LearnTab[]
  /** Whether the bar already has a blank tab: if so, do not render the 'new tab' button */
  hasBlankTab: boolean
  onNewTab?: () => void
  /** A reference dragged in from the explorer or outside lands on this bar: restore it as a tab opening in this slot */
  onDropChip?: (p: ChipPayload) => void
  pinnedStripRef: RefObject<HTMLDivElement | null>
  /** Register the scrollable tab strip element (write the ref and hand it up, see TabBar's registerStrip) */
  registerStrip: (el: HTMLDivElement | null) => void
  /** Fade masks at both ends (see horizontalFadeMask in lib/scrollFade) */
  tabMask: string | undefined
  /** Right-click on empty bar space (not on any tab): hand off to the facade to open the BarMenu */
  onBarMenu: (x: number, y: number) => void
  /**
   * Flush left edge (used by the sidebar top strip): the 8px paper-colored left padding is gone,
   * and the first tab sits directly on the strip's left boundary. The top-bar mode must keep the
   * padding — the bar floats mid-window, and flushing makes it look sliced off by the window edge;
   * the sidebar mode is the reverse: with left padding kept, the tab's rounded corner and that paper
   * strip together look like a missing top-left corner (reported by the user 2026-12-02).
   */
  flush?: boolean
  // —— The following are the per-item TabItem dependencies, passed through verbatim ——
  activeId: string | null
  activeTab: LearnTab | null
  activeTabTitle: string
  drag: DragState | null
  settle: { id: string; offset: number } | null
  unsaved: ReadonlySet<string>
  relationMap: Map<string, TabRelation>
  titleOf: (ref: TabRef) => string
  trailOf?: (ref: TabRef) => string
  webMetaOf?: (tab: LearnTab) => WebTabMeta | undefined
  justDragged: RefObject<boolean>
  onActivate: (id: string) => void
  onPromoteActivity?: (id: string) => void
  onClose: (id: string, mode: TabCloseMode, opts?: { closingIds?: string[] }) => void
  onMenuOpen: (id: string, x: number, y: number) => void
  onTabDown: (e: React.PointerEvent<HTMLDivElement>, id: string, from: number, isPinned: boolean) => void
  onTabMove: (e: React.PointerEvent<HTMLDivElement>, id: string) => void
  onEndDrag: (commit: boolean, x?: number, y?: number) => void
}) {
  /** The shared set of TabItem dependencies for both maps; only the index and 'pinned region' flag differ per item */
  const tabItemProps = (p: TabPresence<LearnTab>, index: number, isPinned: boolean) => ({
    p,
    index,
    isPinned,
    activeId,
    activeTab,
    activeTabTitle,
    drag,
    settle,
    unsaved,
    relationMap,
    titleOf,
    trailOf,
    webMetaOf,
    justDragged,
    onActivate,
    onPromoteActivity,
    onClose,
    onMenuOpen,
    onTabDown,
    onTabMove,
    onEndDrag,
  })

  return (
    <>
      {/* Pinned tab region: fixed at the far left, outside the horizontal scroll */}
      {pinnedPresence.length > 0 && (
        <div
          ref={pinnedStripRef}
          onContextMenu={(e) => {
            if ((e.target as HTMLElement).closest('[data-tab]')) return
            e.preventDefault()
            onBarMenu(e.clientX, e.clientY)
          }}
          className={'flex shrink-0 items-stretch gap-[3px] ' + (flush ? '' : 'pl-2')}
        >
          {pinnedPresence.map((p, i) => (
            <TabItem key={p.item.id} {...tabItemProps(p, i, true)} />
          ))}
        </div>
      )}

      {/* Light divider between pinned tabs and the normal scrolling tabs */}
      {pinnedPresence.length > 0 && (
        <div className="flex shrink-0 items-center px-0.5 self-stretch">
          <span aria-hidden="true" className="h-4 w-px bg-line-strong/60" />
        </div>
      )}

      {/* Normal tab strip: horizontal scroll, scrollbar hidden */}
      <div
        ref={registerStrip}
        data-tab-strip=""
        onDragOver={(e) => {
          if (!onDropChip || !e.dataTransfer.types.includes(CHIP_MIME)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData(CHIP_MIME)
          if (!onDropChip || !raw) return
          e.preventDefault()
          const p = parseChipJson(raw)
          if (p) onDropChip(p)
        }}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('[data-tab]')) return
          e.preventDefault()
          onBarMenu(e.clientX, e.clientY)
        }}
        style={{ maskImage: tabMask, WebkitMaskImage: tabMask }}
        className={'moji-tab-strip flex min-w-0 flex-1 items-stretch gap-[3px] overflow-x-auto ' + (flush ? 'pr-2' : 'px-2')}
      >
        {normalPresence.map((p, i) => (
          <TabItem key={p.item.id} {...tabItemProps(p, i, false)} />
        ))}
        {!tabs.length && (
          <div className="flex items-center gap-1.5 px-3 text-[11.5px] text-ink-faint select-none">
            <BookOpen size={12} className="opacity-50" />
            <span>{t('No open tabs')}</span>
          </div>
        )}
        {onNewTab && !hasBlankTab && (
          <button
            type="button"
            title={t('New Tab')}
            onClick={onNewTab}
            className="group/newtab flex h-full w-8 shrink-0 items-center justify-center rounded-md text-ink-faint transition moji-press hover:bg-line/50 hover:text-seal"
          >
            <Plus size={14} />
          </button>
        )}
      </div>
    </>
  )
}
