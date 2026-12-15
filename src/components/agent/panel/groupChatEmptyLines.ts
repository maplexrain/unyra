/**
 * Copy and rhythm for the group chat empty-state typewriter. Kept here so the component file
 * exports only the component, and tests can reference the same line copy directly.
 */
export const GROUP_CHAT_EMPTY_LINE_KEYS = [
  '发消息到群聊里，会有 agent 主动接取你的任务',
  '比如「我想学习高数」',
  '如果觉得高数太 General，可以试试「如何制造曲率引擎」',
  '能接到什么程度，主要取决于你接入的 AI',
] as const

/** Interval between each typed character */
export const GROUP_CHAT_TYPE_INTERVAL_MS = 52
/** Dwell time after a whole line finishes */
export const GROUP_CHAT_HOLD_MS = 1000
