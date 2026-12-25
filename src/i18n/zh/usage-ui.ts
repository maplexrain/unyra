/**
 * 中文词典分片（usage-ui.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */

export default {
  /* ---------- Settings tab itself ---------- */
  'Settings': '设置',
  'Usage stats': '用量统计',
  'Discard changes': '放弃改动',

  /* ---------- Purpose ---------- */
  'Tutor chat': '导师对话',
  'Focus guard': '专注守卫',
  'Conversation titles': '会话标题',
  'Annotations & glosses': '注解释义',
  'Connection tests': '连接测试',

  /* ---------- Filter bar ---------- */
  'Today': '今天',
  'Last 7 days': '近 7 天',
  'Last 30 days': '近 30 天',
  'All providers': '全部提供商',
  'All models': '全部模型',
  'All purposes': '全部用途',
  'Clear records': '清空记录',
  'Click again to confirm': '再点一次确认清空',
  'No requests match these filters': '这个过滤条件下没有请求',

  /* ---------- Total cards ---------- */
  'Requests': '请求数',
  '{0} estimated': '{0} 条为估算',
  'Total tokens': '总 token',
  'Input': '输入',
  'Output': '输出',
  'Cache hit rate': '缓存命中率',
  'Total time': '总耗时',
  'avg. {0}': '平均 {0}',

  /* ---------- Chart ---------- */
  'Daily usage': '每日用量',
  'Cache hit': '缓存命中',
  'Fresh input': '新算输入',
  'Click to show only this model; click again to clear': '点按只看这个模型，再点一次取消',
  'By model': '按模型',
  'By purpose': '按用途',

  /* ---------- Model detail table ---------- */
  'Model breakdown': '模型明细',
  'Model': '模型',
  'Total': '总计',
  'Hit rate': '命中率',
  'Avg. time': '平均耗时',

  /* ---------- Recent requests ---------- */
  'Recent requests': '最近请求',
  '{0} in total': '共 {0} 条',
  '({0} per page, newest first)': '（每页 {0} 条，新的在前）',
  'Page {0} of {1}': '第 {0} / {1} 页',
  'Showing {0}-{1} of {2}': '显示第 {0} - {1} 条，共 {2} 条',
  'Go to': '前往',
  'page': '页',
  'Locally estimated tokens': '本地估算 token',
  'Time': '时间',
  'Purpose': '用途',
  '≈ marks locally estimated tokens (the server did not report usage).': '≈ 表示该条的 token 数是本地估算（服务端没回报用量）。',

  'No usage recorded yet': '还没有用量记录',
  'From this version on, every AI request logs its tokens, cache hit rate and duration here (tracked per user).': '从这一版开始，每次 AI 请求的 token 数、缓存命中率与耗时都会记在这里（跟着当前用户走）。',
  'Input {0} · Output {1}': '输入 {0} · 输出 {1}',
  'Cache': '缓存',
  '{0} · Input {1} (Cache {2}) · Output {3}': '{0} · 输入 {1}（缓存 {2}）· 输出 {3}',
} as Record<string, string>
