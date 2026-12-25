/*
 * This file owns two workspace 'shell' views —
 * the top bar (Topbar), node hints and empty state in the document column (NodeHints / EmptyDoc),
 * and the initial page when there are no goals yet (GoalInput).
 *
 * They are all pure presentational: data and callbacks all come via props; no derived store logic,
 * no disk access. They used to be squeezed into the workspace main file; after the move, 'change one
 * top-bar button' no longer means scrolling through three thousand lines of body.
 */

import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Compass, FilePlus, FolderOpen, Globe, History, Menu, Network, Sparkles, Star } from 'lucide-react'
import type { FavoriteItem, FavoriteRef, KnowledgeNode, LearnStore } from '../../../learn/types'
import { favoriteKey } from '../../../learn/favorites'
import type { RecentOpen } from '../../../learn/recents'
import { useClock } from '../../../lib/clock'
import { isElectron, isMac } from '../../../lib/native'
import { useClampToViewport, useDismissOn } from '../../../lib/useDismiss'
import {
  THEME_LABEL,
  THEME_MODES,
  THEME_SWATCH,
  getAppearance,
  setAppearance,
  useAppearance,
  type ThemeMode,
} from '../../../lib/appearance'
import type { CustomTheme } from '../../../lib/customTheme'
import type { User } from '../../../user/types'
import UserMenu from '../../user/UserMenu'
import SponsorButton from '../../sponsor/SponsorButton'
import UpdateButton from '../../update/UpdateButton'
import NoticeButton from '../../notice/NoticeButton'
import LanButton from '../../lan/LanButton'
import WindowControls from '../../WindowControls'
import Logo from '../../Logo'
import { RecentRow } from '../explorer/sections'
import { DocTypeIcon, WebTabTypeIcon } from '../docTypes'
import { PluginButton } from '../../plugins/PluginButton'
import { t } from '../../../i18n'

