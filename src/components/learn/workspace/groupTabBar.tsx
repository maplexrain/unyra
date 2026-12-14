/**
 * 文档区的**页签条**——全应用**同时只有一条**（用户 2026-12-02 口径：不要顶栏一条、
 * 副栏再来一条）。它按形态换落点，落到哪就跟着哪：
 *
 * - **顶栏形态**：停在顶栏中段（portal，见 GroupBody 的 topTabsSlot）。激活就是这一格
 *   的激活页签；设置与智能体被分离出这条栏，**只剩文档页签**（那条栏之外的栏首两颗
 *   应用入口见 workspace/AppPageEntries），所以激活页签不在这批里时**不给任何一枚点亮**
 *   （否则高亮条会停在无关文档上）。
 * - **副栏形态**：整条**搬进**副栏顶部（右列最上面那条），顶栏中段只留那两颗应用入口。
 *   点亮的是**副栏自己的**激活页签（见 workspace/agentPane），与全局激活分离——左列聊天是全局激活。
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
import { wsRelOfTab } from '../../../learn/workspace'
import { isWeb } from '../../../lib/native'
import { revealLocalFile } from '../../../lib/localFiles'
import { revealPath, userAbsPath } from '../../../lib/storage'
import { tabRevealTarget } from '../tabbar/tabReveal'
import { t } from '../../../i18n'
import type { GroupBodyCtx } from './GroupBodyCtx'
import TabBar from '../TabBar'

export interface GroupTabBarArgs {
  /** 栏上要画哪几批页签（两种形态都传过滤后的那一批） */
  tabs: LearnTab[]
  /** 点亮的页签；null = 一枚都不亮 */
  activeId: string | null
  /** 点某一枚：顶栏形态走全局激活，副栏形态走副栏自己的激活 */
  onActivate: (id: string) => void
  /** 是否可交互（非焦点格只画不接） */
  focused: boolean
  /** 左边缘贴齐：副栏顶部那条用（见 TabBar / TabStrip 的 flush 说明） */
  flush?: boolean
  /** 栏首那颗「切形态」按钮（见 workspace/PaneToggle）；不给就不画 */
  leading?: ReactNode
  /** 栏首第二颗「收起副栏」（只有副栏形态给，排在 leading 之后，见 PaneToggle 的 renderPaneClose） */
  afterLeading?: ReactNode
}

/**
 * 栏上范围：**去掉设置、智能体与知识库**。
 *
 * 这些是应用级页面，走了栏首那几颗「长得像页签的入口」（见 workspace/AppPageEntries）。
 */
export function stripAppPages(tabs: LearnTab[]): LearnTab[] {
  return tabs.filter((t) => t.ref.kind !== 'settings' && t.ref.kind !== 'agentTeam' && t.ref.kind !== 'knowledge')
}

/** 栏上的激活：正显示设置/智能体/知识库时栏上没有任何一枚该亮（见 stripAppPages） */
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
      // 页签拖进对话输入框时交给它的那份信息（路径信息在这里算，TabBar 不认得 store）
      docPayloadOf={tabDocPayload}
      // web 页签的活标题/站点图标（加载完才有，见 WebTabMeta）
      webMetaOf={(tab) => (tab.ref.kind === 'web' ? webMeta[tab.id] : undefined)}
      // 右键菜单的收藏/取消收藏（见 learn/favorites）
      favoriteOf={isTabFavorite}
      onToggleFavorite={toggleTabFavorite}
      onTogglePin={(tab) => toggleTabPin(groupId, tab)}
      // 右键「生成节点」：网页落成网页卡，外部文件落成本地文件卡。
      // 卡名优先用页面真标题（加载完才有），取不到才退回栏上那个（tabTitle 兜底成域名/文件名）
      onMakeNode={(tab) => {
        const title = (webMeta[tab.id]?.title || titleOf(tab.ref)).trim()
        if (tab.ref.kind === 'web') makeWebNode(tab, title)
        else if (tab.ref.kind === 'local') {
          // 已经是文件节点页签：不再复制第二份，也不长出第二张卡
          if (tab.ref.fileNodeId) {
            onToast(t('这枚页签已经是文件节点'))
            return
          }
          void makeFileNode(tab.ref.path, title, undefined, { tabId: tab.id, groupId })
        } else if (tab.ref.kind === 'ws') {
          // 工作区文件（目标是节点目录里的 workspace）：落成文件卡同样是
          // 「复制进目标 files + 建 local 文件节点」，只是原路径要现推成绝对路径
          const rel = wsRelOfTab(store, tab.ref)
          const abs = rel ? userAbsPath(rel) : null
          if (!abs) {
            onToast(t('这个文件所在的节点已经不在了'))
            return
          }
          void makeFileNode(abs, title, undefined, { tabId: tab.id, groupId })
        }
      }}
      // 右键「在资源管理器中打开」：local 走绝对路径，ws 走工作区相对路径；
      // 教学文档 / 课堂 / 笔记这类派生页面没有独立文件，tabRevealTarget 会返回 null，菜单里不出现。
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
      // 资源管理器/外部拖进来的引用落在这一格的页签栏上：还原成页签开在这一格里
      onDropChip={openChipInGroup(groupId)}
      focused={focused}
      flush={flush}
      layout={flush ? 'pane' : 'top'}
      leading={leading}
      afterLeading={afterLeading}
      // 栏上空白处的右键菜单要开新网页页签（见 TabBar 的 BarMenu）；WebUI 模式下不提供
      onOpenWebTab={isWeb() ? undefined : () => openWebTab('')}
      // 「新页签」就长在最后一枚页签后面（原先在顶栏，见 TabBar 的 onNewTab）
      onNewTab={() => openBlankTab()}
      store={store}
    />
  )
}
