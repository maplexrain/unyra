/**
 * Settings → Appearance → custom themes.
 *
 * Kept apart from shell-ui: the theme picker already sat near the file-size limit, and this
 * is a self-contained slice (create / edit / delete + contrast warning).
 */
const dict: Record<string, string> = {
  我的主题: 'My themes',
  新建主题: 'New theme',
  编辑主题: 'Edit theme',
  删除主题: 'Delete theme',
  主题名称: 'Theme name',
  未命名主题: 'Untitled theme',
  浅色基底: 'Light base',
  深色基底: 'Dark base',
  纸张底色: 'Paper',
  卡片底色: 'Card',
  正文颜色: 'Body text',
  次要文字: 'Secondary text',
  边框颜色: 'Borders',
  强调色: 'Accent',
  主题预览: 'Theme preview',
  保存并应用: 'Save and apply',
  恢复默认配色: 'Restore defaults',
  '保存后立即应用，可随时编辑': 'Applied on save; editable anytime',
  '还没有自定义主题。新建一套自己的纸墨和强调色，保存后会出现在这里。':
    'No custom themes yet. Create your own paper, ink and accent colors; saved themes appear here.',
  '请填写有效的十六进制颜色': 'Enter a valid hex color',
  '已保存主题「{0}」': 'Saved theme "{0}"',
  '已创建并应用主题「{0}」': 'Created and applied theme "{0}"',
  '删除主题「{0}」？': 'Delete theme "{0}"?',
  '已删除主题「{0}」': 'Deleted theme "{0}"',
  '最多创建 {0} 个自定义主题': 'You can create at most {0} custom themes',
  '正文与纸张的对比度偏低（{0}:1），长时间阅读可能吃力。':
    'Text/paper contrast is low ({0}:1); long reading may be tiring.',
}

export default dict