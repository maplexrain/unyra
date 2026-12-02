/**
 * 页签栏最左边那颗**形态切换**按钮（用户 2026-12-02）：顶栏形态 ⇄ 副栏形态，一次点击来回切。
 *
 * 它只在全局激活停在智能体页时出现：副栏是**长在智能体页里**的一栏（见 workspace/agentPane），
 * 别的页上根本没有可切的两态。**别的页上一律不画，也不留那 28px 的槽**——一颗既看不见又
 * 点不动的按钮占着栏首，只会把后面的页签整体往右顶一格（见 GroupBody 的 leading 条件）。
 *
 * 切到副栏形态时右列看哪一枚，按这个顺序挑：
 * 1. 上次在副栏里看的那枚还在（`agentPane.tabId`）——「收起来再拉开」原样续上；
 * 2. 最近看过的那枚文档页签（见 learn/resident 的 readRecentTabs）；
 * 3. 这一格的第一枚文档页签；
 * 4. 一枚都没有 —— 开一张空白页塞进副栏（它自己画「打开文件 / 新建目标」那几颗入口），
 *    这一段与聊天里点交付项走同一个 openIntoSidePane（开页签、还原全局激活、拉开副栏）。
 *
 * 为什么按钮画在**栏里**而不是顶栏右边：它改的是「这条栏落在哪」，跟栏是一件事；
 * 放在这儿，两种形态下都在同一只手里（副栏形态时它就贴在副栏页签条的最左边）。
 */
import type { ReactNode } from 'react'
import { groupOf } from '../../../learn/groups'
import { readRecentTabs } from '../../../learn/resident'
import { t } from '../../../i18n'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { closeAgentPane, getAgentPane, isPaneTab, openAgentPane, paneFallbackTabId } from './agentPane'
import { openIntoSidePane } from './openIntoSidePane'

/**
 * 画这颗按钮（不给就是 null，表示这一格/这一页不画）。
 *
 * `on` 是**现在的形态**：true = 已经分栏（点它收起来），false = 顶栏形态（点它拉开）。
 */
export function renderPaneToggle(
  ctx: GroupBodyCtx,
  args: { on: boolean; chatTabId: string },
): ReactNode {
  const { on, chatTabId } = args
  // 只在这条栏上真画得出来的那批里挑（别的目标留下的页签藏着，挑中它等于开了个看不见的页签）
  const tabs = (groupOf(ctx.docs, ctx.groupId)?.tabs ?? []).filter((tab) => ctx.shownTabIds.has(tab.id))
  const paneTabs = tabs.filter((tab) => isPaneTab(tab.ref))

  const toggle = (): void => {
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
    openIntoSidePane(
      { getLatest: ctx.getLatest, set: ctx.set },
      { groupId: ctx.groupId, chatTabId, open: () => ctx.openBlankTab() },
    )
  }

  const label = on ? t('切换为顶栏形态') : t('切换到副栏形态')
  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        onClick={toggle}
        aria-pressed={on}
        title={label}
        aria-label={label}
        className={
          'flex size-7 cursor-pointer items-center justify-center rounded-md transition ' +
          (on
            ? 'bg-seal/10 text-seal-deep'
            : 'text-ink-faint hover:bg-ink/6 hover:text-ink-strong')
        }
      >
        {/*
          图标直接画「这条栏现在在哪」（用户 2026-12-02 说不符合）：
          - 顶栏形态：外框是文档区，顶上一条横带 = 页签栏停在顶部；
          - 副栏形态：横带改画成右侧一条竖带 = 页签栏连同正文被副栏收进右列。
          两种形态共用同一个外框，切换时只有那条带子换方向，一眼能对上眼前的样子。
        */}
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
          <rect
            x="1.6"
            y="3.3"
            width="12.8"
            height="9.4"
            rx="2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
          />
          {on ? (
            <rect x="9.55" y="3.95" width="4.2" height="8.1" rx="1.3" fill="currentColor" fillOpacity={0.9} />
          ) : (
            <rect x="2.25" y="3.95" width="11.5" height="2.9" rx="1.2" fill="currentColor" fillOpacity={0.28} />
          )}
        </svg>
      </button>
    </div>
  )
}
