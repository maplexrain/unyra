/**
 * 中文词典分片（agent-settings-extra.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
export default {
  'Top-level helpers on api (help / see / ask / compact / fetch, etc.) without a group prefix.': '不挂组名，直接写在 api 上（help / see / ask / compact / fetch 等）。',
  'This agent has no workflows yet. Click Create workflow at the top right to add one.': '当前 Agent 还没有工作流，点右上角创建一个。',
  'No custom workflows yet.': '还没有自定义工作流。',
} satisfies Record<string, string>