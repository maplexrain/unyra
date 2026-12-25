/**
 * 修正分片（audit-learn）：第二轮全量审计（scripts/i18n-audit.mjs）补翻的界面文案。
 * 键是英文原文，值是中文；本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // webSearch: surfaced to the web-node tab toast (consumers wrap t(res.error))
  'DeepSeek API key is not configured. Set it in Settings → Models → Web search, or add a DeepSeek provider that already has one.':
    '尚未配置 DeepSeek API Key。请在「设置 - 模型 - 网络搜索」中配置 DeepSeek API Key，或添加已配置的 DeepSeek 提供商。',
  'The search query must not be empty (1–128 characters).':
    '搜索关键词 query 不能为空（1~128 个字符）。',

  // v4 kind labels (rendered via t(kindLabel(kind)) in CanvasChrome / node ops)
  'Directory': '目录',
  'Medium level': '中等',

  // noteFormat preference meta (label / desc rendered in NoteFormatTip / DocFloat)
  'Plain text': '普通文本',
  'Rich-text markup, LaTeX formulas and charts': '富文本标记、LaTeX公式与图表',
  'Plain text without formatting; original spaces and line breaks are preserved':
    '纯文本无格式、保留原有空格与换行',
  'Web markup language; interactive components': '网页标记语言、交互式组件',
  'Modern scientific typesetting with high-precision academic formulas':
    '现代科学排版系统与高精度学术公式',

  // promptSections section badge
  'Capability': '能力',

  // Default document / node / classroom placeholder titles shown in tabs, resource tree, doc header
  'Learning goal': '学习目标',

  // Classroom timeline beats (verbMap labels; beat.label / snippet rendered by the lesson editor)
  'Fade in': '淡入',
  'Fade out': '淡出',
  'Highlight element': '高亮',
  'Unhighlight': '取消高亮',
  'Dim others': '聚光',
  'Reset focus': '重置焦点',
  'Move': '移动',
  'Scale': '缩放',
  'Draw SVG': '绘制SVG',
  'Update text': '更新文本',
  'Pulse beat': '脉冲',
  'Rise in': '浮升',
  'Unfold': '展开',
  'Stamp': '落印',
  'Blur in': '景深聚焦',
  'Pop in': '微弹登场',
  'Push-in zoom': '推镜聚焦',
  'Spotlight lift': '追光抬升',
  'Shimmer': '流光掠影',
  'Ripple': '涟漪聚焦',
  'Glow': '光晕呼吸',
  'Slide in left': '左滑入',
  'Slide in right': '右滑入',
  'Slide in top': '上降落',
  'Slide in bottom': '下浮现',
  'Count up': '数字滚动',
  'Typewriter': '逐字板书',
  'Shake': '警示震颤',
  'Tada bloom': '欢庆绽放',
  'Pause beat ({0}ms)': '停顿 ({0}ms)',
  'Breather hold in the scene ({0}ms)': '画面气口留白停顿 {0}ms',
  'Visuals ({0} actions)': '画面呈现 ({0}项动作)',
  'Visual animation advancing': '视觉动画推进',
  'Scene {0}': '画面 {0}',
}

export default fix
