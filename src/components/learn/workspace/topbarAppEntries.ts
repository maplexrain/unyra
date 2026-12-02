/**
 * 顶栏的**应用页入口**（设置 / 智能体）：这两页被分离出页签条之后去的两个落点。
 *
 * 为什么要有这条信号：入口画在顶栏（chrome.tsx 的 TopbarPageEntries），而「哪一页正
 * 显示着」只有文档区知道（它认得 group.active）。两边隔着好几层，中间还夹着
 * LearnWorkspace（文件体积台账锁死，不许再长），所以用一条模块级信号对接，不新增 props。
 *
 * **激活态的分家就在这里落笔**（用户 2026-12-02 口径）：
 * - 顶栏形态：两颗入口的按下态读的就是**全局激活页签**（设置页签亮设置、智能体页亮智能体）；
 * - 副栏形态：全局激活停在智能体页（副栏依附在它上面），副栏自己的页签条另有一份激活，
 *   两颗入口的按下态只跟全局走，与副栏条里的高亮互不影响——这就是「分离」。
 */
import { useSyncExternalStore } from 'react'

export type AppPageKind = 'settings' | 'agentTeam'
/** 当前全局激活在某个应用页上；null = 激活的是普通文档页签 */
export type ActiveAppPage = { kind: AppPageKind; tabId: string } | null

let active: ActiveAppPage = null
let actions: AppPageActions | null = null
const subs = new Set<() => void>()

function emit(): void {
  for (const fn of subs) fn()
}

function subscribe(fn: () => void): () => void {
  subs.add(fn)
  return () => subs.delete(fn)
}

/** 文档区报告「现在哪一页是激活的」：只在焦点格的接线层调用（见 GroupBodyHost） */
export function publishActiveAppPage(next: ActiveAppPage): void {
  const same =
    (active === null && next === null) ||
    (active !== null && next !== null && active.kind === next.kind && active.tabId === next.tabId)
  if (same) return
  active = next
  emit()
}

export function getActiveAppPage(): ActiveAppPage {
  return active
}

/**
 * 两颗入口要做的动作由**持有 openTab 的那一层**登记（GroupBodyHost）：顶栏不认得页签。
 *
 * `canOpenAgent` 给 false 时（这一格压根没有智能体页）按一下会补开一枚，而不是原地没反应。
 */
export interface AppPageActions {
  openSettings: () => void
  openAgentTeam: () => void
}

export function publishAppPageActions(next: AppPageActions | null): void {
  if (actions === next) return
  actions = next
  emit()
}

export function getAppPageActions(): AppPageActions | null {
  return actions
}

/** 顶栏入口订阅「现在激活的是哪一页」——按下态就是这么来的 */
export function useActiveAppPage(): ActiveAppPage {
  return useSyncExternalStore(subscribe, getActiveAppPage, getActiveAppPage)
}

/** 顶栏入口取动作；没登记（文档区还没挂上）时返回 null，入口先不画 */
export function useAppPageActions(): AppPageActions | null {
  return useSyncExternalStore(subscribe, getAppPageActions, getAppPageActions)
}
