/**
 * Hook for showing / hiding the zoom HUD (the percentage badge shown briefly while scrolling or
 * zooming with buttons).
 * Split out of PdfDocView (2026-11-14): after the diagnostic layer was added, the main
 * component hit the file-size limit.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

const HUD_MS = 900

export function usePdfZoomHud(): { visible: boolean; trigger: () => void } {
  const [visible, setVisible] = useState(false)
  const timerRef = useRef<number | null>(null)

  const trigger = useCallback(() => {
    setVisible(true)
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
    }
    timerRef.current = window.setTimeout(() => {
      setVisible(false)
      timerRef.current = null
    }, HUD_MS)
  }, [])

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  return { visible, trigger }
}
