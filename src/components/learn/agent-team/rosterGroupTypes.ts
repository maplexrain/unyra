/** One global group chat entry shown in the agent roster sidebar. */
export interface RosterGroupChat {
  id: string
  /** Display name: goal title for goal-bound groups, custom name (or default) for independent ones */
  name: string
  /** Bound goal, or null for an independent group */
  goalId: string | null
  /** Uploaded group avatar path, when the group has a custom avatar */
  avatar?: string
  /** Current member ids for the avatar stack; absent = unknown/legacy, show all agents */
  memberIds?: string[]
  /** Whether this group is the currently visible group chat */
  active: boolean
  /** Latest message preview */
  preview: string
  /** Timestamp of the latest message in this group; 0 when the group has no messages yet */
  lastMessageAt: number
}