export function Topbar({
  user,
  onOpenUser,
  onSignOut,
  onOpenSettings,
  onOpenUsage,
  onOpenUpdate,
  onOpenNotice,
  onOpenLan,
  onOpenPluginPage,
  onToast: _onToast,
  schedule: _schedule,
  tools,
  scheduleRinging,
  onToggleExplorer,
  explorerOpen = false,
  onToggleTopology,
  topologyOpen = false,
  hasNewNodes = false,
  hasActiveGoal,
  onTabsSlot,
}: {
  /** Schedule entry (if passed separately). */
  schedule?: ReactNode
  /** Tools entry (practical toolbox: screenshot, screen recording, etc., see ToolsButton). */
  tools?: ReactNode
  /** A schedule is ringing: the whole top bar breathes with a gradient (style: .moji-schedule-glow in styles/workspace.css). */
  scheduleRinging?: boolean
  /** Top-bar explorer button: toggle the global floating window (Alt+R is the same action, see lib/shortcuts). */
  onToggleExplorer?: () => void
  /** Whether the explorer is open: when open the button stays pressed, not just a hover hint. */
  explorerOpen?: boolean
  /** Top-bar topology button: toggle the node-universe floating panel (same action as double-click Ctrl). */
  onToggleTopology?: () => void
  /** Whether the topology panel is open: when open the button stays pressed. */
  topologyOpen?: boolean
  /** Current goal still has unselected new nodes: the topology button shows NEW at its top-right. */
  hasNewNodes?: boolean
  /** Whether there is really an active goal: with no goal, the topology entry is hidden. */
  hasActiveGoal?: boolean
  /** Mount point for the tab bar in the middle of the top bar: the focused slot portals its own tab bar here (the empty area is the tab bar). */
  onTabsSlot?: (el: HTMLDivElement | null) => void
  user: User | null
  onOpenUser: () => void
  onSignOut: () => void
  onOpenSettings: () => void
  /** Open the usage-stats tab (entry in the user menu, see UserMenu). */
  onOpenUsage: () => void
  onOpenUpdate: () => void
  /** Open the announcement dialog (rendered by App, rationale in components/notice/NoticeDialog). */
  onOpenNotice: () => void
  /** Open the LAN interconnection transfer dialog. */
  onOpenLan?: () => void
  /** Top-bar plugin entry: open the plugin's own registered config page. */
  onOpenPluginPage?: (pluginId: string, pageId?: string) => void
  /** The top bar's 'not ready yet' buttons explain a line here, instead of doing nothing when clicked. */
  onToast: (msg: string) => void
}) {
  const appearance = useAppearance()
  /** Context menu for the theme button: the full theme list pops here; null = closed. */
  const [themeMenu, setThemeMenu] = useState<{ x: number; y: number } | null>(null)

  return (
    <>
      {/*
        This layer must carry its own z-index: backdrop-blur turns the top bar into a stacking
      context, so the z-30 dropdown inside it is sealed into the top bar's layer and draws only
      relative to the top bar's position. The assistant-message layer in the AI panel is
      position: relative (z-index auto) and comes after the top bar in the DOM: at the same level,
      the later one covers the earlier, so the menu was hidden under messages. Giving the top bar a
      positive z-index lifts the whole bar (with its menu) truly above the body. 20 leaves room: body
      overlays (z-30) sit above it, as do the mobile drawer and its mask (z-30/40) and the various
        dialogs (z-50/60).
      */}
      <div
        data-moji-topbar=""
        className={
          'app-drag no-print relative isolate z-20 flex h-10 shrink-0 items-center gap-2 bg-gradient-to-b from-card/90 to-paper/70 px-2.5 ' +
          (isElectron() && isMac() ? 'pl-[76px]' : '')
        }
      >
      {/*
        Schedule-ring breathing layer: laid above the top bar's background, under all buttons.
        Negative-z-index descendants only stack on the parent's background and border — provided the
        **parent itself forms a stacking context** (isolate exists for this: the top bar does have
        backdrop-blur, but that is an implicit dependency easy to lose when restyling later).
        pointer-events-none guarantees it eats no clicks — it is light, not a control.
      */}
      {scheduleRinging && <div aria-hidden="true" className="moji-schedule-glow pointer-events-none absolute inset-0 -z-10" />}
      {/* Three blocks: left 300px identity area (logo and button group at either end) / middle tabs by content width / right side shrinks to content. */}
      <div className="flex w-[clamp(188px,20vw,300px)] shrink-0 items-center justify-between gap-2">
        <div className="flex shrink-0 items-center gap-1.5 rounded-lg px-1 py-0.5">
          <Logo size={20} />
          <span className="text-[13px] font-semibold tracking-wide text-ink-strong">Unyra</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onToggleExplorer && (
            <button
              type="button"
              title={t('File explorer (Alt+R)')}
              aria-label={t('File explorer')}
              aria-pressed={explorerOpen}
              onClick={onToggleExplorer}
              className={
                'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 transition-all ' +
                (explorerOpen
                  ? 'bg-seal/12 text-seal-deep ring-1 ring-inset ring-seal/25'
                  : 'text-ink-soft hover:bg-line/60 hover:text-ink')
              }
            >
              <span><Menu size={15} /></span>
              <span className="topbar-toggle-label text-[11px]">{t('Resources')}</span>
            </button>
          )}
          {hasActiveGoal && onToggleTopology && (
            <button
              type="button"
              title={t('Topology (double-tap Ctrl)')}
              aria-label={t('Topology graph')}
              aria-pressed={topologyOpen}
              data-new-nodes={hasNewNodes || undefined}
              onClick={onToggleTopology}
              className={
                'relative flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 transition-all ' +
                (topologyOpen
                  ? 'bg-seal/12 text-seal-deep ring-1 ring-inset ring-seal/25'
                  : 'text-ink-soft hover:bg-line/60 hover:text-ink')
              }
            >
              <span><Network size={14} /></span>
              <span className="topbar-toggle-label text-[11px]">{t('Topology')}</span>
              {hasNewNodes && (
                <span
                  data-topo-new-badge="true"
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-1.5 -right-1.5 rounded-full bg-seal px-1 py-px text-[7.5px] font-bold leading-none tracking-[0.06em] text-white shadow-sm ring-2 ring-card"
                >
                  NEW
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* No breadcrumbs in the top bar: the current position is expressed by the tab title; the top bar keeps only app and global entries. */}

      {/* The middle tab container defaults to content width (flex-initial), no longer flex-1 full:
          the blank space right of the tabs belongs to the top bar itself (window draggable), not a dead fake tab bar */}
      <div
        ref={onTabsSlot}
        // The whole top bar is app-drag (draggable window), while the tab itself is a role="tab" div:
        // The global no-drag fallback only recognizes button/a/input/role=button, not role=tab,
        // so this strip must declare no-drag itself, otherwise pressing a tab would be treated as dragging the window.
        // items-stretch: the tab bar fills the top bar's 40px.
        className="topbar-tabs no-drag flex min-w-0 max-w-full flex-initial items-stretch self-stretch"
      />

      {/* No app-page entry hangs after the middle of the tab bar: settings / agent are already 'tab-looking
          app entries', resident at the very front of this middle section (also portal-ed in, see
          workspace/AppPageEntries); when the tab bar moves to the side rail they **stay put in the top
          bar** — they do not follow that bar (user 2026-12-02) */}

      {/* Right: update / sponsor / plugins / tools / account / window controls. Save state, 'new goal' and
          'new tab' are not in the top bar — data saves in real time anyway; the new-goal entry is the
          same button as the one at the knowledge-node column's top right; the new tab moved to where it
          actually grows (after the last tab in the document-area tab bar, see onNewTab in TabBar) */}
      <div data-moji-topbar-right="" className="ml-auto flex shrink-0 items-center gap-1">
        {/* Update entry: exists only after the new version **downloads**, see components/update/UpdateButton. */}
        <UpdateButton onOpenUpdate={onOpenUpdate} />
        {/* Sponsor entry supporting independent development: sits left of 'plugins' (position set by the
            user on 2026-12-06) — hover shows the thank-you code and acknowledgment list, see
            components/sponsor/SponsorButton */}
        <SponsorButton />
        {/* Plugin entry: hover lists all enabled plugins; clicking one opens the plugin's own drawn config page. */}
        {onOpenPluginPage && (
          <PluginButton onOpenPage={onOpenPluginPage} onOpenSettings={onOpenSettings} />
        )}
        {/* Tools entry: screenshot, schedule and calculator are integrated here. */}
        {tools}
        <UserMenu
          user={user}
          onOpenUser={onOpenUser}
          onOpenSettings={onOpenSettings}
          onOpenUsage={onOpenUsage}
          onSignOut={onSignOut}
        />

        {/*
          Theme: one click cycles 'system → light → dark'. Why a cycle instead of a three-choice menu:
          it is a high-frequency small action (switch to dark at night, back in the daytime); the wanted
          mode is within two cycles, while a menu needs 'expand → pick → collapse' three steps. The
          icon itself shows the current mode (monitor / sun / moon), no further explanation needed.
        */}
        {/*
          Theme: the quick button only cycles 'system → light → dark' (high-frequency small action);
          standalone schemes such as pink / blue / green / pure white / pure black are low-frequency
          picks, entered from the settings page — from an extended theme this first click lands on
          light, then it is the familiar three-tier cycle.
        <div className="mx-0.5 h-4 w-px bg-line/60" />

        <button
          type="button"
          title={t('Theme: {0} (click to cycle; right-click for all themes)', t(THEME_LABEL[appearance.theme]))}
          onContextMenu={(e) => {
            // Right-click does not open the system menu; it opens the full theme list (low-frequency
            // extended schemes go this way; left click stays the three-tier quick cycle)
            e.preventDefault()
            setThemeMenu({ x: e.clientX, y: e.clientY })
          }}
          onClick={() => {
            const next: ThemeMode =
              appearance.theme === 'system'
                ? 'light'
                : appearance.theme === 'light'
                  ? 'dark'
                  : appearance.theme === 'dark'
                    ? 'system'
                    : 'light'
            setAppearance({ ...getAppearance(), theme: next })
          }}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft transition-all hover:bg-line/60 hover:text-ink"
        >
          {appearance.theme === 'system' ? (
            <Monitor size={15} />
          ) : isDarkAppearance(appearance) ? (
            <Moon size={15} />
          ) : (
            <Sun size={15} />
          )}
        </button>

        {/* Announcement: this slot used to hold the 'document' button (that entry was never built; now
            removed entirely, the spot goes to the announcement). The button subscribes to announcement
            state itself and draws its own unread dot (see components/notice/NoticeButton) — this top-bar
            layer stays purely presentational. */}
        {/* LAN interconnection transfer: phone scan-code direct connect and file transfer by intent. */}
        <LanButton onOpen={onOpenLan || (() => {})} />

        <NoticeButton onOpen={onOpenNotice} />


        <WindowControls />
      </div>
      </div>

      {/*
        The theme menu must render **outside** the top bar's div: the top bar's backdrop-blur turns it
        into a fixed-position containing block, so the menu's fixed coordinates resolve 'relative to the
        top bar' and pop outside the viewport.
      */}
      {themeMenu && (
        <ThemeMenu
          menu={themeMenu}
          current={appearance.theme}
          customThemeId={appearance.customThemeId}
          customThemes={appearance.customThemes ?? []}
          onPick={(mode, customId) => {
            setAppearance({ ...getAppearance(), theme: mode, customThemeId: customId ?? getAppearance().customThemeId })
            setThemeMenu(null)
          }}
          onClose={() => setThemeMenu(null)}
        />
      )}
    </>
  )
}

/**
 * Context menu for the theme button: lists all themes at once (including the extra color schemes the
 * left-click cycle never reaches).
 *
 * Left click stays the three-tier 'system → light → dark' quick cycle (high-frequency, reached within
 * two); low-frequency picks such as warm paper, graphite, pure black belong to this menu — no detour
 * to the settings page. Each row starts with a small swatch (this theme's paper color + accent-color
 * dot, see THEME_SWATCH in lib/appearance); the current mode carries a check mark.
 */
function ThemeMenu({
  menu,
  current,
  customThemeId,
  customThemes,
  onPick,
  onClose,
}: {
  menu: { x: number; y: number }
  current: ThemeMode
  customThemeId?: string
  customThemes: CustomTheme[]
  onPick: (mode: ThemeMode, customId?: string) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  useDismissOn({ onClose })
  useClampToViewport(ref, menu)
  return (
    <div
      ref={ref}
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      className="moji-in-soft fixed z-[70] max-h-[70vh] min-w-[172px] max-w-[240px] overflow-y-auto rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
    >
      {THEME_MODES.map((mode) => {
        const on = mode === current
        const swatch = THEME_SWATCH[mode]
        return (
          <button
            key={mode}
            type="button"
            role="menuitem"
            onClick={() => onPick(mode)}
            className={
              'flex w-full items-center gap-2.5 rounded-md py-1.5 pl-2 pr-2.5 text-left text-[12px] transition hover:bg-line/60 ' +
              (on ? 'font-medium text-ink-strong' : 'text-ink')
            }
          >
            {/* Swatch: paper color base, one accent-color dot — recognize the scheme without reading the name. */}
            <span
              aria-hidden="true"
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-line-strong"
              style={{ background: swatch.paper }}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: swatch.accent }} />
            </span>
            <span className="min-w-0 flex-1 truncate">{t(THEME_LABEL[mode])}</span>
            {on && <Check size={13} className="shrink-0 text-seal" />}
          </button>
        )
      })}
      {customThemes.length ? <div className="my-1 border-t border-line/70" /> : null}
      {customThemes.map((item) => {
        const on = current === 'custom' && customThemeId === item.id
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            onClick={() => onPick('custom', item.id)}
            className={
              'flex w-full items-center gap-2.5 rounded-md py-1.5 pl-2 pr-2.5 text-left text-[12px] transition hover:bg-line/60 ' +
              (on ? 'font-medium text-ink-strong' : 'text-ink')
            }
          >
            <span
              aria-hidden="true"
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-line-strong"
              style={{ background: item.colors.paper }}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: item.colors.accent }} />
            </span>
            <span className="min-w-0 flex-1 truncate">{item.name}</span>
            {on && <Check size={13} className="shrink-0 text-seal" />}
          </button>
        )
      })}
    </div>
  )
}

