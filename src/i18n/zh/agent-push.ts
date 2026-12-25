/**
 * 中文词典分片（agent-push.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
const agentPush: Record<string, string> = {
  '{0} sent a new message': '{0} 发来新消息',
  '{0} mentioned you in group chat': '{0} 在群聊里 @了你',
  'Sent a new message': '发来一条新消息',
  'An agent': '某位智能体',
}

export default agentPush