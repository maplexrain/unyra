/**
 * 智能体浏览器页签：作用域、活动页签与 guest → 页签的对应。
 *
 * 这批页签就是普通 web 页签（同一个 TabRef、同一个 WebTabLayer），只在 ref 上多两条：
 * `owner: 'agent'` 与 `agentId`。**作用域只认 agentId**：同一只 agent 无论在哪段对话、
 * 哪个目标里开出来，都共用一份浏览器作用域（webview 分区见 shared/agentWebScope）；
 * 换一只 agent 就是另一批页签、另一个持久化分区。browser.* 的所有解析都从这里过滤，
 * 绝不回落到用户的普通网页页签。
 *
 * 活动页签：副栏里点亮哪一枚由 agentPane 管，而 browser.* 的“缺省目标”需要一条
 * 不依赖 React 的线索。这里记一份 agentId → tabId 的会话内索引：agent 每次 open /
 * activate 都写它，解析时先验证页签还活着，失效就退回该作用域里最新的一枚。
 */
import type { LearnStore, LearnTab, TabRef } from '../types'
import { webviewOf } from './webviewRegistry'
import { isSafeAgentBrowserScope } from '../../../shared/agentWebScope'

export type AgentWebTabRef = Extract<TabRef, { kind: 'web' }>

/**
 * 一次 role / work 轮次里的智能体浏览器身份。
 *
 * `agentId` 是作用域的唯一判据（也是 webview 分区名）；goal / roleName / conversation
 * 只用于日志与 tabs() 的展示，不参与隔离——同一只 agent 在两段对话里仍是同一份浏览器。
 */
export interface AgentBrowserOwner {
  agentId: string
  goalId?: string
  role?: string
  roleName?: string
  conversationId?: string
}

export type AgentWebTab = LearnTab & { ref: AgentWebTabRef }

export interface AgentWebTabLocated {
  tab: AgentWebTab
  groupId: string
}

const activeByAgent = new Map<string, string>()

/** 这枚 web 页签是不是指定 agent 作用域里的 */
export function isAgentWebTabOf(ref: TabRef, agentId: string): ref is AgentWebTabRef {
  return ref.kind === 'web' && ref.owner === 'agent' && ref.agentId === agentId
}

/** 全 store 里属于这个 agent 的浏览器页签（跨组，保持组的原始顺序） */
export function listAgentWebTabs(store: LearnStore, agentId: string): AgentWebTabLocated[] {
  const out: AgentWebTabLocated[] = []
  for (const group of store.docArea.groups) {
    for (const tab of group.tabs) {
      if (isAgentWebTabOf(tab.ref, agentId)) out.push({ tab: tab as AgentWebTab, groupId: group.id })
    }
  }
  return out
}

/** 记下 agent 当前在用的页签（open / activate 时写） */
export function noteAgentWebTab(agentId: string, tabId: string): void {
  activeByAgent.set(agentId, tabId)
}

export function forgetAgentWebTab(agentId: string, tabId?: string): void {
  if (!tabId || activeByAgent.get(agentId) === tabId) activeByAgent.delete(agentId)
}

export function activeAgentWebTabId(agentId: string): string | null {
  return activeByAgent.get(agentId) ?? null
}

/**
 * 等一枚 agent 浏览器页签真正挂上 guest 并结束首轮加载。
 *
 * open 之后 React 还要渲染一拍、webview 才登记进 registry；browser.* 紧接着的
 * index / text 如果立刻 executeJavaScript，会撞上「网页页签尚未挂载」。这里按 50ms
 * 轮询到 registry 里有元素且 isLoading() 为 false；超时不报错（后台慢站仍然可继续
 * 用 waitFor 等元素），由调用方决定下一步。
 */
export async function waitForAgentWebTabReady(tabId: string, timeoutMs = 12000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const wv = webviewOf(tabId)
    if (wv) {
      try {
        if (typeof wv.isLoading !== 'function' || !wv.isLoading()) return true
      } catch {
        // 还没 attach 完：再等一拍
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 50))
  }
  return Boolean(webviewOf(tabId))
}

/**
 * browser.* 省略 tabId 时的缺省目标。
 *
 * 顺序：会话内记下的活动页签（还活着才算）→ 焦点格里正在看的那枚（若属于本作用域）
 * → 本作用域最新开的一枚。一枚都没有返回 null。
 */
export function preferredAgentWebTab(store: LearnStore, agentId: string): AgentWebTabLocated | null {
  const all = listAgentWebTabs(store, agentId)
  if (!all.length) return null
  const remembered = activeByAgent.get(agentId)
  const byRemembered = remembered ? all.find((x) => x.tab.id === remembered) : undefined
  if (byRemembered) return byRemembered

  const focused = store.docArea.groups.find((g) => g.id === store.docArea.focus)
  const activeId = focused?.active ?? null
  const byActive = activeId ? all.find((x) => x.tab.id === activeId) : undefined
  if (byActive) return byActive

  return all.reduce((latest, item) => (item.tab.createdAt > latest.tab.createdAt ? item : latest), all[0])
}

/* ---------- guest WebContents → 页签（主进程推 target=_blank 时用） ---------- */

export interface AgentWebGuest {
  agentId: string
  tabId: string
}

const guestOwner = new Map<number, AgentWebGuest>()

export function registerAgentWebGuest(wcId: number, guest: AgentWebGuest): void {
  if (!Number.isInteger(wcId) || wcId <= 0) return
  if (!isSafeAgentBrowserScope(guest.agentId)) return
  guestOwner.set(wcId, guest)
}

export function unregisterAgentWebGuest(wcId: number): void {
  guestOwner.delete(wcId)
}

export function agentWebGuestOf(wcId: number | undefined): AgentWebGuest | null {
  if (wcId === undefined) return null
  return guestOwner.get(wcId) ?? null
}

/**
 * 兜底反查：did-attach 万一晚于 target=_blank 到达，注册表里还没有这条 wcId，
 * 就按已挂载的 agent 页签逐个比对 webContents id。命中后补登记，后续照走注册表。
 * 这一步只在这只 guest 确实挂在某枚 agent 页签上时才成立——比对不到就返回 null，
 * 由调用方走用户页签，绝不把 agent 的请求猜成用户的。
 */
export function locateAgentWebGuest(store: LearnStore, wcId: number | undefined): AgentWebGuest | null {
  const known = agentWebGuestOf(wcId)
  if (known) return known
  if (wcId === undefined) return null
  for (const group of store.docArea.groups) {
    for (const tab of group.tabs) {
      if (tab.ref.kind !== 'web' || tab.ref.owner !== 'agent' || !tab.ref.agentId) continue
      const wv = webviewOf(tab.id)
      if (!wv || typeof wv.getWebContentsId !== 'function') continue
      try {
        if (wv.getWebContentsId() !== wcId) continue
        const guest = { agentId: tab.ref.agentId, tabId: tab.id }
        registerAgentWebGuest(wcId, guest)
        return guest
      } catch {
        // 还没附着：下一枚
      }
    }
  }
  return null
}