/* ---------- Node hints / empty state in the document column ---------- */

/**
 * Node-relation hint: which prerequisites are still not mastered.
 *
 * It used to be squeezed into the document bar's row (same row as document labels and paper entry).
 * After the tabs took over that row, this block stays here on its own: it describes the **current
 * node's** situation, independent of 'which document is open', so it does not follow the tabs and
 * need not take tab-bar space. It rarely appears; only when present does it add a row.
 *
 * The 'prerequisites ready, can go back' line was **removed** (user decision): after mastering a
 * node, this slot would sprout a hint plus a string of jump buttons, but mastering itself means 'can
 * go on' — where to go is up to learning status and that tree (status is now the mark before the
 * sidebar title). A hint that pops up every time only pushes the body down.
 */
export function NodeHints(_props: { node?: KnowledgeNode; store?: LearnStore }) {
  return null
}

/**
 * The document area when there is not a single tab, also the page a 'new tab' opens on (blank tab).
 *
 * Tabs can all be closed (the context menu has 'close all'); then a line explains where to find
 * things, rather than leaving a blank — a blank panel looks broken.
 *
 * It has **no card shell** (user decision): it is the landing place on the canvas, not a floating
 * card. Layout follows four design-spec rules:
 * - shifted **up** overall (no longer vertically centered), starting from a top margin;
 * - the top is the **app logo**: no badge border or background, the logo itself;
 * - quick-entry icons are **larger, borderless and backgroundless**, hover feedback on the icon and
 *   text color;
 * - two columns at the bottom: **favorites** above, **recently opened** below (the sidebar's
 *   'recently opened' area moved here, see learn/recents); when both are empty, each gets a line on
 *   'where to collect'.
 *
 * Quick entries follow the user-set order: **new goal / new file / local file / browse web**.
 * 'New file' becomes a new-file tab in place (no type yet, decided on save, see the draft branch in
 * learn/types); 'new goal' opens a goal-creation page — both happen in place on this sheet, no dialog.
 *
 * Data and callbacks all come via props (favorites, recently opened, four entries, drag hint); the
 * component does not read the store itself.
 */
