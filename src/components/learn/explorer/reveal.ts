/**
 * This file owns locating 'current tab → that row in the explorer'.
 *
 * On tab switch, the corresponding row in the tree should light up on its own: collapse parent
 * directories expand, collapsed sections open, and finally it scrolls over and flashes. The hard
 * part is that **each row's open/closed state is held by its own owner** (a node's document dir,
 * a test paper's past attempts, favorite groups, the workspace's per-level directories are all
 * local state), which the shell cannot reach; and workspace subdirectories mount only after the IPC
 * lists them, so late-born rows cannot hear the broadcast that already finished.
 *
 * So it is three stages:
 * 1. `revealOfTab` pure computation — turn the tab into the target row's keys, and the node chain /
 *    document dir / paper / group to expand;
 * 2. `publishReveal` broadcast — each layer in the tree subscribes and expands when its turn comes;
 *    late-mounted rows use `peekReveal` to catch up on the current request (workspace per-level
 *    expansion relies on this relay); the broadcast expires after a few seconds, and stale expand
 *    instructions no longer apply;
 * 3. `revealRow` fallback — find the row by its data-reveal attribute; if found, scroll + flash;
 *    if not, retry after a few beats (expand animation and per-level directory listing take time),
 *    and give up past the limit.
 */
import type { LearnStore, TabRef } from '../../../learn/types'
import { ancestors } from '../../../learn/v4/view'
import { getNode, getParent } from '../../../learn/v4/selectors'
import { wsRelOfTab, wsRevealOfAbs } from '../../../learn/workspace'

/** One locate request: target row + things to expand along the way (all 'open', never collapse along the way). */
export interface RevealRequest {
  /** Candidate keys for the target row (the row's data-reveal attribute value, by priority). */
  keys: string[]
  /** Node chain to expand (including the target node itself; workspace / document rows live under a node). */
  nodes: string[]
  /** Nodes whose 'document' directory to expand (notes / super docs / paper copies are in there, collapsed by default). */
  docs: string[]
  /** The paper whose past attempts to expand (nodeId + examId; the one-paper-at-a-time rule is the row's own business). */
  exams: { nodeId: string; examId: string }[]
  /** Favorite group to expand (null = top-level favorites, or not applicable). */
  favGroup: string | null
  /** Section holding the target row (collapsed ones open first; null = not in a section). */
  section: 'nodes' | 'favorites' | 'local' | 'reports' | null
  /** Broadcast round: rows use it to tell whether this broadcast is new. */
  nonce: number
}

/* ---------- Broadcast: publish / subscribe / peek ---------- */

let seq = 0
let current: RevealRequest | null = null
let clearTimer: number | undefined
const listeners = new Set<(req: RevealRequest) => void>()

/*
 * Re-locating the same tab only needs to wake the explorer; the LearnWorkspace tree does not need
 * a full re-render. This is an independent small signal: ExplorerSidebar subscribes itself; the
 * host action only increments it.
 */
let requestVersion = 0
const requestListeners = new Set<() => void>()

export function requestReveal(): void {
  requestVersion += 1
  for (const listener of requestListeners) listener()
}

export function subscribeRevealRequest(listener: () => void): () => void {
  requestListeners.add(listener)
  return () => requestListeners.delete(listener)
}

export function revealRequestVersion(): number {
  return requestVersion
}

/**
 * Broadcast one locate request: subscribers get into place on the spot. current stays a few seconds
 * before clearing — workspace subdirectories mount only after their parent directory lists disk,
 * and late-born rows catch up via peekReveal; stale expand instructions should not stay valid
 * forever.
 */
export function publishReveal(req: Omit<RevealRequest, 'nonce'>): void {
  seq += 1
  current = { ...req, nonce: seq }
  for (const fn of listeners) fn(current)
  window.clearTimeout(clearTimer)
  clearTimer = window.setTimeout(() => {
    current = null
  }, 4000)
}

/** The current broadcast (may have expired to null); late-mounted rows peek once on mount. */
export function peekReveal(): RevealRequest | null {
  return current
}

