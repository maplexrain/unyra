import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, ListTree } from 'lucide-react'
import { countOutline, flattenOutline, type OutlineNode } from '../../lib/outline'
import { renderInline } from '../../lib/markdown'
import { t } from '../../i18n'

interface Props {
  /** Body outline tree (see lib/outline) */
  items: OutlineNode[]
  /** Which heading the viewport currently rests on (-1 = not reached the first heading yet) */
  activeIndex: number
  /** Click an entry: hand it to the document list to ease-scroll to that heading */
  onJump: (index: number) => void
  /** After the jump, close the overlay */
  onDismiss: () => void
  /** Exiting: play the close animation (see motion.css's moji-tip-out), close direction opposite the open */
  closing?: boolean
}

/**
 * Heading outline overlay: **pops out from the floating group's button on the right of
 * the document area** (entry in DocFloat), a card floating over the body listing all
 * headings in the current markdown; click one to jump to that section.
 *
 * It used to live permanently left of the body (a narrow sidebar with a 'pin' feature);
 * now it degrades to an on-demand tip: a permanent column is too heavy for short
 * documents and takes space on long ones, while 'see what this document has, jump to a
 * section' is something done only occasionally. Expand/collapse and level guide lines are
 * unchanged — the outline itself looks the same; only when it appears has changed.
 *
 * Headings with children can collapse; collapsed state is recorded by heading index,
 * because the body re-extracts the outline on every streaming update and node objects
 * are fresh each time, so using the object as a key fails immediately.
 */
export default function DocOutline({ items, activeIndex, onJump, onDismiss, closing = false }: Props) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(() => new Set())
  const rows = useMemo(() => flattenOutline(items, collapsed), [items, collapsed])
  const total = useMemo(() => countOutline(items), [items])
  const navRef = useRef<HTMLElement | null>(null)

  /**
   * Headings need to 'render once more' to look right: the outline extracts source text;
   * if a heading holds a formula, it sits there as $…$ (see lib/outline's headingText).
   * Here parse results are cached by line number — expanding/collapsing re-renders this
   * pane, and re-parsing the formula every time is wasted effort.
   */
  const htmlOf = useMemo(() => {
    const map = new Map<number, string>()
    for (const row of rows) map.set(row.index, renderInline(row.text))
    return map
  }, [rows])

  const toggle = (index: number) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.delete(index)) return next
      next.add(index)
      return next
    })

  const jump = (index: number) => {
    onJump(index)
    onDismiss()
  }

  /**
   * Bring the current heading back when it scrolls out of the overlay's visible range.
   * We do not use scrollIntoView: that scrolls every ancestor container along (the whole
   * page moves); here letting the list scroll itself is enough. offsetTop is relative to
   * the card (nav is not a positioned element); subtract nav's own offsetTop to get the
   * in-list position.
   */
  useEffect(() => {
    const nav = navRef.current
    const el = nav?.querySelector<HTMLElement>('[data-active="true"]')
    if (!nav || !el) return
    const top = el.offsetTop - nav.offsetTop
    const bottom = top + el.offsetHeight
    if (top < nav.scrollTop) nav.scrollTop = top - 6
    else if (bottom > nav.scrollTop + nav.clientHeight) nav.scrollTop = bottom - nav.clientHeight + 6
    // After rows change (expand/collapse) the current entry's position also changes; realign together
  }, [activeIndex, rows])

  return (
    /*
     * The outer layer only handles positioning and the bubble's little triangle; rounded
     * corners, border and crop are on the inner card — overflow-hidden would crop the
     * protruding triangle, so the two must be separate. Card background shares the body's
     * base color (bg-card), so it reads as 'a bubble rising out of the document' rather
     * than a floating white sheet; open animation in motion.css's .moji-tip-pop.
     */
    <div
      className={`no-print absolute left-full top-0 ml-2 z-30 ${closing ? 'moji-outline-out' : 'moji-outline-pop'}`}
    >
      <span
        aria-hidden="true"
        className="absolute -left-[5px] top-2.5 z-10 h-2.5 w-2.5 rotate-45 border-l border-b border-line bg-card"
      />
      <div className="flex max-h-[min(60vh,480px)] w-[280px] flex-col overflow-hidden rounded-none border border-line bg-card shadow-[0_10px_30px_rgba(31,27,23,0.16)]">
      <header className="flex shrink-0 items-center gap-1.5 border-b border-line px-2.5 py-2 select-none">
        <ListTree size={13} className="shrink-0 text-seal" />
        <span className="truncate text-[11.5px] font-medium tracking-wide text-ink">{t('Headings on this page')}</span>
        <span className="ml-auto rounded bg-line/40 px-1.5 py-0.2 text-[10px] font-mono text-ink-faint">{total}</span>
      </header>

      <nav ref={navRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {rows.map((row, idx) => {
          const active = row.index === activeIndex
          const expanded = !collapsed.has(row.index)
          const indent = (row.depth - 1) * 14
          return (
            <div
              key={row.index}
              className="relative moji-outline-row"
              style={{
                paddingLeft: `${indent}px`,
                animationDelay: `${Math.min(idx * 16, 160)}ms`,
              }}
            >
              {/* Hierarchy guide line: a vertical rule beyond the indentation, so deep headings still show which they belong to */}
              {row.depth > 1 && (
                <span
                  className="pointer-events-none absolute inset-y-0 w-px bg-line"
                  style={{ left: `${indent - 8}px` }}
                  aria-hidden="true"
                />
              )}
              <div className="flex items-start">
                {row.hasChildren ? (
                  <button
                    type="button"
                    title={expanded ? t('Collapse subsections') : t('Expand subsections')}
                    aria-expanded={expanded}
                    onClick={() => toggle(row.index)}
                    className="mt-[3px] flex h-4 w-[18px] shrink-0 items-center justify-center rounded-none text-ink-faint transition hover:bg-line/70 hover:text-ink moji-press cursor-pointer"
                  >
                    {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>
                ) : (
                  <span className="w-[18px] shrink-0" aria-hidden="true" />
                )}
                <button
                  type="button"
                  data-active={active ? 'true' : undefined}
                  title={row.text}
                  aria-current={active ? 'location' : undefined}
                  onClick={() => jump(row.index)}
                  className={`relative min-w-0 flex-1 truncate rounded-none py-[3px] pl-1.5 pr-2 text-left transition moji-press cursor-pointer ${
                    row.depth === 1 ? 'text-[12.5px]' : 'text-[12px]'
                  } ${
                    active
                      ? 'bg-seal/10 font-medium text-seal-deep pl-2.5'
                      : 'text-ink-soft hover:bg-line/50 hover:text-ink'
                  }`}
                >
                  {active && (
                    <span
                      className="pointer-events-none absolute left-0 inset-y-1 w-[2.5px] bg-seal rounded-full"
                      aria-hidden="true"
                    />
                  )}
                  {/* Content comes from renderInline (already passed DOMPurify); formulas render the same as in the body.
                      Inline formulas are one size smaller in the outline; scaling with the font keeps them from stretching the row */}
                  <span
                    className="moji-outline-label [&_.katex]:text-[0.94em]"
                    dangerouslySetInnerHTML={{ __html: htmlOf.get(row.index) ?? row.text }}
                  />
                </button>
              </div>
            </div>
          )
        })}
      </nav>
      </div>
    </div>
  )
}
