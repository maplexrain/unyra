/**
 * 中文词典分片（design-ui.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
export default {
  // Document component renderer defaults
  'Key note': '核心提示',
  'Common pitfall': '直觉误区',
  '✗ Common mistake': '✗ 常见错误',
  'Rigorous definition': '严格定义',
  '✓ Correct view': '✓ 正确认知',
  'Core formula anatomy': '核心公式解剖',
  'Term': '项',
  'Step {0}': '步骤 {0}',
  'Stage {0}': '阶段 {0}',
  'Metric': '指标',
  'Concept term': '概念术语',
  'Composition breakdown': '构成比例拆解',
  'Total 100%': '总计 100%',
  'Category': '分类',
  'Quick check · Concept self-test': '快问快答 · 概念自检',
  '▶ Click to expand: view reasoning and answer': '▶ 点击展开：查看解析与思路揭晓',
  'Check answer': '自检答案',
  '✓ Answer: ': '✓ 答案：',

  // Classroom component defaults
  'Key takeaway': '核心要点',
  'Option A': '方案 A',
  'Option B': '方案 B',
  'Important reminder': '重要提醒',
  'Strictly avoid': '严禁误区',
  'Background': '背景补充',
  'Core insight': '核心洞察',
  'Key tip': '重点提示',
  'Quick reflection': '随堂思辨',
  'Q': '问',
  'T': '师',

  // External document/classroom/animation/sound templates
  'Replace this with the content your component should display.': '把这里换成组件要展示的内容。',
  'Component title': '组件标题',
  'Component body (supports inline Markdown)': '组件正文（支持内联 Markdown）',
  'Replace this with the classroom content to display.': '把这里换成课堂画面内容。',
  'Click "Play" to preview this animation': '点「播放」预览这个动效',
  'Clean': '干净',
  'Button click / correct feedback': '按钮点击 / 正确反馈',
  'Untitled classroom component': '未命名课堂组件',
  'Edit tag / name / component directly in this TSX file; hot-reloads on save.': '直接编辑这个 TSX 文件里的 tag / name / component；保存后自动热更新。',
  'Untitled classroom animation': '未命名课堂动效',
  'Edit verb / keyframes / duration directly in this TSX file; hot-reloads on save.': '直接编辑这个 TSX 文件里的 verb / keyframes / duration；保存后自动热更新。',
  'Untitled classroom sound': '未命名课堂音效',
  'Edit the play(v, kit) synthesis parameters directly in this TSX file; hot-reloads on save.': '直接编辑这个 TSX 文件里的 play(v, kit) 合成参数；保存后自动热更新。',
} satisfies Record<string, string>