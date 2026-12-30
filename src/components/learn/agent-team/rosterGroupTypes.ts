/** One global group chat entry shown in the agent roster sidebar. */
export interface RosterGroupChat {
  id: string
  /** Display name: goal title for goal-bound groups, custom name (or default) for independent ones */
  name: string
  /** Bound goal, or null for an independent group */
  goalId: string | null
  /** Whether this group is the currently visible group chat */
  active: boolean
  /** Latest message preview */
  preview: string
}
