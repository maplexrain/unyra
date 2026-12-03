/**
 * 页签栏最左边那颗**形态切换**按钮（用户 2026-12-02 引入，2026-12-03 重做图标与动画）。
 *
 * 它改的是「这条栏落在哪」：顶栏形态（页签条悬在文档区上方）⇄ 副栏形态（页签条连同正文
 * 收进右列，左列留给聊天）。按钮**始终占位**——不在智能体页时只变禁用，不抽槽，避免
 * 每次切页签栏首整排页签左右跳一格（用户 2026-12-03 的明确要求）。
 *
 * 图标是**动作导向**（不是状态导向）：
 * - 现在在顶栏形态 → 画「右下角箭头 + 右侧竖线」：提示按下去这条栏会往右下收进副栏；
 * - 现在在副栏形态 → 画「左上角箭头 + 顶侧横线」：提示按下去这条栏会回到顶部。
 * 两枚字形常驻 DOM、靠透明度与位移/旋转交叉淡入（`.pane-toggle-glyph`），切换时像仪表
 * 指示灯换挡，配一圈很淡的脉冲光；不引入第二套动画库，纯 CSS transition。
 *
 * 切到副栏形态时右列看哪一枚，按这个顺序挑：
 * 1. 上次在副栏里看的那枚还在（`agentPane.tabId`）——「收起来再拉开」原样续上；
 * 2. 最近看过的那枚文档页签（见 learn/resident 的 readRecentTabs）；
 * 3. 这一格的第一枚文档页签；
 * 4. 一枚都没有 —— 开一张空白页塞进副栏（它自己画「打开文件 / 新建目标」那几颗入口）。
 */
import type { ReactNode } from 'react'
import { groupOf } from '../../../learn/groups'
import { readRecentTabs } from '../../../learn/resident'
import { t } from '../../../i18n'
import { holdLayout, releaseLayout } from '../../../lib/layoutHold'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { closeAgentPane, getAgentPane, isPaneTab, openAgentPane, paneFallbackTabId } from './agentPane'
import { openIntoSidePane } from './openIntoSidePane'

/** 形态切换的几何动画 0.26s：这段里尺寸每帧都在变，测量先跳过（留 80ms 余量） */
const MORPH_HOLD_MS = 340

/**
 * 画这颗按钮。`on` = 现在的形态（true 已是分栏），`enabled` = 这一页能不能切（不是智能体页就禁用）。
 * `chatTabId` 只在真点下去时用（挑副栏落点要用它开空白页）。
 */
export function renderPaneToggle(
  ctx: GroupBodyCtx,
  args: { on: boolean; chatTabId: string | null; enabled: boolean },
): ReactNode {
  const { on, chatTabId, enabled } = args
  // 只在这条栏上真画得出来的那批里挑（别的目标留下的页签藏着，挑中它等于开了个看不见的页签）
  const tabs = (groupOf(ctx.docs, ctx.groupId)?.tabs ?? []).filter((tab) => ctx.shownTabIds.has(tab.id))
  const paneTabs = tabs.filter((tab) => isPaneTab(tab.ref))

  const toggle = (): void => {
    if (!enabled) return
    /*
     * 开合这一下两列宽度每帧都在变（见 workspace.css 的常驻 transition）：
     * 聊天列的 ResizeObserver 会每帧跑一趟全页测量，量到的还都是中间帧。
     * 挂一次「先别量」的门，等动画走完再放；与拖宽各挂各的（门是计数的）。
     */
    holdLayout()
    window.setTimeout(releaseLayout, MORPH_HOLD_MS)
    if (getAgentPane().open) {
      closeAgentPane()
      return
    }
    const kept = getAgentPane().tabId
    const pick =
      (kept && paneTabs.some((tab) => tab.id === kept) ? kept : null) ??
      paneFallbackTabId(tabs, readRecentTabs())
    if (pick) {
      openAgentPane(pick)
      return
    }
    if (!chatTabId) return
    openIntoSidePane(
      { getLatest: ctx.getLatest, set: ctx.set },
      { groupId: ctx.groupId, chatTabId, open: () => ctx.openBlankTab() },
    )
  }

  const label = !enabled
    ? t('切到智能体页后才能切换页签栏形态')
    : on
      ? t('切换为顶栏形态')
      : t('切换到副栏形态')
  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        onClick={toggle}
        disabled={!enabled}
        aria-pressed={on}
        title={label}
        aria-label={label}
        data-pane-toggle={on ? 'pane' : 'top'}
        className={
          'pane-toggle relative flex size-7 shrink-0 items-center justify-center rounded-md ' +
          (enabled
            ? on
              ? 'cursor-pointer bg-seal/10 text-seal-deep hover:bg-seal/15'
              : 'cursor-pointer text-ink-faint hover:bg-ink/6 hover:text-ink-strong'
            : 'cursor-not-allowed text-ink-faint/45')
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
