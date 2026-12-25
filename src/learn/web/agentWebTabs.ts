/**
 * Agent browser tabs: scope, active tab, and guest → tab mapping.
 *
 * These tabs are ordinary web tabs (same TabRef, same WebTabLayer), with two extra ref
 * fields: `owner: 'agent'` and `agentId`. **Scope is recognized by agentId only**: the
 * same agent shares one browser scope no matter which conversation or goal it opened
 * from (webview partition see shared/agentWebScope); switching to another agent means
 * another batch of tabs and another persistence partition. Every browser.* resolution
 * filters from here and never falls back to the user's plain web tabs.
 *
 * Active tab: which one lights up in the side panel is managed by agentPane, but
 * browser.*'s "default target" needs a React-independent lead. Here a session-local
 * agentId → tabId index is recorded: agent writes it on every open / activate; on
 * resolution the tab is first verified alive, and on failure falls back to the newest
 * tab in that scope.
 */
import type { LearnStore, LearnTab, TabRef } from '../types'
import { webviewOf } from './webviewRegistry'
import { isSafeAgentBrowserScope } from '../../../shared/agentWebScope'

export type AgentWebTabRef = Extract<TabRef, { kind: 'web' }>

/**
 * Agent browser identity for one role / work turn.
 *
 * `agentId` is the sole scope criterion (also the webview partition name); goal /
 * roleName / conversation are for logs and tabs() display only, not isolation — the
 * same agent in two conversations is still the same browser.
 */
export interface AgentBrowserOwner {
  agentId: string
  goalId?: string
  role?: string
  roleName?: string
  conversationId?: string
  /**
   * Channel scope this turn's runtime was started from (`role:<conversationId>` / `group:<goalId>`).
   * Pages opened with api.browser.open are posted back into exactly that channel as an embedded
   * message, never into whichever channel happens to be on screen.
   */
  pageScope?: string
  /** Aborts the waiting handoff when the turn is stopped */
  signal?: AbortSignal
}

export type AgentWebTab = LearnTab & { ref: AgentWebTabRef }

export interface AgentWebTabLocated {
  tab: AgentWebTab
  groupId: string
}

const activeByAgent = new Map<string, string>()

/** Is this web tab within the given agent's scope */
export function isAgentWebTabOf(ref: TabRef, agentId: string): ref is AgentWebTabRef {
  return ref.kind === 'web' && ref.owner === 'agent' && ref.agentId === agentId
}

/** All browser tabs in the whole store belonging to this agent (cross-group, keeping the groups' original order) */
export function listAgentWebTabs(store: LearnStore, agentId: string): AgentWebTabLocated[] {
  const out: AgentWebTabLocated[] = []
  for (const group of store.docArea.groups) {
    for (const tab of group.tabs) {
      if (isAgentWebTabOf(tab.ref, agentId)) out.push({ tab: tab as AgentWebTab, groupId: group.id })
    }
  }
  return out
}

/** Record the tab the agent is currently using (written on open / activate) */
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
 * Wait until an agent browser tab actually attaches its guest and finishes its first
 * load.
 *
 * After open, React renders one beat more before the webview registers into the registry;
 * if the immediately following browser.* index / text calls executeJavaScript, it hits
 * "web tab not mounted yet". Here we poll every 50ms until the registry has an element
 * and isLoading() is false; timeout does not error (slow background sites can still
 * waitFor elements), the caller decides the next step.
 */
export async function waitForAgentWebTabReady(tabId: string, timeoutMs = 12000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const wv = webviewOf(tabId)
    if (wv) {
      try {
        if (typeof wv.isLoading !== 'function' || !wv.isLoading()) return true
      } catch {
        // Not attached yet: wait one more beat
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 50))
  }
  return Boolean(webviewOf(tabId))
}

/**
 * Default target when browser.* omits tabId.
 *
 * Order: the active tab recorded in session (counts only if alive) → the one currently
 * viewed in the focus slot (if it belongs to this scope) → the newest opened in this
 * scope. null if none.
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

/* ---------- guest WebContents → tab (used when the main process pushes target=_blank) ---------- */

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
 * Reverse lookup fallback: if did-attach arrives after target=_blank, the registry has
 * no this wcId yet, so compare webContents id against mounted agent tabs one by one. On
 * hit, register it afterward; the registry takes over from then on. This step only
 * holds when this guest is indeed attached to some agent tab — no match returns null,
 * and the caller goes through user tabs; an agent request must never be guessed as the
 * user's.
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
        // Not attached yet: next one
      }
    }
  }
  return null
}
