/**
 * Push-to-talk shortcut for chat inputs: hold Space in a focused input to start voice
 * recognition, release to finish. Quick taps of Space still produce an ordinary space
 * (inserted manually on keyup, because keydown is swallowed to keep the held key from
 * typing spaces into the input).
 *
 * Only active while the input is editable, STT is configured, and no other recording is
 * running. IME composition and modifier combinations are left to the browser.
 */
import { useCallback, useEffect, useRef } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { capsSttOn } from '../capabilities'
import { cancelRecording, clearVoiceMessage, startRecording, stopRecording, voiceState } from './session'

/** How long Space must be held before voice recognition starts (longer than a normal key tap, shorter than OS repeat delay in most cases) */
export const PUSH_TO_TALK_HOLD_MS = 350

export interface PushToTalkOptions {
  enabled: boolean
  /** Called on keyup of a short Space tap so the input inserts one normal space */
  onInsertSpace: () => void
  holdMs?: number
}

export interface PushToTalkHandlers {
  /** Call at the top of the input's keydown handler; true means the event is consumed */
  onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => boolean
  /** Call from the input's keyup handler */
  onKeyUp: (e: ReactKeyboardEvent<HTMLElement>) => boolean
  /** Call from the input's blur handler; cancels a pending / active push-to-talk run */
  onBlur: () => void
}

export function usePushToTalk({ enabled, onInsertSpace, holdMs = PUSH_TO_TALK_HOLD_MS }: PushToTalkOptions): PushToTalkHandlers {
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const insertRef = useRef(onInsertSpace)
  insertRef.current = onInsertSpace
  const stateRef = useRef({ holding: false, activated: false, timer: 0 })

  /** Release the recording this shortcut started; cancel if the mic is still opening so it cannot start after the key is up */
  const releaseRecording = useCallback(() => {
    const phase = voiceState().phase
    if (phase === 'recording') void stopRecording()
    else if (phase === 'idle') cancelRecording()
  }, [])

  const abort = useCallback(() => {
    const st = stateRef.current
    if (st.timer) {
      window.clearTimeout(st.timer)
      st.timer = 0
    }
    st.holding = false
    if (st.activated) {
      st.activated = false
      releaseRecording()
    }
  }, [releaseRecording])

  useEffect(() => {
    const onWindowBlur = () => abort()
    window.addEventListener('blur', onWindowBlur)
    return () => {
      window.removeEventListener('blur', onWindowBlur)
      abort()
    }
  }, [abort])

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLElement>): boolean => {
      if (e.key !== ' ' && e.code !== 'Space') return false
      const st = stateRef.current
      if (st.holding) {
        // Swallow auto-repeat keydowns while the key is held; otherwise they would type spaces
        e.preventDefault()
        return true
      }
      if (!enabledRef.current || e.nativeEvent.isComposing) return false
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false
      if (!capsSttOn()) return false
      // Another recording / decode owns the session: let the existing microphone shortcut handle Space
      const phase = voiceState().phase
      if (phase === 'recording' || phase === 'working') return false
      e.preventDefault()
      st.holding = true
      st.activated = false
      st.timer = window.setTimeout(() => {
        st.timer = 0
        if (!st.holding) return
        st.activated = true
        clearVoiceMessage()
        void startRecording()
      }, holdMs)
      return true
    },
    [holdMs],
  )

  const onKeyUp = useCallback((e: ReactKeyboardEvent<HTMLElement>): boolean => {
    if (e.key !== ' ' && e.code !== 'Space') return false
    const st = stateRef.current
    if (!st.holding) return false
    e.preventDefault()
    const hadTimer = st.timer !== 0
    if (hadTimer) {
      window.clearTimeout(st.timer)
      st.timer = 0
    }
    const activated = st.activated
    st.holding = false
    st.activated = false
    if (!activated) {
      // Short tap: the keydown was swallowed, so place the single space here
      if (hadTimer) insertRef.current()
      return true
    }
    releaseRecording()
    return true
  }, [releaseRecording])

  return { onKeyDown, onKeyUp, onBlur: abort }
}