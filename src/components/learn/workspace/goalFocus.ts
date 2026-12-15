/**
 * Per goal: 'which node was viewed most recently'. Agent tabs are goal-scoped, but sending
 * targets a node — whichever node the user viewed in the document area, the mentor's turn
 * goes at that node (a goal with no viewed node falls back to its overall goal).
 *
 * Uses a **module-level slot** rather than a ref: agentView reads it during render, and
 * reading a ref during render hits the react-compiler refs rule (same solution as
 * OutlineHandle's slot). It is a 'last landing point' cache, not stored in the tab or
 * persisted; after restart each goal falls back to its overall node. Writing only happens
 * in retargetNode (event path).
 */
export const goalFocusByGoal = new Map<string, string>()

/**
 * Per goal: 'the conversation id shown most recently'. When a goal has multiple
 * conversations in agentTabs (ga:<goalId>:<convId>), switching to another goal or rendering
 * a non-globally active goal in the background pinned comparison pane uses this to remember
 * the goal's last selected conversation, avoiding falling back to the first old
 * conversation.
 */
export const goalConvByGoal = new Map<string, string>()
