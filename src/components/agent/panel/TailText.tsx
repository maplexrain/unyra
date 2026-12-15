/**
 * Single-line tail text: when text overflows the available width, keep the left edge fixed
 * and show the end.
 *
 * Plain `truncate` cuts the end off; in streaming output the user keeps seeing the start, so
 * information stays at the old position. Here, after measuring overflow, the inner block
 * shifts left so the tail lands exactly on the container's left edge and new characters keep
 * pushing left — visually a line that keeps scrolling the newest tail characters out on the
 * left.
 */
import { useLayoutEffect, useRef, useState } from 'react'

export function TailText({
  text,
  className = '',
  title,
}: {
  text: string
  className?: string
  title?: string
}) {
  const outerRef = useRef<HTMLSpanElement>(null)
  const innerRef = useRef<HTMLSpanElement>(null)
  const [shift, setShift] = useState(0)

  useLayoutEffect(() => {
    const outer = outerRef.current
    const inner = innerRef.current
    if (!outer || !inner) return

    const measure = () => {
      const overflow = inner.scrollWidth - outer.clientWidth
      setShift(overflow > 0 ? -overflow : 0)
    }
    measure()

    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(outer)
    ro.observe(inner)
    return () => ro.disconnect()
  }, [text])

  return (
    <span
      ref={outerRef}
      data-work-inline-tail="true"
      data-tail-shift={shift}
      title={title ?? text}
      className={'block min-w-0 flex-1 overflow-hidden whitespace-nowrap text-left ' + className}
    >
      <span
        ref={innerRef}
        className="inline-block max-w-none will-change-transform"
        style={shift ? { transform: `translateX(${shift}px)` } : undefined}
      >
        {text}
      </span>
    </span>
  )
}
