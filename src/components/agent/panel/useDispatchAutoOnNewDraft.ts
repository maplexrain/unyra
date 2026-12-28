import { useEffect, useRef } from 'react'

/**
 * The composer is cleared one microtask AFTER the bridge accepts a message, so right after
 * sending the first render still sees `dispatchAsk` together with the just-sent draft text.
 * That is not "the user started typing the next sentence": wait until the composer has been
 * empty once for this ask, and only then treat later non-empty text as typing a new message.
 */
export function useDispatchAutoOnNewDraft(
  dispatchAskId: string | null,
  text: string,
  onAuto?: () => void,
): void {
  const settledIdRef = useRef<string | null>(null)
  useEffect(() => {
    if (!dispatchAskId) {
      settledIdRef.current = null
      return
    }
    if (!text.trim()) {
      settledIdRef.current = dispatchAskId
      return
    }
    if (settledIdRef.current === dispatchAskId) onAuto?.()
  }, [dispatchAskId, text, onAuto])
}