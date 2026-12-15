/**
 * The document area's **tab strip** — the app has **only one at a time** (user 2026-12-02
 * convention: not one strip in the top bar and another in the side pane). It changes landing
 * by shape, following wherever it lands:
 *
 * - **Top-bar shape**: rests in the middle of the top bar (portal, see GroupBody's
 *   topTabsSlot). Active is this pane's active tab; settings and agent pages are separated
 *   out of this strip, **leaving only document tabs** (the two leading app entries outside
 *   this strip, see workspace/AppPageEntries), so when the active tab is not in this batch
 *   **none lights up** (otherwise the highlight bar rests on an unrelated document).
 * - **Side-pane shape**: the whole strip **moves into** the side pane top (topmost
 *   right-column strip), leaving only the two app entries in the middle of the top bar. What
 *   lights up is the **side pane's own** active tab (see workspace/agentPane), separate
 *   from global activation — the left-column chat is the global activation.
 *
 * Both shapes render the same <TabBar> (same context menu, drop target, scroll, and
 * highlight); only the landing and 'which lights up' differ. Split into a standalone file
 * because this strip has around twenty props all read live from GroupBodyCtx; writing it
 * twice would sooner or later leave one place forgotten (e.g. the web tab's live title).
 */
import type { ReactNode } from 'react'
import type { LearnTab, TabRef } from '../../../learn/types'
import { tabKey, tabTitle } from '../../../learn/tabs'
import { groupOf, promoteActivityTab } from '../../../learn/groups'
import { getNode } from '../../../learn/v4/selectors'
import { wsRelOfTab } from '../../../learn/workspace'
import { isWeb } from '../../../lib/native'
import { revealLocalFile } from '../../../lib/localFiles'
import { revealPath, userAbsPath } from '../../../lib/storage'
import { tabRevealTarget } from '../tabbar/tabReveal'
import { t } from '../../../i18n'
import type { GroupBodyCtx } from './GroupBodyCtx'
import TabBar from '../TabBar'

export interface GroupTabBarArgs {
  /** Which batches of tabs to draw on the bar (filtered batch passed for both shapes) */
  tabs: LearnTab[]
  /** The lit tab; null = none lit */
  activeId: string | null
  /** Click a tab: top-bar shape goes through global activation, side-pane shape through the side pane's own activation */
  onActivate: (id: string) => void
  /** Whether interactive (non-focused panes render but do not accept) */
  focused: boolean
  /** Left-edge flush: used by the side-pane top strip (see the flush note in TabBar / TabStrip) */
  flush?: boolean
  /** Leading 'toggle shape' button (see workspace/PaneToggle); not rendered when absent */
  leading?: ReactNode
  /** Second leading 'collapse side pane' (side-pane shape only, after the leading button, see renderPaneClose in PaneToggle) */
  afterLeading?: ReactNode
}

/**
 * Bar scope: **exclude settings, agent, and knowledge base**.
 *
 * These are app-level pages that use the leading entries 'looking like tabs' (see
 * workspace/AppPageEntries).
 */
export function stripAppPages(tabs: LearnTab[]): LearnTab[] {
  return tabs.filter((t) => t.ref.kind !== 'settings' && t.ref.kind !== 'agentTeam' && t.ref.kind !== 'knowledge')
}

/** Bar activation: when showing settings/agent/knowledge base, no tab on the bar should light up (see stripAppPages) */
export function stripActiveId(tabs: LearnTab[], activeId: string | null): string | null {
  return activeId && tabs.some((t) => t.id === activeId) ? activeId : null
}

