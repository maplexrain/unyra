/**
 * 统一的侧边工具栏外壳（文件浏览页共用）。
 *
 * 三个页面原本各画一条竖栏：文档页的 DocFloat（浮在页签左上）、PDF 的 PdfOcrRail、
 * 网页页签的 AnnotRail——宽度都是 40px、都是一列 28px 的图标，但容器样式与位置各写一遍，
 * 改一处宽度/描边要改三个文件。这里只收**外壳**：
 *
 * - `float`：浮在页签左上（文档页），不占正文一列；
 * - `column`：页面布局里实打实的一列（网页页签），占住宽度、不遮正文；
 * - `overlay`：贴在页面左缘的一条覆盖层（PDF，正文仍从 0 起排，栏压在最左侧）。
 *
 * 栏里放什么是各页自己的事（注解统计、OCR 进度、模式切换……），但按钮的尺寸、
 * 直角、悬停与按下态在这里统一。`RailButton` 给普通图标按钮用；带进度环、
 * 特殊配色的按钮仍由各页自绘，套在 SideRail 里即可。
 */
import type { CSSProperties, MouseEvent, ReactNode } from 'react'

export type SideRailVariant = 'float' | 'column' | 'overlay'

/** 产品口径：三条栏同宽 */
export const SIDE_RAIL_W = 40

const SHELL: Record<SideRailVariant, string> = {
  float: 'no-print absolute left-3 top-2.5 z-20',
  column: 'no-print relative z-30 flex h-full shrink-0 flex-col items-center gap-1 border-r border-line/70 bg-card/95 py-2 backdrop-blur-sm select-none',
  overlay:
    'no-print absolute left-0 top-0 bottom-0 z-30 flex flex-col items-center gap-1 border-r border-line/70 bg-card/95 py-2 backdrop-blur-sm select-none',
}

export function SideRail({
  variant = 'column',
  width,
  className = '',
  style,
  attrs,
  children,
}: {
  variant?: SideRailVariant
  width?: number
  className?: string
  style?: CSSProperties
  /** 各页自己的 data-* 标记（拖拽几何、测试与样式锚点都认它） */
  attrs?: Record<string, string>
  children: ReactNode
}) {
  if (variant === 'float') {
    return (
      <div data-side-rail="float" className={`${SHELL.float} ${className}`} style={style} {...attrs}>
        <div className="flex flex-col items-center gap-1">{children}</div>
      </div>
    )
  }
  return (
    <div
      data-side-rail={variant}
      className={`${SHELL[variant]} ${className}`}
      style={{ width: width ?? SIDE_RAIL_W, ...style }}
      {...attrs}
    >
      {children}
    </div>
  )
}

/** 普通图标按钮：直角、28px、悬停淡底、按下态描边+印章色 */
const BASE =
  'relative flex h-7 w-7 items-center justify-center rounded-none border transition disabled:cursor-not-allowed'
const IDLE = 'border-transparent text-ink-soft hover:bg-line/50 hover:text-ink'
const ACTIVE = 'border-seal/50 bg-seal/15 text-seal shadow-xs'
const DISABLED = 'disabled:opacity-35'

export function RailButton({
  title,
  active = false,
  disabled = false,
  expanded,
  pressed,
  activeClassName,
  className = '',
  onClick,
  onMouseEnter,
  onMouseLeave,
  children,
}: {
  title: string
  active?: boolean
  disabled?: boolean
  expanded?: boolean
  pressed?: boolean
  /** 特殊配色（如 Vim 的绿）只在按下时替换 ACTIVE，空闲仍是统一那套 */
  activeClassName?: string
  /** 附加类（字号徽标这类只在个别按钮上的东西） */
  className?: string
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`${BASE} ${disabled ? `${DISABLED} border-transparent text-ink-faint/60` : active ? (activeClassName ?? ACTIVE) : IDLE} ${className}`}
    >
      {children}
    </button>
  )
}