export function EmptyDoc({
  onNewFile,
  onPickLocal,
  onOpenWeb,
  onNewGoal,
  hasGoals = true,
  favorites = [],
  favoriteTitleOf,
  onOpenFavorite,
  recents = [],
  onOpenRecent,
  onRemoveRecent,
}: {
  /** New file: turns into a temporary editing tab in place (see draft in learn/types). */
  onNewFile?: () => void
  onPickLocal: () => void
  onOpenWeb?: () => void
  onNewGoal?: () => void
  /** Whether a goal exists: when none, highlight the new-goal entry to guide the user to create the first goal. */
  hasGoals?: boolean
  /** Favorites column data: store.favorites (shown in reverse favorite-time order, see below). */
  favorites?: FavoriteItem[]
  /** Favorite row title (node name / exam name looked up on demand, shared with the sidebar favorites area). */
  favoriteTitleOf?: (ref: FavoriteRef) => string
  onOpenFavorite?: (ref: FavoriteRef) => void
  /** Recently-opened column data: the recentOpens(store) copy. */
  recents?: RecentOpen[]
  onOpenRecent?: (item: RecentOpen) => void
  /** Remove one entry from recently opened (node clears only the recent time; local file only leaves the list; neither deletes the body). */
  onRemoveRecent?: (item: RecentOpen) => void
}) {
  /** The relative-time column ('just now' → '3 min ago') must follow real time: the clock is subscribed only on this page. */
  const now = useClock(30_000)
  /** Favorites in reverse favorite-time order: this column is a 'quick entry', freshly collected ones come first. */
  const favs = useMemo(() => [...favorites].sort((a, b) => b.at - a.at), [favorites])
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto p-6 text-center select-none animate-in fade-in duration-300">
      {/* Shifted up overall: start from a top margin (8vh), no longer vertically centered. */}
      <div className="flex w-full max-w-[680px] flex-col items-center pt-[8vh] pb-10">
        {/* App logo: no border or background, the logo itself. */}
        <Logo size={52} />

        {/* Title and subtitle */}
        <h3 className="mt-4 text-[16px] font-medium tracking-wide text-ink-strong">
          {t('Scrolls unopened · Ink follows thought')}
        </h3>
        <p className="mt-1.5 max-w-[400px] text-[12px] leading-relaxed text-ink-soft">
          {t('Select a knowledge node from the explorer to begin, or use the shortcuts below to explore files and web.')}
        </p>

        {/* Quick-action group: icons larger, borderless and backgroundless; hover feedback on icon and
            text. The four entries **sit in one row** (user decision): at 680px container width all four
            hints fit; narrower, hints wrap automatically, cards stay equal height, no breakage; small
            screens fall back to one column. The order is also user-set: **new goal → new file → local
            file → browse web** — from 'start a course' to 'write something', 'collect a file', 'view a
            web page', the four things in descending size */}
        <div className="mt-8 grid w-full grid-cols-1 gap-3 sm:grid-cols-4">
          {onNewGoal && (
            <QuickEntry
              icon={<Compass size={22} className="stroke-[1.75]" />}
              label={t('New goal')}
              hint={t('Build a knowledge network & node universe')}
              highlighted={!hasGoals}
              onClick={onNewGoal}
            />
          )}
          {onNewFile && (
            <QuickEntry
              icon={<FilePlus size={22} className="stroke-[1.75]" />}
              label={t('New file')}
              hint={t('Blank page · type set when saved')}
              onClick={onNewFile}
            />
          )}
          <QuickEntry
            icon={<FolderOpen size={22} className="stroke-[1.75]" />}
            label={t('Local files')}
            hint={t('Markdown / TXT / DOCX / EPUB')}
            onClick={onPickLocal}
          />
          {onOpenWeb && (
            <QuickEntry
              icon={<Globe size={22} className="stroke-[1.75]" />}
              label={t('Browse web')}
              hint={t('Bi-directional notes & annotations')}
              onClick={onOpenWeb}
            />
          )}
        </div>

        {/* Favorites / recently-opened two columns (user decision: the sidebar's 'recently opened' area moved to the blank page, stacked top-bottom, favorites above, recently opened below). */}
        <div className="mt-8 flex w-full flex-col gap-5 text-left">
          <BlankColumn title={t('Favorites')} icon={<Star size={12} />}>
            {favs.length ? (
              <div className="max-h-[196px] overflow-y-auto">
                {favs.map((f) => (
                  <FavoriteRow
                    key={favoriteKey(f)}
                    item={f}
                    title={favoriteTitleOf ? favoriteTitleOf(f) : ''}
                    onOpen={onOpenFavorite ? () => onOpenFavorite(f) : undefined}
                  />
                ))}
              </div>
            ) : (
              <BlankColumnEmpty text={t('No favorites yet — right-click a tab to add documents or pages')} />
            )}
          </BlankColumn>
          <BlankColumn title={t('Recently opened')} icon={<History size={12} />}>
            {recents.length ? (
              <div className="max-h-[196px] overflow-y-auto">
                {recents.map((item) => (
                  <RecentRow
                    key={item.kind + ':' + item.id}
                    item={item}
                    now={now}
                    onOpen={() => onOpenRecent?.(item)}
                    onRemove={onRemoveRecent ? () => onRemoveRecent(item) : undefined}
                  />
                ))}
              </div>
            ) : (
              <BlankColumnEmpty text={t('Nothing opened recently — documents you read will show up here')} />
            )}
          </BlankColumn>
        </div>

        {/* Bottom drag-and-drop and quick-action hint */}
        <div className="mt-6 flex items-center gap-1.5 text-[11px] text-ink-faint">
          <Sparkles size={11} className="text-seal/70" />
          <span>{t('Tip: You can drag and drop external documents or images anywhere to open')}</span>
        </div>
      </div>
    </div>
  )
}

