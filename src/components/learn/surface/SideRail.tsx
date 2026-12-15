/**
 * Shared shell for the side toolbar (used by file browsing pages).
 *
 * The three pages each drew their own vertical rail: DocFloat for the document page
 * (floating top-left of the tab), PdfOcrRail for PDFs, AnnotRail for web tabs — all 40px
 * wide, all a column of 28px icons, but container style and position were written three
 * times; changing one width or stroke touched three files. Here we collect only the
 * **shell**:
 *
 * - `float`: floats top-left of the tab (document page), taking no body column;
 * - `column`: a real column in the page layout (web tab), holding the width and not
 *   covering the body;
 * - `overlay`: a strip overlaying the left edge of the page (PDF; body still starts at 0,
 *   rail pressed against the far left).
 *
 * What goes in the rail is each page's own business (annotation stats, OCR progress, mode
 * switch…), but button size, square corners, hover and pressed states are unified here.
 * `RailButton` is for ordinary icon buttons; buttons with a progress ring or special
 * colors are still drawn by each page and placed inside SideRail.
 */
import type { CSSProperties, MouseEvent, ReactNode } from 'react'

export type SideRailVariant = 'float' | 'column' | 'overlay'

/** Product convention: the three rails share the same width */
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
  /** Each page's own data-* markers (drag geometry, tests and style anchors all read them) */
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

/** Plain icon button: square corners, 28px, faint hover background, pressed state with outline + seal color */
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
  /** Special color (e.g. Vim's green) replaces ACTIVE only when pressed; idle keeps the unified scheme */
  activeClassName?: string
  /** Extra classes (things like a size badge that only some buttons carry) */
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
