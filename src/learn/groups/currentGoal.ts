/**
 * This file owns the last gate keeping "current goal" to a single value: it converges
 * activeGoalId on every store write.
 *
 * Origin (user's second report, 2026-12-02): "two goals a and b; the user is on b, clicks
 * deliver to open a document, and after closing back to the agent page the session shows
 * a's while the explorer highlights b". The previous round (PR #248) aligned the entry
 * points for "landing / activation staying on another goal's agent page" one by one, and
 * added a read-time fallback in the explorer; but that was patching by path: as long as one
 * write entry point is left unconnected, two sets of "current goal" can appear on the
 * same screen again.
 *
 * The tab-group mechanism itself is that gap: **tabs of every goal live in the same slot**
 * (see groups/types `DocGroup`). The tab bar / explorer / top bar filter by
 * `store.activeGoalId`, while sessions on the agent page are bucketed by **the goal bound to
 * the tab itself** (`agentTeam` / `mind` ref.goalId). The only junction between them is
 * the write entry point carrying activeGoalId along: the pure `settle` function picks "the
 * first agentTeam in the group" when fixing active and **does not know which goal is
 * current**; `goalTabGroup` takes "the first tab under this goal", and one goal's outline
 * may be ordered ahead of its own agent page. Whenever some pick lands on another goal's
 * agent page, this screen shows a's session while activeGoalId still sits on b.
 *
 * So this invariant is pushed down to the store's single write entry (useLearnStore `set`):
 * **if the tab active in the current focus slot is an agent-type tab, it is the current
 * goal**. Every write path passes this gate, so no matter how many paths there are, they
 * cannot fork; once entry points align, the tab bar, explorer, and top bar read the same
 * activeGoalId and agree on screen (the explorer's read-time fallback is now only a second
 * line of defense).
 *
 * Only activeGoalId is changed, docArea is untouched: this file makes no layout decision, it
 * only guarantees "one value".
 */

import type { LearnStore } from '../types'
import { nodeById } from '../v4/view'
import { goalOfAgentPageInView } from './goals'

/** Whether the goal still exists (a deleted goal's id leaves activeGoalId as a dead reference) */
function goalAlive(s: LearnStore, goalId: string | null | undefined): goalId is string {
  return !!goalId && s.goals.some((g) => g.id === goalId)
}

/**
 * Converge the "current goal": whichever goal's agent page is on screen right now, that
 * is the current goal.
 *
 * Three rules, by priority:
 * 1. The focus slot activates an `agentTeam` / `mind` tab → goal = the one it binds to (this
 *    shares a source with `goalOfAgentPageInView`, so the explorer's read-time fallback
 *    always agrees with the persisted value);
 * 2. `activeGoalId` points to a goal that no longer exists (tree deleted, archive migrated
 *    badly) → fall back to the goal owning the current node, then to empty; otherwise the
 *    tab bar filters by a dead id and only public tabs remain;
 * 3. Every other case (document / settings / blank on screen) → **leave alone**: switching
 *    documents must not switch goals as a side effect; that is `retargetNode`'s job, and it
 *    knows more than this file does.
 *
 * Return the **original object** when nothing changed: store identity is the render
 * criterion, and fabricating a fresh copy forces a whole re-render of the learning area.
 */
export function reconcileCurrentGoal(s: LearnStore): LearnStore {
  const pageGoal = goalOfAgentPageInView(s.docArea)
  if (goalAlive(s, pageGoal)) {
    return s.activeGoalId === pageGoal ? s : { ...s, activeGoalId: pageGoal }
  }
  if (s.activeGoalId && !goalAlive(s, s.activeGoalId)) {
    const nodeGoal = s.activeNodeId ? (nodeById(s, s.activeNodeId)?.goalId ?? null) : null
    return { ...s, activeGoalId: goalAlive(s, nodeGoal) ? nodeGoal : null }
  }
  return s
}
