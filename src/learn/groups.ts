/**
 * **Grouping and splitting** of the document area (the vscode editor-group model).
 *
 * Previously the document area had only 'one row of tabs + one body': a single tab bar and
 * a single active item, stored in the store's tabs / activeTab fields. To drag apart and
 * split left/right or top/bottom like vscode, those two fields were not enough — every
 * pane needs its own tab bar and active item, and how panes are arranged is a separate
 * concern. So it was split in two:
 *
 * - **Group** (DocGroup) manages 'which tabs are open in this pane and which one is
 *   viewed';
 * - **Layout tree** (DocLayout) manages 'how these panes are arranged' — leaves are
 *   groups, internal nodes are a split, and it can split arbitrarily deep (split the left
 *   half top and bottom again, split the right half left and right again …); 'as free as
 *   possible' means exactly this.
 *
 * The layout tree stores only group ids; the tabs themselves live in groups, aligned by id
 * on both sides. So cleanup actions such as 'discard groups that no longer exist' only need
 * a single pass over the tree (see closeIds).
 *
 * All pure functions: splitting, moving a tab across panes, and who takes focus after
 * closing a group. Getting these wrong shows up in the UI as 'a tab went missing / that
 * pane becomes unclickable' — the kind of bug that is not obvious at a glance, so they are
 * pinned down by unit tests (see tests/groups.test.ts).
 */

/**
 * This file is a barrel: implementation is split by responsibility under learn/groups/;
 * this file only re-exports the original exports verbatim, so callers' imports need no
 * change.
 *
 * - groups/types.ts      Layout tree / per-pane tabs / focus / drop-target shapes (types
 *   only)
 * - groups/layout.ts     The layout tree itself: ids, empty workspace, lookup, split and
 *   merge, proportions and how drop targets split
 * - groups/core.ts      Workspace-level update base: groupOf / withDocs / settle /
 *   setSizes
 * - groups/focus.ts     Focus pane and 'which document this pane is viewing'
 * - groups/tabs.ts      Per-pane tab list: open/close, activate, order, pinned slots,
 *   cross-pane drag
 * - groups/drop.ts      Drop-target geometry (zoneAtPoint)
 * - groups/normalize.ts Read-back: recognize the state.json copy
 */

export type {
  DocGroup,
  DocLayout,
  DocSplit,
  DocWorkspace,
  DropZone,
  DropZoneKind,
  SplitDir,
} from './groups/types'

export {
  FIRST_GROUP,
  MIN_SPLIT_FRAC,
  emptyDocs,
  findSplit,
  groupIdsOf,
  newId,
  normalizeSizes,
  resizePair,
  splitSpecOf,
} from './groups/layout'

export { ensureSettingsTab, groupOf, setSizes, settle, withDocs, withGroup } from './groups/core'

export {
  findTab,
  focusedGroup,
  focusedTab,
  groupIdOfTab,
  setFocus,
} from './groups/focus'

export {
  activateIn,
  activeIdsOf,
  allStoredTabs,
  allTabs,
  closeIds,
  closeIn,
  ensureAnchorOutlines,
  isAnchorOutline,
  landingAfter,
  markActivityTab,
  moveTab,
  openAnchorOutline,
  openGroupedDoc,
  openInGroup,
  openOutlineTab,
  patchTab,
  promoteActivityTab,
  retargetTabRef,
  reorderIn,
  splitWith,
  syncGoalOutlineTabs,
  unloadAnchoredGroups,
} from './groups/tabs'

export { DROP_EDGE, zoneAtPoint } from './groups/drop'

export { normalizeDocs } from './groups/normalize'

export {
  PUBLIC_OWNER,
  claimTab,
  dropTab,
  dropTabs,
  focusTabsInGroup,
  agentPageGoalOf,
  goalOfAgentPageInView,
  goalTabsOf,
  goalToFollow,
  isTabVisibleForGoal,
  ownerOfTab,
  reconcileOwners,
  refOwner,
  servesGoal,
  tabsOf,
  visibleTabs,
  withOwners,
} from './groups/goals'
export type { TabOwners } from './groups/goals'

export { closeGoalTabGroupStore } from './groups/goalTabGroupOps'

/** The single value for the 'current goal': write entry converged centrally (see why groups/currentGoal exists) */
export { reconcileCurrentGoal } from './groups/currentGoal'

export { ensureGoalAgentTeamTab, goalAgentTeamRef, outlineGroupForGoal, syncGoalAgentTeamTabs } from './groups/goalAgentTeam'
