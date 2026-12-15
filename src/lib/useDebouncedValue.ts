/**
 * Hand the value to downstream only after it settles.
 *
 * This is for heavy rendering work: laying out a whole `.tex` file takes hundreds of milliseconds;
 * if it were retypeset on every keystroke in the editor, typing itself would stutter (preview cannot
 * keep up and the cursor lags). Waiting a short pause before computing makes no difference to
 * what you see, and the typing feel comes back.
 *
 * When `enabled` is false, the value passes through unchanged; callers do not pay a debounce for
 * lightweight content (markdown).
 */
import { useEffect, useState } from 'react'

export function useDebouncedValue<T>(value: T, delay: number, enabled = true): T {
  const [settled, setSettled] = useState(value)

  useEffect(() => {
    if (!enabled) {
      setSettled(value)
      return
    }
    const timer = window.setTimeout(() => setSettled(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay, enabled])

  return enabled ? settled : value
}
