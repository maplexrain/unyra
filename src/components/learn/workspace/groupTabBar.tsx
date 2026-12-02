/**
 * 文档区的**页签条**——全应用**同时只有一条**（用户 2026-12-02 口径：不要顶栏一条、
 * 副栏再来一条）。它按形态换落点，落到哪就跟着哪：
 *
 * - **顶栏形态**：停在顶栏中段（portal，见 GroupBody 的 topTabsSlot）。激活就是这一格
 *   的激活页签；设置与智能体被分离出这条栏（它们按页签的样子排在这条栏**最前面**，
 *   见 workspace/AppPageEntries），所以文档页签这一批要过滤，激活页签不在这批里时
 *   **不给任何一枚点亮**（否则高亮条会停在无关文档上）。
 * - **副栏形态**：整条**搬进**副栏顶部（右列最上面那条），顶栏中段空着。点亮的是
 *   **副栏自己的**激活页签（见 workspace/agentPane），与全局激活分离——左列聊天是全局激活。
 *
 * 两种形态画的是同一个 <TabBar>（同一套右键菜单、拖拽落点、滚动与高亮），
 * 只是落点与「点亮哪一枚」不同。抽成独立文件是因为这一条有二十来个 props 全从
 * GroupBodyCtx 现取；写两遍必然有一处忘了改（比如漏了 web 页签的活标题）。
 */
import type { ReactNode } from 'react'
import type { LearnTab, TabRef } from '../../../learn/types'
import { tabKey, tabTitle } from '../../../learn/tabs'
import { groupOf, promoteActivityTab } from '../../../learn/groups'
import { getNode } from '../../../learn/v4/selectors'
import { isWeb } from '../../../lib/native'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { AppPageEntries, type AppPageKind } from './AppPageEntries'
import TabBar from '../TabBar'

export interface GroupTabBarArgs {
  /** 栏上要画哪几批页签（两种形态都传过滤后的那一批） */
  tabs: LearnTab[]
  /** 点亮的页签；null = 一枚都不亮 */
  activeId: string | null
  /** 点某一枚：顶栏形态走全局激活，副栏形态走副栏自己的激活 */
  onActivate: (id: string) => void
  /**
   * 栏首那两颗应用页（设置 / 智能体）点亮哪一颗：
   * 顶栏形态读全局激活；副栏形态传 null（点亮的是副栏自己那枚，与它们无关）。
   */
  appActive: AppPageKind | null
  onOpenSettings: () => void
  onOpenAgentTeam: () => void
  /** 是否可交互（非焦点格只画不接） */
  focused: boolean
}

/**
 * 顶栏形态的栏上范围：**去掉设置与智能体**。
 *
 * 这两页是应用级页面，走了栏首那两颗「长得像页签的入口」（见 workspace/AppPageEntries）。
 * 它们跟着文档页签一起滚动、被右键「全部关闭」扫到、被拖来拖去，本身就是错位。
 */
export function stripAppPages(tabs: LearnTab[]): LearnTab[] {
  return tabs.filter((t) => t.ref.kind !== 'settings' && t.ref.kind !== 'agentTeam')
}

/** 顶栏形态的激活：正显示设置/智能体时栏上没有任何一枚该亮（见 stripAppPages） */
export function stripActiveId(tabs: LearnTab[], activeId: string | null): string | null {
  return activeId && tabs.some((t) => t.id === activeId) ? activeId : null
}

export function renderGroupTabBar(
  ctx: GroupBodyCtx,
  { tabs, activeId, onActivate, appActive, onOpenSettings, onOpenAgentTeam, focused }: GroupTabBarArgs,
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
      // 栏首那两颗应用页：设置 / 智能体（长得像页签，排在最前面）
      leading={
        <AppPageEntries
          active={appActive}
          onOpenSettings={onOpenSettings}
          onOpenAgentTeam={onOpenAgentTeam}
        />
      }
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
      // 页签拖进对话输入框时交给它的那份信息（路径信息在这里算，TabBar 不认得 store）
      docPayloadOf={tabDocPayload}
      // web 页签的活标题/站点图标（加载完才有，见 WebTabMeta）
      webMetaOf={(tab) => (tab.ref.kind === 'web' ? webMeta[tab.id] : undefined)}
      // 右键菜单的收藏/取消收藏（见 learn/favorites）
      favoriteOf={isTabFavorite}
      onToggleFavorite={toggleTabFavorite}
      onTogglePin={(tab) => toggleTabPin(groupId, tab)}
      // 资源管理器/外部拖进来的引用落在这一格的页签栏上：还原成页签开在这一格里
      onDropChip={openChipInGroup(groupId)}
      focused={focused}
      // 栏上空白处的右键菜单要开新网页页签（见 TabBar 的 BarMenu）；WebUI 模式下不提供
      onOpenWebTab={isWeb() ? undefined : () => openWebTab('')}
      // 「新页签」就长在最后一枚页签后面（原先在顶栏，见 TabBar 的 onNewTab）
      onNewTab={() => openBlankTab()}
      store={store}
    />
  )
}
