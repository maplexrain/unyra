/**
 * Group-chat composer voice helpers: the live text sink and the hold-Space push-to-talk
 * bridge. Kept outside GroupChatPanel (already at the 1000-line ceiling) as its own module.
 */
import { useCallback } from 'react'
import type { RefObject } from 'react'
import type { VoiceSink } from '../../../lib/voice/session'
import { usePushToTalk, type PushToTalkHandlers } from '../../../lib/voice/usePushToTalk'

export interface GroupComposerTextRefs {
  inputRef: RefObject<HTMLTextAreaElement | null>
  textRef: RefObject<string>
  caretRef: RefObject<number>
  voiceSpanRef: RefObject<{ start: number; end: number } | null>
  setText: (next: string) => void
  setCaret: (next: number) => void
}

/** A segment replaces the previously landed same-segment text in the group composer wholesale. */
export function useGroupVoiceSink({
  inputRef,
  textRef,
  caretRef,
  voiceSpanRef,
  setText,
  setCaret,
}: GroupComposerTextRefs): () => VoiceSink | null {
  return useCallback((): VoiceSink | null => {
    if (!inputRef.current) return null
    return {
      update(next) {
        const prev = textRef.current
        const span = voiceSpanRef.current
        const start = span ? span.start : Math.min(caretRef.current, prev.length)
        const end = span ? Math.min(span.end, prev.length) : start
        const updated = prev.slice(0, start) + next + prev.slice(end)
        const nextCaret = start + next.length
        textRef.current = updated
        caretRef.current = nextCaret
        voiceSpanRef.current = { start, end: nextCaret }
        setText(updated)
        setCaret(nextCaret)
        requestAnimationFrame(() => {
          const el = inputRef.current
          if (!el) return
          el.focus()
          el.setSelectionRange(nextCaret, nextCaret)
        })
      },
      commit() {
        voiceSpanRef.current = null
      },
    }
  }, [inputRef, textRef, caretRef, voiceSpanRef, setText, setCaret])
}

export interface GroupComposerPushToTalkOptions extends GroupComposerTextRefs {
  enabled: boolean
  setActivePick: (next: number) => void
  setForcePicker: (next: boolean) => void
  setSuppressPicker: (next: boolean) => void
  setError: (next: string) => void
}

/** Hold Space in the focused group textarea for voice input; a short tap inserts one space in place. */
export function useGroupComposerPushToTalk({
  enabled,
  inputRef,
  textRef,
  caretRef,
  voiceSpanRef,
  setText,
  setCaret,
  setActivePick,
  setForcePicker,
  setSuppressPicker,
  setError,
}: GroupComposerPushToTalkOptions): PushToTalkHandlers {
  const onInsertSpace = useCallback(() => {
    const current = textRef.current
    const el = inputRef.current
    const start = Math.max(0, Math.min(el?.selectionStart ?? caretRef.current, current.length))
    const end = Math.max(start, Math.min(el?.selectionEnd ?? start, current.length))
    const next = current.slice(0, start) + ' ' + current.slice(end)
    const nextCaret = start + 1
    textRef.current = next
    caretRef.current = nextCaret
    voiceSpanRef.current = null
    setText(next)
    setCaret(nextCaret)
    setActivePick(0)
    setForcePicker(false)
    setSuppressPicker(false)
    setError('')
    requestAnimationFrame(() => {
      const box = inputRef.current
      if (!box) return
      box.focus()
      box.setSelectionRange(nextCaret, nextCaret)
    })
  }, [inputRef, textRef, caretRef, voiceSpanRef, setText, setCaret, setActivePick, setForcePicker, setSuppressPicker, setError])
  return usePushToTalk({ enabled, onInsertSpace })
}