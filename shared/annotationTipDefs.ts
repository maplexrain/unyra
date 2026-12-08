/**
 * 注解悬浮卡（hover tip）的唯一事实来源：尺寸 / 间距 / 字号 / 阴影 / 类名。
 *
 * 三个使用方，各自只保留「怎么摆」：
 * - 文档正文：src/lib/annotation/popup.ts（命令式 DOM，浮层是全局单例）
 * - PDF 页：src/components/learn/pdf/PdfExplain.tsx（React，tip 是绝对定位）
 * - 浏览器页：shared/webMarks.ts（注入访客页面的脚本，只能是字符串 + 内联样式）
 *
 * 之所以不能合并成一个组件：网页页签的 tip 跑在**别人的页面**里，拿不到构建期的
 * React 与应用的 CSS token，只能内联样式；文档浮层则是命令式 DOM（它要拼进
 * Typora 渲染出的正文，且是单例）。所以统一在「定义」这一层。
 *
 * 应用内（文档 / PDF）的数值通过 CSS 变量落地（见 annotation.css 与
 * src/lib/annotation/tipVars.ts），避免 CSS 与 TS 各写一份数字。
 */
export type AnnotTipKind = 'note' | 'understand'

export const ANNOT_TIP = {
  /** 注解（笔记）浮层宽度：内容多，给宽一点 */
  noteWidth: 340,
  /** 了解浮层宽度：一两句短释义 */
  understandWidth: 300,
  /** 浮层与术语 / 标记之间的间距 */
  gap: 10,
  /** 与视口边缘的最小间距 */
  viewportMargin: 8,
  /** 箭头边长（正方形旋转 45°） */
  arrowSize: 8,
  /** 箭头贴边的内缩（-5px 让箭头压住边框） */
  arrowInset: 5,
  /** 箭头水平方向离气泡两端的最小距离 */
  arrowMinInset: 12,
  radius: 10,
  paddingY: 8,
  paddingX: 11,
  /** 笔记正文区的内边距（内容多，稍宽一点） */
  bodyPaddingY: 9,
  bodyPaddingX: 12,
  /** 笔记正文区圆角（比外壳小 1px，贴合边框内侧） */
  noteBodyRadius: 9,
  fontSize: 12.5,
  lineHeight: 1.65,
  /** 长注解正文的最大高度（视口高度的百分比） */
  maxHeightVh: 46,
  shadow: '0 10px 30px rgba(0, 0, 0, 0.22)',
} as const

/** 类名：文档浮层、PDF tip 共用同一套；网页脚本用同样结构但类名只作标记 */
export const ANNOT_TIP_CLASS = {
  root: 'moji-anno-pop',
  /** 笔记可交互（停留、点「修改」） */
  interactive: 'moji-anno-pop-interactive',
  body: 'moji-anno-body',
  /** 独立定位的箭头（文档浮层，浮层本身 overflow:hidden） */
  arrow: 'moji-anno-arrow',
  /** 贴在气泡内部、随气泡一起定位的箭头（PDF） */
  arrowInline: 'moji-anno-arrow-inline',
  acts: 'moji-anno-acts',
} as const

export function annotTipWidth(kind: AnnotTipKind): number {
  return kind === 'note' ? ANNOT_TIP.noteWidth : ANNOT_TIP.understandWidth
}

/**
 * 应用内 CSS 变量（annotation.css 只引用变量，不再写死数字）。
 * 由 src/lib/annotation/tipVars.ts 在启动时写入 documentElement。
 */
export function annotTipCssVars(): Record<string, string> {
  const m = ANNOT_TIP
  return {
    '--annot-tip-w-note': `${m.noteWidth}px`,
    '--annot-tip-w-under': `${m.understandWidth}px`,
    '--annot-tip-radius': `${m.radius}px`,
    '--annot-tip-pad': `${m.paddingY}px ${m.paddingX}px`,
    '--annot-tip-body-pad': `${m.bodyPaddingY}px ${m.bodyPaddingX}px`,
    '--annot-tip-body-radius': `${m.noteBodyRadius}px`,
    '--annot-tip-font': `${m.fontSize}px`,
    '--annot-tip-line': `${m.lineHeight}`,
    '--annot-tip-shadow': m.shadow,
    '--annot-tip-arrow': `${m.arrowSize}px`,
    '--annot-tip-arrow-inset': `${m.arrowInset}px`,
    '--annot-tip-arrow-edge': `${m.arrowMinInset}px`,
    '--annot-tip-max-h': `${m.maxHeightVh}vh`,
  }
}
