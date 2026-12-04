/**
 * 页签栏最左边那颗**形态切换**按钮（用户 2026-12-02 引入，2026-12-03 重做图标与动画）。
 *
 * 它改的是「这条栏落在哪」：顶栏形态（页签条悬在文档区上方）⇄ 副栏形态（页签条连同正文
 * 收进右列，左列留给聊天）。按钮**任何页面都常驻且可点**（用户 2026-12-04 改口径：
 * 非智能体页也不再禁用；点下去先切到当前目标的智能体页，随即拉开副栏）。它在两种形态
 * 里都常驻占位，不抽槽，避免每次切页签栏首整排页签左右跳一格。
 *
 * 图标是**动作导向**（不是状态导向）：
 * - 现在在顶栏形态 → 画「右下角箭头 + 右侧竖线」：提示按下去这条栏会往右下收进副栏；
 * - 现在在副栏形态 → 画「左上角箭头 + 顶侧横线」：提示按下去这条栏会回到顶部。
 * 两枚字形常驻 DOM、靠透明度与位移/旋转交叉淡入（`.pane-toggle-glyph`），切换时像仪表
 * 指示灯换挡，配一圈很淡的脉冲光；不引入第二套动画库，纯 CSS transition。
 *
 * 切到副栏形态时右列看哪一枚，按这个顺序挑：
 * 1. 当前正在看的那枚文档页签（从文档页点按钮时，原页就留在右列）；
 * 2. 上次在副栏里看的那枚还在（`agentPane.tabId`）——「收起来再拉开」原样续上；
 * 3. 最近看过的那枚文档页签（见 learn/resident 的 readRecentTabs）；
 * 4. 这一格的第一枚文档页签；
 * 5. 一枚都没有 —— 开一张空白页塞进副栏（它自己画「打开文件 / 新建目标」那几颗入口）。
 *
 * 切回顶栏时不再只换排布：副栏当前那枚正文会**变成全局激活页签**（用户 2026-12-04：
 * 「默认切换到打开的 tab」），于是顶栏那条栏落回去时点亮的正是刚才在右列看的那一枚。
 */
import type { ReactNode } from 'react'
import { PanelRightClose } from 'lucide-react'
import { groupOf } from '../../../learn/groups'
import { readRecentTabs } from '../../../learn/resident'
import { t } from '../../../i18n'
import { holdLayout, releaseLayout } from '../../../lib/layoutHold'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { getAgentPane, isPaneTab, openAgentPane, paneFallbackTabId } from './agentPane'
import { agentTeamTabIdFor } from './agentTeamTarget'
import { openIntoSidePane } from './openIntoSidePane'
import { closePaneToTab } from './paneClose'
import { beginTabBarMorph, cancelTabBarMorph } from './tabBarMorph'

/** 形态切换的几何动画 0.26s：这段里尺寸每帧都在变，测量先跳过（留 80ms 余量） */
const MORPH_HOLD_MS = 340

/**
 * 画这颗按钮。`on` = 现在的形态（true 已是分栏），`enabled` = 这一格能不能接收点击
 * （非焦点格不接；**不再按「是不是智能体页」禁用**）。
 */
