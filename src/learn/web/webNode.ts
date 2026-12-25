/**
 * 'Turn this page into a node': one web tab -> a **web card** in the topology graph
 * (pure function).
 *
 * The menu item on the tab's right-click menu; this step is all that really lands in
 * storage: create a `kind:'web'` card (url is this page's address right now,
 * immutable after binding), and attach this tab to the card (`ref.cacheNodeId`).
 *
 * Why `cacheNodeId` and not `fileNodeId`: see the web branch of learn/types. In
 * short — `fileNodeId` changes the tab identity (tabKey from `w:<key>` to
 * `w:fn:<id>`), effectively swapping the tab the user is viewing for another:
 * webMeta, keep-alive slot, and the agent-side registration all mismatch. What is
 * wanted here is only 'write the content into this card along the way', so a separate
 * field that does not enter identity is opened.
 *
 * If the page is already a node (the card pointed to by `fileNodeId` or `cacheNodeId`
 * still exists), do not create a second one: double-clicking the same right-click action
 * must not grow two identical cards in the topology.
 */
import type { LearnStore, LearnTab } from '../types'
import { patchTab } from '../groups'
import { createNodeInStore } from '../v4/storeOps'

/** ref of a web tab (this file recognizes only this branch) */
type WebTabRef = Extract<LearnTab['ref'], { kind: 'web' }>

export interface WebNodeRequest {
  /** The tab clicked via right-click */
  tab: { id: string; ref: WebTabRef }
  /** Card name (prefer the page's real title; domain only when unavailable; computed by the caller) */
  title: string
  /** Creation time (injectable in tests) */
  now?: number
}

export type WebNodeResult =
  | { ok: true; store: LearnStore; nodeId: string; goalId: string; created: boolean }
  | { ok: false; error: string }

/** Whether the web tab can become a node: needs an address and an owning goal */
export function makeWebNode(store: LearnStore, { tab, title, now }: WebNodeRequest): WebNodeResult {
  /*
   * Use the ref in the store **right now**, not the snapshot held by the caller: on a
   * second click (or while the menu is still open the store has already updated), that
   * snapshot has no cacheNodeId; judging by it would create another identical card.
   */
  const stored = store.docArea.groups.flatMap((g) => g.tabs).find((t) => t.id === tab.id)
  const ref = stored?.ref.kind === 'web' ? stored.ref : tab.ref
  if (!ref.url.trim()) return { ok: false, error: 'This tab has no web page open yet' }

  // A card already exists: reuse it directly (attach the tab; later, once loading succeeds, this card's cache refreshes)
  const boundId = ref.fileNodeId ?? ref.cacheNodeId
  const bound = boundId ? store.nodes[boundId] : undefined
  if (bound && bound.kind === 'web' && boundId) {
    if (!ref.cacheNodeId) {
      const docArea = patchTab(store.docArea, tab.id, {
        ref: { ...ref, goalId: bound.goalId, cacheNodeId: boundId },
      })
      return { ok: true, store: { ...store, docArea }, nodeId: boundId, goalId: bound.goalId, created: false }
    }
    return { ok: true, store, nodeId: boundId, goalId: bound.goalId, created: false }
  }

  const goalId = ref.goalId ?? store.activeGoalId
  if (!goalId) return { ok: false, error: 'Create a study goal first to get a node space to view' }
  const goal = store.goals.find((g) => g.id === goalId)
  if (!goal) return { ok: false, error: 'The goal this tab belongs to no longer exists' }

  const input = {
    kind: 'web' as const,
    goalId,
    title: title.trim() || ref.url,
    // Attach under the goal root node: the new card thereby has a place in the tree, and canvas auto-layout can find it an empty spot
    ...(goal.rootNodeId ? { parentId: goal.rootNodeId } : {}),
    ...(now ? { createdAt: now, updatedAt: now } : {}),
    data: { url: ref.url.trim() },
  }
  /*
   * If it cannot attach to the root node, fall back to a free-floating card: the root
   * node may not be a document (cannot host the web subtype).
   * The free-floating card still draws in the topology (see structureView's 'not
   * connected into the tree' supplement), just with no parent-child relation — better
   * than 'right-click with no response'; the user can drag a connection anytime.
   */
  let made = createNodeInStore(store, input)
  if (!made.ok && input.parentId) {
    const { parentId: _drop, ...detached } = input
    made = createNodeInStore(store, detached)
  }
  if (!made.ok) return { ok: false, error: made.error }

  const docArea = patchTab(made.store.docArea, tab.id, {
    ref: { ...ref, goalId, cacheNodeId: made.node.id },
  })
  return { ok: true, store: { ...made.store, docArea }, nodeId: made.node.id, goalId, created: true }
}
