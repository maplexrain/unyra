/**
 * Copy and rhythm for the group chat empty-state typewriter. Kept here so the component file
 * exports only the component, and tests can reference the same line copy directly.
 */
export const GROUP_CHAT_EMPTY_LINE_KEYS = [
  'Send a message to the group; an agent will pick up your task.',
  'Try "I want to learn advanced math."',
  'Too general? Try "How do I build a curvature engine?"',
  'How far it gets depends on the AI you have connected.',
] as const

/** Interval between each typed character */
export const GROUP_CHAT_TYPE_INTERVAL_MS = 52
/** Dwell time after a whole line finishes */
export const GROUP_CHAT_HOLD_MS = 1000
