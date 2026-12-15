/*
 * This file owns the exam-period screen-focus monitoring — the window blur / focus events.
 *
 * Semantics recorded (sensitive area): only focus loss and refocus during `running` (exam
 * in progress) count as a screen switch; each timestamp is emitted back to the main window
 * as-is (blurStart / blurEnd) for persistence. Count and duration are recorded on the
 * main-window side for the mentor to review — this side does not aggregate, conclude, or
 * disturb the user. Focus changes in intro (exam not started) and settled (wrapped up)
 * stages are not recorded.
 *
 * Moved verbatim from the 'screen monitoring' block in ExamWindow.tsx (comments carried
 * along), folded into a XxxDeps single-object logic hook per this repo's convention; the
 * host (useExamSession) passes the bridge and running in.
 */
import { useEffect, useRef } from 'react'
import type { NativeBridge } from '../../lib/native'

/** Minimum capabilities the host must provide to the focus guard */
export interface ExamGuardDeps {
  /** Bridge on the exam window side: blurStart / blurEnd are emitted back to the main window through here */
  guest: NativeBridge['examGuest'] | null
  /** Whether an exam is in progress (only focus changes during running count as a screen switch) */
  running: boolean
}

/* ---------- Screen focus monitoring ---------- */

export function useExamGuard({ guest, running }: ExamGuardDeps): void {
  const focusedRef = useRef(true)

  useEffect(() => {
    const onBlur = (): void => {
      focusedRef.current = false
      if (running) guest?.emit({ type: 'blurStart', at: Date.now() })
    }
    const onFocus = (): void => {
      focusedRef.current = true
      if (running) guest?.emit({ type: 'blurEnd', at: Date.now() })
    }
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
    }
  }, [guest, running])
}
