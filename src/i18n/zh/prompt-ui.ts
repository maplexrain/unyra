/**
 * 中文词典分片（prompt-ui.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
const dict: Record<string, string> = {
  'Execution base': '执行基座',
  'Base': '基座',
  'My capabilities': '我的能力',
  'Role division': '角色分工',
  'Role': '角色',
  'Capability procedures': '能力规程',
  'Common base': '通用基座',
  'Team collaboration': '团队协作',
  'Channel discipline': '通道纪律',
  'Compaction rules': '压缩规程',
  'API capabilities': 'API 能力',
  'Role identity': '角色定位',
  'Role duties': '专属分工',
  'Delegatable capabilities': '可委派能力',
  'Boundaries': '安全边界',
  'Work identity': '工作身份',
  'Execution discipline': '执行纪律',
  'Tools and sandbox': '工具与沙箱',
  'Delivery rules': '交付规则',
  'Work division': '工作分工',
  'Content layout': '内容排版',
  'Domain syntax': '领域语法',
  'Domain discipline': '领域纪律',
  'Extra instructions': '附加提示',
  'Full text': '全文',
  'speaking_style': 'Speaking style',
  'my_capabilities': 'My capabilities',
  'Rich media animation': '富媒体动画写法',
  'Document layout and visual presentation': '文档排版与视觉呈现',
  'Workflow procedure': '工作流规程',
  'Confirmation needed': '需要你确认一下',
  'This turn did not complete: {0}': '本轮没有完成：{0}',
  'User channel': '用户通道',
  'Agent channel': 'Agent 通道',
  'Group chat channel': '群聊通道',
  'Work channel': 'Work 通道',
  'Work discussion': '工作商量',
  'Capability handoff': '能力转交',
  'Work delivery': '工作交付',
  'This agent': '本智能体',
  'New prompt': '新建提示词',
  'Prompt files': '提示词文件',
  'Failed to add shared prompt; try again': '添加公共提示词失败，请重试',
  'Failed to create prompt; try again': '新建提示词失败，请重试',
}

export default dict