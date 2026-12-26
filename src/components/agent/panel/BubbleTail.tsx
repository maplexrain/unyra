/**
 * The little triangle that ties a message bubble to its avatar.
 *
 * Ordinary text bubbles already draw a rotated square inside their own box. Card-shaped
 * messages (agent settings, an embedded browser page, ask / setting cards) have `overflow:
 * hidden` rounded shells, so their tail cannot live inside the card: it would be clipped. This
 * component sits next to the card instead, in the message's content column, and points at the
 * avatar.
 *
 * Tone picks the fill, `bordered` adds the hairline stroke the card shells carry. The shape is an
 * SVG rather than a CSS border triangle so the two slanted edges can be stroked without drawing a
 * seam across the card's own border.
 */
export type BubbleTailTone = 'user' | 'agent' | 'card'

const FILL: Record<BubbleTailTone, string> = {
  user: 'var(--color-bubble-user)',
  agent: 'var(--color-bubble-agent)',
  card: 'var(--color-card)',
}

export function BubbleTail({
  side,
  tone,
  bordered = false,
  className = '',
}: {
  /** Which edge of the bubble the avatar sits on */
  side: 'left' | 'right'
  tone: BubbleTailTone
  /** Match a card shell's hairline border */
  bordered?: boolean
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      data-bubble-tail={side}
      className={
        'pointer-events-none absolute top-3 z-[1] h-3.5 w-[10px] ' +
        (side === 'left' ? '-left-[9px]' : '-right-[9px]') +
        (className ? ' ' + className : '')
      }
    >
      <svg
        viewBox="0 0 10 14"
        width="10"
        height="14"
        className="block h-full w-full"
        style={{ transform: side === 'right' ? 'scaleX(-1)' : undefined }}
      >
        <path d="M10 0 L0 7 L10 14 Z" fill={FILL[tone]} />
        {bordered ? (
          <path
            d="M10 0 L0 7 L10 14"
            fill="none"
            stroke="var(--color-line)"
            strokeWidth={1}
            strokeLinejoin="round"
          />
        ) : null}
      </svg>
    </span>
  )
}