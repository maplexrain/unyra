/**
 * **副栏形态**：智能体页（聊天）里长出来的那半块文档区（用户 2026-12-02 定的口径）。
 *
 * 它不是一个新容器，也不是第二套页签：副栏里看到的就是文档区那批页签中的一枚正文，
 * 副栏顶部那条页签条与顶栏那条是同一个组件（见 workspace/groupTabBar）。
 *
 * 两条**激活**口径不一样，别混：
 * - **顶栏形态**：全局只有一个激活页签（`docArea` 里那一枚）。设置与智能体虽然被
 *   分离出页签条（它们走顶栏两颗入口），但按下态读的仍是这一个激活页签；
 * - **副栏形态**：副栏有自己的激活（`tabId`），全局激活停在智能体页不动——否则
 *   右列一换文档，左列聊天就被顶掉了。所以「切到别的页签副栏就关」是结构性的：
 *   全局激活一旦离开智能体页，副栏依附的宿主就没了（收口在 GroupBodyHost）。
 *
 * 为什么是模块级信号而不是 React state：`renderGroupBody` 是零 hook 的纯函数
 * （见 GroupBody 顶部说明），只有接线层 `GroupBodyHost` 能挂 hook，它订阅这里
 * 再塞进 ctx。
 */

import type { LearnTab, TabRef } from '../../../learn/types'

export type AgentPaneState = {
  /** 副栏开着没有 */
  open: boolean
  /** 副栏占文档区宽度的百分比 */
  pct: number
  /** 副栏自己的激活页签（与全局激活分离；null = 还没选正文） */
  tabId: string | null
}

/** 默认占文档区 46%：再宽左边聊天就只剩一条缝 */
export const AGENT_PANE_DEFAULT_PCT = 46
/** 下限：正文列至少要留得下两百来像素 */
export const AGENT_PANE_MIN_PCT = 26
/** 上限：左边聊天至少留 28%（聊天列自己会在 800px 内居中） */
export const AGENT_PANE_MAX_PCT = 72

const INITIAL: AgentPaneState = { open: false, pct: AGENT_PANE_DEFAULT_PCT, tabId: null }

let state: AgentPaneState = INITIAL
const subs = new Set<() => void>()

function emit(): void {
  for (const fn of subs) fn()
}

/** 拖动时传的是浮点数：取一位小数，免得上下限附近出现 25.999999 这类值 */
export function clampAgentPanePct(pct: number): number {
  if (!Number.isFinite(pct)) return AGENT_PANE_DEFAULT_PCT
  const clamped = Math.min(AGENT_PANE_MAX_PCT, Math.max(AGENT_PANE_MIN_PCT, pct))
  return Math.round(clamped * 10) / 10
}

export function getAgentPane(): AgentPaneState {
  return state
}

export function subscribeAgentPane(fn: () => void): () => void {
  subs.add(fn)
  return () => subs.delete(fn)
}

/**
 * 改状态：值没变就返回（快照身份稳定，订阅方不会白重渲染一次）。
 * `pct` 一律走 clamp；`tabId` 传 undefined = 不动，传 null = 清掉正文。
 */
export function setAgentPane(patch: Partial<AgentPaneState>): void {
  const next: AgentPaneState = {
    open: patch.open ?? state.open,
    pct: patch.pct === undefined ? state.pct : clampAgentPanePct(patch.pct),
    tabId: patch.tabId === undefined ? state.tabId : patch.tabId,
  }
  if (next.open === state.open && next.pct === state.pct && next.tabId === state.tabId) return
  state = next
  emit()
}

/** 打开副栏并把某一枚页签放到正文里（点交付项就走这里）；已经开着就只换正文 */
export function openAgentPane(tabId: string | null): void {
  setAgentPane({ open: true, tabId })
}

/** 副栏里切页签：只换副栏自己的激活，全局激活不动 */
export function setAgentPaneTab(tabId: string | null): void {
  setAgentPane({ tabId })
}

/** 收起副栏：只还原排布，页签一个都不关；下次拉开还从这一枚继续 */
export function closeAgentPane(): void {
  setAgentPane({ open: false })
}

export function setAgentPanePct(pct: number): void {
  setAgentPane({ pct })
}

/* ---------- 拖动中的「实时宽度」：不走 store，也不怕别处重渲染 ---------- */

/**
 * 拖宽条按下的这段时间里，真实宽度只存在这里（用户 2026-12-03 的卡顿反馈）。
 *
 * 为什么不能只改 DOM 变量：拖到一半时别处（流式消息、页签变化…）一旦让
 * `GroupBodyHost` 重渲染，React 会用 store 里的旧 pct 重写 style，宽度当场弹回去。
 * 所以把实时值也放进模块级：渲染时读 `effectiveAgentPanePct()` 就永远拿到手上这一份，
 * 松手再提交给 store（唯一一次 emit，也就是唯一一次整树重渲染）。
 */
let livePct: number | null = null

/** 拖动中每帧写一次（只改内存，不 emit） */
export function setAgentPaneLivePct(pct: number | null): void {
  livePct = pct === null ? null : clampAgentPanePct(pct)
}

/** 渲染用的宽度：拖动中取实时值，否则取 store */
export function effectiveAgentPanePct(): number {
  return livePct ?? state.pct
}

/* ---------- 「栏上还剩哪些页签」：收栏与换签的判据 ---------- */

/**
 * 这条栏上会出现的那几种页签。
 *
 * 设置、智能体与释义（原知识库）是**应用页**，走顶栏常驻入口，不进页签条
 * （见 groupTabBar 的 stripAppPages）——所以它们既不算「副栏还有东西可看」，
 * 也不该被挑进副栏。释义曾经漏在这里，结果点顶栏「释义」时它被塞进智能体副栏。
 */
export function isPaneTab(ref: TabRef): boolean {
  return ref.kind !== 'settings' && ref.kind !== 'agentTeam' && ref.kind !== 'knowledge'
}

/**
 * 副栏那一枚被关掉之后该换到哪一枚：**最近看过的那一枚优先**，其次栏上第一枚；
 * 一枚都不剩返回 null —— 那才是「最后一个页签关了」，可以收栏（见 GroupBodyHost 不变量 2）。
 */
export function paneFallbackTabId(
  tabs: readonly LearnTab[],
  recent: readonly string[],
): string | null {
  const paneTabs = tabs.filter((t) => isPaneTab(t.ref))
  if (!paneTabs.length) return null
  return paneTabs.find((t) => recent.includes(t.id))?.id ?? paneTabs[0].id
}