export function renderGroupTabBar(
  ctx: GroupBodyCtx,
  { tabs, activeId, onActivate, focused, flush, leading, afterLeading }: GroupTabBarArgs,
): ReactNode {
  const {
    groupId,
    store,
    getLatest,
    set,
    closeTab,
    reorderTabList,
    unsavedIds,
    tabTrails,
    tabDocPayload,
    webMeta,
    isTabFavorite,
    toggleTabFavorite,
    toggleTabPin,
    openChipInGroup,
    openWebTab,
    openBlankTab,
    examTabTitle,
    makeWebNode,
    makeFileNode,
    onToast,
  } = ctx
  const titleOf = (ref: TabRef): string =>
    tabTitle(
      ref,
      (id) => getNode(store, id)?.title,
      examTabTitle,
      (vid) => getNode(store, vid)?.title ?? store.videos?.find((v) => v.id === vid)?.title,
    )
  return (
    <TabBar
      tabs={tabs}
      paneTotal={groupOf(ctx.docs, groupId)?.tabs.length}
      activeId={activeId}
      titleOf={titleOf}
      trailOf={(ref) => tabTrails[tabKey(ref)] ?? ''}
      onActivate={onActivate}
      onPromoteActivity={(id) => {
        const latest = getLatest()
        set({ ...latest, docArea: promoteActivityTab(latest.docArea, id) })
      }}
      onClose={(id, mode, opts) => closeTab(groupId, id, mode, opts)}
      onReorder={(ids) => reorderTabList(groupId, ids)}
      unsaved={unsavedIds}
      // Info handed to it when a tab is dragged into the chat input (path info computed here; TabBar does not know the store)
      docPayloadOf={tabDocPayload}
      // Live title / site icon for web tabs (available after load, see WebTabMeta)
      webMetaOf={(tab) => (tab.ref.kind === 'web' ? webMeta[tab.id] : undefined)}
      // Context menu favorite / unfavorite (see learn/favorites)
      favoriteOf={isTabFavorite}
      onToggleFavorite={toggleTabFavorite}
      onTogglePin={(tab) => toggleTabPin(groupId, tab)}
      // Context 'create node': web page becomes a web card, external file becomes a local file card.
      // Card name prefers the page's real title (available after load); falling back to the bar one if unavailable (tabTitle falls back to domain/filename)
      onMakeNode={(tab) => {
        const title = (webMeta[tab.id]?.title || titleOf(tab.ref)).trim()
        if (tab.ref.kind === 'web') makeWebNode(tab, title)
        else if (tab.ref.kind === 'local') {
          // Already a file-node tab: do not copy a second one or grow a second card
          if (tab.ref.fileNodeId) {
            onToast(t('这枚页签已经是文件节点'))
            return
          }
          void makeFileNode(tab.ref.path, title, undefined, { tabId: tab.id, groupId })
        } else if (tab.ref.kind === 'ws') {
          // Workspace file (goal is a workspace in the node directory): becoming a file card is the same
          // 'copy into goal files + create a local file node', except the original path must be derived to an absolute path on the fly
          const rel = wsRelOfTab(store, tab.ref)
          const abs = rel ? userAbsPath(rel) : null
          if (!abs) {
            onToast(t('这个文件所在的节点已经不在了'))
            return
          }
          void makeFileNode(abs, title, undefined, { tabId: tab.id, groupId })
        }
      }}
      // Context 'open in explorer': local uses absolute path, ws uses workspace-relative path;
      // Derived pages like teaching docs / classroom / notes have no standalone file; tabRevealTarget returns null, so they do not appear in the menu.
      onReveal={(tab) => {
        const target = tabRevealTarget(tab, store)
        if (!target) return
        void (async () => {
          try {
            const ok =
              target.kind === 'local'
                ? await revealLocalFile(target.path)
                : await revealPath(target.rel)
            if (!ok) onToast(t('没能在资源管理器中定位这份文件'))
          } catch {
            onToast(t('没能在资源管理器中定位这份文件'))
          }
        })()
      }}
      // References dragged in from explorer/outside land on this pane's tab strip: restored as a tab opened in this pane
      onDropChip={openChipInGroup(groupId)}
      focused={focused}
      flush={flush}
      layout={flush ? 'pane' : 'top'}
      leading={leading}
      afterLeading={afterLeading}
      // Context menu on empty bar space opens a new web tab (see BarMenu in TabBar); not offered in WebUI mode
      onOpenWebTab={isWeb() ? undefined : () => openWebTab('')}
      // 'New tab' appears after the last tab (formerly in the top bar, see onNewTab in TabBar)
      onNewTab={() => openBlankTab()}
      store={store}
    />
  )
}
