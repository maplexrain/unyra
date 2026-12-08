/**
 * 划词菜单的唯一事实来源：条目顺序 / 热键 / 图标形状 / 几何 / 配色。
 *
 * 三个渲染器都从这里取，各自只保留「怎么摆」和「点了做什么」：
 * - 文档页、PDF 页（React）：src/components/learn/selection/SelectionMenuCard.tsx
 * - 浏览器页（注入访客页面的脚本）：shared/webSelectionMenu.ts
 *
 * 为什么渲染器不合成一个：网页页签的菜单跑在**别人的页面**里，拿不到构建期的 React
 * 与图标库，也不该往页面里注入外部资源（离线、CSP 都会挂），只能是字符串拼出来的 DOM。
 * 所以统一在「定义」这一层，而不是硬凑成一个组件。
 */

export type SelectionItemKey = 'understand' | 'note' | 'ask' | 'mark'

export interface SelectionItemDef {
  key: SelectionItemKey
  /** 浏览器页回执给主进程的动作名 */
  action: 'selection:learn' | 'selection:note' | 'selection:ask' | 'selection:mark'
  /** 显示顺序 = 数字键，1 起 */
  hotkey: number
  /** i18n key（渲染前再 t()） */
  label: string
  /** 选区内已有标记时改用的文案 */
  labelMarked?: string
  /** 18×18 viewBox 里的 path 片段：React 与注入脚本共用同一份形状 */
  paths: string
}

/** 内联图标的公共属性：两侧都照这一串渲染，形状才对得上 */
export const SELECTION_ICON_ATTRS =
  'width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"'

export const SELECTION_ITEMS: readonly SelectionItemDef[] = [
  {
    key: 'understand',
    action: 'selection:learn',
    hotkey: 1,
    label: '了解',
    paths:
      '<path d="M9 13.2a3.3 3.3 0 1 0-1.9-6.1 3.3 3.3 0 0 0 1.9 6.1Z"/><path d="M7.7 15.2h2.6"/><path d="M9 1.6v1.4M3.4 3.4l1 1M14.6 3.4l-1 1M2 9h1.3M14.7 9H16"/>',
  },
  {
    key: 'note',
    action: 'selection:note',
    hotkey: 2,
    label: '注解',
    paths:
      '<path d="M12.3 2.9l2.2 2.2L6 13.6l-3 .8.8-3z"/><path d="M10.9 4.3l2.2 2.2"/>',
  },
  {
    key: 'ask',
    action: 'selection:ask',
    hotkey: 3,
    label: '询问',
    paths:
      '<path d="M15.2 10.6a2 2 0 0 1-2 2H6.4L3 15.2V5a2 2 0 0 1 2-2h8.2a2 2 0 0 1 2 2z"/><path d="M6.6 7h4.8M6.6 9.6h3.2"/>',
  },
  {
    key: 'mark',
    action: 'selection:mark',
    hotkey: 4,
    label: '标记',
    labelMarked: '取消标记',
    paths: '<path d="M4.2 11.6l2-4.4 4.6-4.6 3 3-4.6 4.6z"/><path d="M3 15.4h7.4"/>',
  },
]

/** 菜单几何（px）：注入脚本只能写字面量，React 侧也只能从这里取，免得两边差几像素 */
export const SELECTION_METRICS = {
  /** 卡片宽 */
  width: 292,
  /** 卡片圆角 */
  radius: 8,
  /** 卡片内边距 */
  pad: 4,
  /** 动作行按钮高 */
  itemHeight: 32,
  /** 动作行字号 */
  itemFont: 11.5,
  /** 顶部选中文字预览字号 */
  previewFont: 10.5,
  /** 输入框 / 结果正文字号 */
  bodyFont: 12,
  /** 输入区内边距（与卡片里的 px-2 py-1.5 对应） */
  editorPaddingY: 6,
  editorPaddingX: 8,
  /** 输入区里「返回 / 保存」按钮的高度与字号 */
  editorActionHeight: 28,
  /** 菜单与选区的间距 */
  gapToSelection: 8,
  /** 与视口边缘的最小间距 */
  viewportMargin: 8,
} as const

/** 主题配色：注入脚本拿颜色值，React 侧仍走 Tailwind token；数值以这里为准 */
export const SELECTION_PALETTE = {
  light: {
    border: 'rgba(31,27,23,0.16)',
    background: '#fffdf9',
    shadow: 'rgba(31,27,23,0.24)',
    divider: 'rgba(31,27,23,0.10)',
    preview: 'rgba(31,27,23,0.52)',
    close: 'rgba(31,27,23,0.40)',
  },
  dark: {
    border: 'rgba(255,255,255,0.16)',
    background: '#26221e',
    shadow: 'rgba(0,0,0,0.36)',
    divider: 'rgba(255,255,255,0.10)',
    preview: 'rgba(243,239,232,0.58)',
    close: 'rgba(243,239,232,0.45)',
  },
} as const

/**
 * 内置条目按「能不能了解」筛一遍，顺序与热键原样保留。
 * 「已标记」只改文案（labelMarked），不动条目，所以不参与筛选。
 */
export function builtinSelectionItems(opts: { understand: boolean }): SelectionItemDef[] {
  return SELECTION_ITEMS.filter((it) => it.key !== 'understand' || opts.understand).map((it) => ({ ...it }))
}
