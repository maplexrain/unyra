/**
 * 中文词典分片（title-attrs.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
export default {
  'Remove from summary card (does not delete the node or change its connections)': '从归纳卡移除（不删除节点，也不改它的连线）',
  'Drag a link from here: connects to this embedded node\'s own downstream': '从这里拉线：接的是这个被归纳节点自己的下游',
  'Copy to clipboard (Ctrl+C)': '复制到剪贴板 (Ctrl+C)',
  'Save image (Ctrl+S)': '保存图片 (Ctrl+S)',
  'Close pinned image (Esc / double-click)': '关闭贴图 (Esc / 双击)',
  'Can\'t open': '打不开',
  'Plugin web page': '插件网页',
  'Collapse code block': '折叠代码块',
  'Expand code block': '展开代码块',
  'Label not found: {0}': '未找到标签 {0}',
  'Click to view this workflow\'s parameters and full instructions': '点开看这次工作流的参数与完整指令',
  'Click again to confirm deletion': '再次点击确认删除',
  'Relative aliases: @files/… maps to the files area, @goal/… maps to the goal root; bare relative paths still resolve with the legacy docs layout': '相对别名：@files/… 目标文件区、@goal/… 目标根目录；裸相对路径仍按旧 docs 布局解析',
  'Schedule (click to view today\'s items and schedule)': '日程安排（点开查看今日事项与排程）',
} satisfies Record<string, string>