/** Subscribe to the locate broadcast; unsubscribe function as usual. */
export function subscribeReveal(fn: (req: RevealRequest) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/* ---------- Tab → locate request (pure computation) ---------- */

/**
 * Locate signature for one tab: repeatedly activating the same tab locates once. A web tab's url
 * changes on every main-frame navigation (the object follows), but the key does not — the
 * signature follows the key, so the favorites do not flash mid-navigation.
 */
export function revealSigOf(tab: TabRef): string {
  if (tab.kind === 'web') return 'web:' + tab.key
  return JSON.stringify(tab)
}

/**
 * Turn the tab into a locate request; return null when there is no corresponding row in the
 * sidebar (unfavorited web page, unknown local file) — no locate. The same thing may live in two
 * places at once (a favorited local file): tree > favorites > local file list; recognize the most
 * 'proper' one.
 */
export function revealOfTab(
  tab: TabRef,
  store: LearnStore,
  userPrefix: string | null,
): Omit<RevealRequest, 'nonce'> | null {
  /** Node chain: root to itself (you must expand the parent before the child is visible). */
  const chain = (nodeId: string): string[] => [...ancestors(store, nodeId), nodeId]
  const favs = store.favorites ?? []

  switch (tab.kind) {
    // Video tabs (experiment), sponsor list and system pages do not enter the sidebar: no corresponding row, no locate.
    case 'video':
    case 'sponsors':
    case 'vim':
    case 'pluginPage':
    case 'knowledge':
      return null
    case 'teach':
      return {
        keys: [`row:doc:teach:${tab.nodeId}`],
        nodes: chain(tab.nodeId),
        docs: [],
        exams: [],
        favGroup: null,
        section: 'nodes',
      }
    case 'outline':
      return {
        keys: [`row:doc:outline:${tab.nodeId}`, `row:doc:teach:${tab.nodeId}`],
        nodes: chain(tab.nodeId),
        docs: [],
        exams: [],
        favGroup: null,
        section: 'nodes',
      }
    case 'note': {
      const host = getParent(store, tab.nodeId)
      const title = getNode(store, tab.nodeId)?.title ?? ''
      if (!host) return null
      return {
        keys: [`row:doc:note:${host.id}:${title}`],
        nodes: chain(host.id),
        docs: [host.id],
        exams: [],
        favGroup: null,
        section: 'nodes',
      }
    }
    case 'super': {
      const host = getParent(store, tab.nodeId)
      const title = getNode(store, tab.nodeId)?.title ?? ''
      if (!host) return null
      return {
        keys: [`row:doc:super:${host.id}:${title}`],
        nodes: chain(host.id),
        docs: [host.id],
        exams: [],
        favGroup: null,
        section: 'nodes',
      }
    }
    case 'exam': {
      const host = getParent(store, tab.nodeId)
      if (!host) return null
      return {
        keys: [`row:doc:attempt:${host.id}:${tab.nodeId}:${tab.attemptId ?? ''}`],
        nodes: chain(host.id),
        docs: [host.id],
        exams: [{ nodeId: host.id, examId: tab.nodeId }],
        favGroup: null,
        section: 'nodes',
      }
    }
    case 'web': {
      // The start page (no url yet) has nothing to locate; favorited web pages expand by group.
      if (!tab.url) return null
      const fav = favs.find((f) => f.kind === 'web' && f.url === tab.url)
      if (!fav) return null
      return {
        keys: [`row:fav:u:${tab.url}`],
        nodes: [],
        docs: [],
        exams: [],
        favGroup: fav.group ?? null,
        section: 'favorites',
      }
    }
    case 'local': {
      // Workspace files (local tab, absolute path inside some node's workspace): expand level by level in the tree.
      const ws = wsRevealOfAbs(store, tab.path, userPrefix)
      if (ws) {
        return {
          keys: [`row:ws:${ws.rel}`],
          nodes: chain(ws.nodeId),
          docs: [],
          exams: [],
          favGroup: null,
          section: 'nodes',
        }
      }
      const fav = favs.find((f) => f.kind === 'local' && f.path === tab.path)
      if (fav) {
        return {
          keys: [`row:fav:l:${tab.path}`],
          nodes: [],
          docs: [],
          exams: [],
          favGroup: fav.group ?? null,
          section: 'favorites',
        }
      }
      if ((store.localFiles ?? []).some((f) => f.path === tab.path)) {
        return {
          keys: [`row:local:${tab.path}`],
          nodes: [],
          docs: [],
          exams: [],
          favGroup: null,
          section: 'local',
        }
      }
      return null
    }
    case 'ws': {
      // Workspace internal files: same locate key as 'external file dropped into a workspace' (row:ws:rel), expand level by level to that row.
      const rel = wsRelOfTab(store, tab)
      if (!rel) return null
      return {
        keys: [`row:ws:${rel}`],
        nodes: chain(tab.nodeId),
        docs: [],
        exams: [],
        favGroup: null,
        section: 'nodes',
      }
    }
    case 'settings':
    case 'user':
    case 'terminal':
    case 'usage':
    case 'schedule':
    case 'mind':
    // Per-agent settings page: the entry is on the roster avatar; there is no corresponding row in the sidebar.
    case 'agentProfile':
    case 'prompt':
    case 'agentTeam':
    case 'blank':
    case 'draft':
    case 'classroom':
      // Settings page, usage page and new goal are document-area tabs, but the sidebar has no rows for them (entry in top bar or menu), so no locate;
      // likewise the new-file tab: it has no landing spot yet, so no sidebar row can point to it (it becomes local only after save).
      return null
  }
}

/* ---------- Scroll and flash ---------- */

/**
 * Scroll the target row into view and flash it. The row may be **not visible yet but already in the
 * DOM** — when Collapse collapses, the subtree stays mounted (clipped to 0 height, whole inert),
 * and querySelector still finds it; so the row-recognition condition is 'no inert ancestor'. A
 * collapsed directory counts only after the broadcast expands it and strips inert. Expansion is a
 * 200ms height animation, so the scroll comes one beat later to land properly. When the flash
 * class is removed is decided by the timer here (under reduced-motion there is no animationend to
 * wait for).
 */
export function revealRow(root: HTMLElement | null, keys: readonly string[]): void {
  const query = keys.map((k) => `[data-reveal="${CSS.escape(k)}"]`).join(',')
  let tries = 0
  const tick = (): void => {
    const el = root?.querySelector<HTMLElement>(query)
    if (el && !el.closest('[inert]')) {
      const show = (): void => {
        const er = el.getBoundingClientRect()
        const rr = root?.getBoundingClientRect()
        if (!rr || er.top < rr.top || er.bottom > rr.bottom) {
          el.scrollIntoView({ block: 'nearest' })
        }
      }
      el.classList.remove('moji-reveal-flash')
      // Use requestAnimationFrame to eliminate the forced synchronous reflow (Layout Thrashing) caused by reading el.offsetWidth.
      requestAnimationFrame(() => {
        el.classList.add('moji-reveal-flash')
        show()
      })
      window.setTimeout(show, 260)
      window.setTimeout(() => el.classList.remove('moji-reveal-flash'), 1500)
      return
    }
    // Window of about 1.8s: expansion animation one 200ms beat, workspace per-level directory listing one IPC layer at a time.
    if (++tries < 30) window.setTimeout(tick, 60)
  }
  tick()
}