export function renderPaneToggle(
  ctx: GroupBodyCtx,
  args: { on: boolean; enabled: boolean },
): ReactNode {
  const { on, enabled } = args
  // 只在这条栏上真画得出来的那批里挑（别的目标留下的页签藏着，挑中它等于开了个看不见的页签）
  const tabs = (groupOf(ctx.docs, ctx.groupId)?.tabs ?? []).filter((tab) => ctx.shownTabIds.has(tab.id))
  const paneTabs = tabs.filter((tab) => isPaneTab(tab.ref))

  /** 当前目标的智能体页；没有就开一枚（openTab 会顺手把它激活） */
  const ensureChatTab = (): string | null => {
    const before = ctx.getLatest()
    const group = groupOf(before.docArea, ctx.groupId)
    const existing = agentTeamTabIdFor(group?.tabs, before.activeGoalId)
    if (existing) return existing
    ctx.openTab({ kind: 'agentTeam' })
    const after = ctx.getLatest()
    return agentTeamTabIdFor(groupOf(after.docArea, ctx.groupId)?.tabs, after.activeGoalId)
  }

  const toggle = (): void => {
    if (!enabled) return
    // 先量旧栏：等状态改完、新落点挂上，TabBar 才拿得到这段旧矩形做 FLIP
    beginTabBarMorph()
    /*
     * 开合这一下两列宽度每帧都在变（见 workspace.css 的常驻 transition）：
     * 聊天列的 ResizeObserver 会每帧跑一趟全页测量，量到的还都是中间帧。
     * 挂一次「先别量」的门，等动画走完再放；与拖宽各挂各的（门是计数的）。
     */
    holdLayout()
    /** 真改了形态才排释放；提前返回时立刻还门，别把计数留在半空 */
    const releaseSoon = () => window.setTimeout(releaseLayout, MORPH_HOLD_MS)

    if (getAgentPane().open) {
      /*
       * 收回顶栏时**不是只换排布**（用户 2026-12-04）：副栏当前正文要变成全局激活页签，
       * 这样栏落回顶栏后点亮的正是刚才在右列看的那一枚，而不是让用户再点一次。
       * 收口统一在 paneClose（另一颗「收起副栏」走的是它的 closePaneStaying，不换激活）。
       * 那一枚已被关掉（状态异常）就只收栏，别把激活指到一个不存在的页签。
       */
      const allTabs = groupOf(ctx.getLatest().docArea, ctx.groupId)?.tabs ?? []
      closePaneToTab((tabId) => {
        if (allTabs.some((tab) => tab.id === tabId)) ctx.activateTab(tabId)
      })
      releaseSoon()
      return
    }

    const current = ctx.activeTab
    const kept = getAgentPane().tabId
    const pick =
      (current && isPaneTab(current.ref) ? current.id : null) ??
      (kept && paneTabs.some((tab) => tab.id === kept) ? kept : null) ??
      paneFallbackTabId(tabs, readRecentTabs())

    const chatTabId = ensureChatTab()
    if (!chatTabId) {
      cancelTabBarMorph()
      releaseLayout()
      return
    }
    // 智能体页先成为全局激活，副栏才有宿主；否则 GroupBodyHost 会把刚开的栏又收掉
    ctx.activateTab(chatTabId)
    if (pick) {
      openAgentPane(pick)
      releaseSoon()
      return
    }
    openIntoSidePane(
      { getLatest: ctx.getLatest, set: ctx.set },
      { groupId: ctx.groupId, chatTabId, open: () => ctx.openBlankTab() },
    )
    releaseSoon()
  }

  const label = !enabled
    ? t('当前格不可切换页签栏形态')
    : on
      ? t('切换为顶栏形态')
      : t('切换到副栏形态')
  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        onClick={toggle}
        aria-pressed={on}
        title={label}
        aria-label={label}
        data-pane-toggle={on ? 'pane' : 'top'}
        className={
          'pane-toggle relative flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md ' +
          (on ? 'bg-seal/10 text-seal-deep hover:bg-seal/15' : 'text-ink-faint hover:bg-ink/6 hover:text-ink-strong')
        }
      >
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
          {/* 字形 A：右下角箭头 + 右侧竖线（按下去 = 收进副栏） */}
          <g
            className="pane-toggle-glyph"
            style={{
              opacity: on ? 0 : 1,
              transform: on ? 'translate(-1.5px, -1.5px) scale(0.82)' : 'none',
            }}
          >
            <path d="M13.4 2.7 V13.3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            <path d="M3.1 7.9 L10.4 12.1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            <path d="M6.9 12.6 H11 V8.7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
          </g>
          {/* 字形 B：左上角箭头 + 顶侧横线（按下去 = 回到顶栏） */}
          <g
            className="pane-toggle-glyph"
            style={{
              opacity: on ? 1 : 0,
              transform: on ? 'none' : 'translate(1.5px, 1.5px) scale(0.82)',
            }}
          >
            <path d="M2.6 2.7 H13.3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            <path d="M12.9 8.1 L5.6 3.9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            <path d="M9.1 3.4 H5 V7.3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
          </g>
        </svg>
        {/* 换挡时的脉冲：只在可点时出现，禁用态不闪（避免误以为能点） */}
        {enabled && <span className="pane-toggle-pulse" aria-hidden="true" />}
      </button>
    </div>
  )
}

/**
 * 栏首第二枚按钮：**收起副栏**（副栏形态才有，紧跟在形态切换按钮右边）。
 *
 * 与形态切换按钮**职责不同**（用户 2026-12-04 明确区分，别再把两颗并成一颗）：
 * - 形态切换：收起副栏 **并跳到正在打开的那枚页签**（栏落回顶栏后点亮它）；
 * - 收起副栏：收起副栏 **但人仍停在智能体页**，页签保持原样。
 *
 * 所以这里只接 `onClose`（由 GroupBody 接 `closePaneStaying`），不在这里决定激活谁。
 */
export function renderPaneClose(args: { enabled: boolean; onClose: () => void }): ReactNode {
  const { enabled, onClose } = args
  const label = enabled ? t('收起副栏') : t('当前格不可收起副栏')
  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => {
          if (enabled) onClose()
        }}
        title={label}
        aria-label={t('收起副栏')}
        data-pane-close=""
        className={
          'flex size-7 shrink-0 items-center justify-center rounded-md text-ink-faint transition ' +
          (enabled ? 'cursor-pointer hover:bg-ink/6 hover:text-ink-strong' : 'cursor-default opacity-40')
        }
      >
        <PanelRightClose size={15} />
      </button>
    </div>
  )
}
