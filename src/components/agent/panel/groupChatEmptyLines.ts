/**
 * 群聊空态打字机的文案与节奏。单独放这里，组件文件只导出组件，
 * 也让测试可以直接引用同一份行文案。
 */
export const GROUP_CHAT_EMPTY_LINE_KEYS = [
  '发消息到群聊里，会有 agent 主动接取你的任务',
  '比如「我想学习高数」',
  '如果觉得高数太 General，可以试试「如何制造曲率引擎」',
  '能接到什么程度，主要取决于你接入的 AI',
] as const

/** 每打一个字符的间隔 */
export const GROUP_CHAT_TYPE_INTERVAL_MS = 52
/** 一行打完后停留的时间 */
export const GROUP_CHAT_HOLD_MS = 1000
