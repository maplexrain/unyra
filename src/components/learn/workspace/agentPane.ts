/**
 * **副栏形态**：文档区的第二种排布（用户 2026-12-02 定的 B 口径）。
 *
 * 这里只是一个开关 + 一个宽度比例，没有内容、没有页签——内容就是文档区本来那些页签：
 *
 * - 关闭：页签栏在上（顶栏中段），正文铺满，聊天页（智能体页签）照旧铺满整块；
 * - 打开：同一个文档区变两列——左边是聊天页（不打断对话），右边自上而下是
 *   竖排页签列表 + 当前页签正文（即原来的正文，一枚页签都没搬走）。
 *
 * 所以副栏**不是容器**：关掉它只把排布还原成顶部形态，已经开着的页签一枚不少，
 * 再点它们（或再点一次交付项）又能把副栏拉开。
 *
 * 为什么是模块级信号而不是 React state：`renderGroupBody` 是零 hook 的纯函数
 * （见 GroupBody 顶部说明），只有接线层 `GroupBodyHost` 能挂 hook，它订阅这里
 * 再塞进 ctx。放在模块级也让「顺手开副栏」这件事不必穿过整条 React 树。
 */

export type AgentPaneState = {
  /** 副栏开着没有 */
  open: boolean
  /** 副栏占文档区宽度的百分比 */
  pct: number
}

/** 默认占文档区 46%：再宽左边聊天就只剩一条缝 */
export const AGENT_PANE_DEFAULT_PCT = 46
/** 下限：竖排页签列表 11rem 之外，正文至少要剩下两百来像素，再窄就没法读了 */
export const AGENT_PANE_MIN_PCT = 30
/** 上限：左边聊天至少留 28%（聊天列自己会在 800px 内居中） */
export const AGENT_PANE_MAX_PCT = 72

const INITIAL: AgentPaneState = { open: false, pct: AGENT_PANE_DEFAULT_PCT }

let state: AgentPaneState = INITIAL
const subs = new Set<() => void>()

function emit(): void {
  for (const fn of subs) fn()
}

/** 拖动时传的是浮点数：取一位小数，免得上下限附近出现 21.999999 这类值 */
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
 * `pct` 一律走 clamp；`open` 只有 true/false 两个值。
 */
export function setAgentPane(patch: Partial<AgentPaneState>): void {
  const next: AgentPaneState = {
    open: patch.open ?? state.open,
    pct: patch.pct === undefined ? state.pct : clampAgentPanePct(patch.pct),
  }
  if (next.open === state.open && next.pct === state.pct) return
  state = next
  emit()
}

/** 打开副栏（点交付项就走这里；已经开着就什么都不做，不动宽度） */
export function openAgentPane(): void {
  setAgentPane({ open: true })
}

/** 收起副栏：只还原排布，页签一个都不关 */
export function closeAgentPane(): void {
  setAgentPane({ open: false })
}

export function setAgentPanePct(pct: number): void {
  setAgentPane({ pct })
}