/** Quick entry on the blank page: larger icon, no border or background; on hover the icon and text take on the seal color together. */
function QuickEntry({
  icon,
  label,
  hint,
  highlighted = false,
  onClick,
}: {
  icon: ReactNode
  label: string
  hint: string
  highlighted?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group relative flex flex-col items-center gap-2 rounded-xl px-2.5 py-3.5 transition-all duration-300 focus-visible:ring-2 focus-visible:ring-seal/50 cursor-pointer ${
        highlighted
          ? 'border border-seal/50 bg-seal/[0.08] shadow-[0_0_24px_rgba(168,67,47,0.25)] ring-1 ring-seal/40 animate-[pulse_2.2s_ease-in-out_infinite] hover:bg-seal/[0.14] hover:shadow-[0_0_32px_rgba(168,67,47,0.38)] hover:scale-[1.03]'
          : 'hover:bg-line/40'
      }`}
    >
      {highlighted && (
        <span className="absolute -top-2.5 rounded-full bg-seal px-2 py-0.5 text-[9.5px] font-medium tracking-wider text-white shadow-sm">
          {t('Recommended first')}
        </span>
      )}
      <span className={`transition-colors ${highlighted ? 'text-seal' : 'text-ink-soft group-hover:text-seal'}`}>
        {icon}
      </span>
      <span
        className={`text-[12.5px] font-medium transition-colors ${
          highlighted ? 'font-semibold text-seal-deep' : 'text-ink group-hover:text-seal-deep'
        }`}
      >
        {label}
      </span>
      <span className={`text-[10.5px] ${highlighted ? 'text-seal/80' : 'text-ink-faint'}`}>{hint}</span>
    </button>
  )
}

/** Shared skeleton for the two bottom columns on the blank page: one small icon + column name + content (or empty-state note). */
function BlankColumn({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="flex items-center gap-1.5 px-2 pb-1 text-ink-faint">
        {icon}
        <span className="text-[11px] font-medium">{title}</span>
      </div>
      {children}
    </section>
  )
}

/** The one line shown when a column is empty: explains 'where to collect', rather than an empty shell. */
function BlankColumnEmpty({ text }: { text: string }) {
  return <div className="px-2 py-2 text-[11px] leading-relaxed text-ink-faint/80">{text}</div>
}

/**
 * Compact favorite row: the sidebar FavRow's lightweight version (no context menu here, no drag;
 * one click opens). Icons match the sidebar set: web pages use the site icon, other types use the
 * type icon — the same thing looks the same everywhere.
 */
function FavoriteRow({ item, title, onOpen }: { item: FavoriteItem; title: string; onOpen?: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={item.kind === 'web' ? item.url : item.kind === 'local' ? item.path : title}
      className="flex w-full items-center gap-1.5 rounded-md py-1 pl-1.5 pr-1.5 text-left transition hover:bg-line/40"
    >
      {item.kind === 'web' ? (
        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
          <WebTabTypeIcon favicon={item.icon} size={13} />
        </span>
      ) : (
        <DocTypeIcon kind={item.kind} size={13} />
      )}
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{title}</span>
    </button>
  )
}
