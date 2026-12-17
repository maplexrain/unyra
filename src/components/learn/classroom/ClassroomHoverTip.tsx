import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

export interface ClassroomHoverTipProps {
  trigger: ReactNode
  children: ReactNode
  panelClassName?: string
}

/**
 * Hover/focus-triggered settings tip shared by the classroom control bar.
 * The trigger's click behavior stays independent (e.g. quick mute / subtitle toggle);
 * hovering or keyboard-focusing it reveals the settings panel.
 */
export default function ClassroomHoverTip({
  trigger,
  children,
  panelClassName = 'w-72',
}: ClassroomHoverTipProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const openNow = useCallback(() => {
    clearCloseTimer()
    setOpen(true)
  }, [clearCloseTimer])

  const scheduleClose = useCallback(() => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setOpen(false)
    }, 120)
  }, [clearCloseTimer])

  useEffect(() => clearCloseTimer, [clearCloseTimer])

  return (
    <div
      ref={rootRef}
      className="relative flex items-center"
      onMouseEnter={openNow}
      onMouseLeave={scheduleClose}
      onFocusCapture={openNow}
      onBlurCapture={(e) => {
        const next = e.relatedTarget as Node | null
        if (!next || !rootRef.current?.contains(next)) {
          clearCloseTimer()
          setOpen(false)
        }
      }}
    >
      {trigger}
      {open && (
        <div className="absolute bottom-full right-0 z-50 pb-2">
          <div
            role="dialog"
            className={`rounded-2xl bg-card/95 border border-line/80 shadow-2xl backdrop-blur-md text-ink select-none p-3.5 space-y-3.5 animate-in fade-in zoom-in-95 duration-150 ${panelClassName}`}
          >
            {children}
          </div>
        </div>
      )}
    </div>
  )
}