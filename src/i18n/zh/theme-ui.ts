/**
 * 中文词典分片（theme-ui.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
const dict: Record<string, string> = {
  'My themes': '我的主题',
  'New theme': '新建主题',
  'Edit theme': '编辑主题',
  'Delete theme': '删除主题',
  'Theme name': '主题名称',
  'Untitled theme': '未命名主题',
  'Light base': '浅色基底',
  'Dark base': '深色基底',
  'Card': '卡片底色',
  'Body text': '正文颜色',
  'Secondary text': '次要文字',
  'Borders': '边框颜色',
  'Accent': '强调色',
  'Theme preview': '主题预览',
  'Save and apply': '保存并应用',
  'Restore defaults': '恢复默认配色',
  'Applied on save; editable anytime': '保存后立即应用，可随时编辑',
  'No custom themes yet. Create your own paper, ink and accent colors; saved themes appear here.': '还没有自定义主题。新建一套自己的纸墨和强调色，保存后会出现在这里。',
  'Enter a valid hex color': '请填写有效的十六进制颜色',
  'Saved theme "{0}"': '已保存主题「{0}」',
  'Created and applied theme "{0}"': '已创建并应用主题「{0}」',
  'Delete theme "{0}"?': '删除主题「{0}」？',
  'Deleted theme "{0}"': '已删除主题「{0}」',
  'You can create at most {0} custom themes': '最多创建 {0} 个自定义主题',
  'Text/paper contrast is low ({0}:1); long reading may be tiring.': '正文与纸张的对比度偏低（{0}:1），长时间阅读可能吃力。',
}

export default dict