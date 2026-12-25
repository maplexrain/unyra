/**
 * Microphone button in the composer and the small timer while recording.
 *
 * Interaction and visual spec:
 * 1. Tap the mic to start recording; recognized text is written into the composer in
 *    chunks directly (no preview popup, no buffer);
 * 2. While recording, a red dot and timer light up on the left of the button; tapping
 *    it, pressing space / Enter all end this segment; Esc discards;
 * 3. Recognition and audio buffering restraint live in lib/voice/session (chunking, 3s
 *    silence drops the buffer); this file only draws;
 * 4. Error notices auto-dismiss, sit above the button, and do not cover the input area.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { Loader2, X } from 'lucide-react'
import {
  cancelRecording,
  clearVoiceMessage,
  setVoiceSink,
  startRecording,
  stopRecording,
  subscribeVoice,
  voiceState,
  type VoiceSink,
} from '../../../lib/voice/session'
import { capsSttOn, subscribeCapabilities } from '../../../lib/capabilities'
import { t } from '../../../i18n'
import { spawnInkRipple } from '../../../lib/motion'

/** Mic: a rounded-rect head + a bracket arc + a stem. Drawn on a 24 grid, scaled by size */
function MicGlyph({ size, filled }: { size: number; filled: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect
        x="9"
        y="3"
        width="6"
        height="11"
        rx="3"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M12 18v3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M8.5 21h7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

function clock(seconds: number): string {
  const s = Math.floor(seconds)
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

const subscribe = (cb: () => void) => subscribeVoice(cb)

interface Props {
  /**
     * Is this the composer in front of us.
     * Tabs are keepalive: every panel mounts a mic; only the visible one can register its
     * receiver — otherwise transcribed text would land in another page's composer (the
     * landing slot is a module-level single slot).
     */
  active?: boolean
  /**
     * Create a 'live writer': the composer side owns two things —
     * replace the previously written same-segment text with this segment's full text; close
     * up when this segment is finalized.
     */
  makeSink: () => VoiceSink | null
}

export default function MicButton({ makeSink, active = true }: Props) {
  const state = useSyncExternalStore(subscribe, voiceState)
  // Whether voice recognition is connected (capability config read reactively: after changing the settings page, the mic button appears / disappears immediately)
  const sttOn = useSyncExternalStore(subscribeCapabilities, capsSttOn)
  const recording = state.phase === 'recording'
  const working = state.phase === 'working'
  const hasError = state.phase === 'error' && !!state.message

  // Register the writer with the session; unregister on background / unmount (unregister only applies to the last registration)
  useEffect(() => {
    if (!active) return
    const next = makeSink()
    if (!next) return
    return setVoiceSink(next)
  }, [makeSink, active])

  /**
     * Shortcuts while recording: space or Enter ends, Esc cancels.
     * Use capture phase and prevent default: keep keystrokes from entering the editor and
     * causing conflicts.
     */
  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.code === 'Space' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault()
        e.stopPropagation()
        void stopRecording()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        cancelRecording()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording])

  if (!sttOn) return null

  const title = recording
    ? t('Recording ({0}) — press Space/Enter or click again to finish, Esc to discard', clock(state.seconds))
    : working
      ? t('Transcribing…')
      : t('Voice input: click to start, or hold Space in the input box; speech is typed into the input box')

  return (
    <div className="relative flex items-center gap-1">
      {/* Small error toast bar */}
      {hasError && (
        <div className="absolute bottom-full right-0 mb-2 z-50 flex w-[280px] items-start gap-2 rounded-xl border border-warn/40 bg-card/95 p-2.5 text-[11px] leading-snug text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)] backdrop-blur-md">
          <span className="flex-1 text-warn">{state.message}</span>
          <button
            type="button"
            onClick={clearVoiceMessage}
            className="shrink-0 p-0.5 text-ink-faint hover:text-ink transition"
            title={t('Close')}
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/*
        Recording timer: a red dot + seconds. It also doubles as an "end" button —
        the text is already in the composer; this only decides when to wrap up, no separate preview area.
      */}
      {recording && (
        <button
          type="button"
          onClick={() => void stopRecording()}
          title={t('Done (Space / Enter)')}
          className="flex h-7 items-center gap-1.5 rounded-md bg-seal/10 px-2 text-[11px] tabular-nums text-seal-deep transition moji-press hover:bg-seal/15"
        >
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-seal opacity-70" />
            {/* The bigger the sound, the larger it grows: after dropping the preview popup, this enlargement is the 'it is listening' feedback */}
            <span
              className="relative inline-flex h-1.5 w-1.5 rounded-full bg-seal transition-transform duration-100"
              style={{ transform: 'scale(' + (1 + Math.min(0.8, state.level * 6)).toFixed(2) + ')' }}
            />
          </span>
          {clock(state.seconds)}
        </button>
      )}

      {/* Main microphone button */}
      <button
        type="button"
        title={title}
        aria-label={title}
        aria-pressed={recording}
        onClick={(e) => {
          spawnInkRipple(e)
          if (recording) {
            void stopRecording()
            return
          }
          if (working) return
          clearVoiceMessage()
          void startRecording()
        }}
        className={
          'relative flex h-7 w-7 items-center justify-center rounded-md transition moji-press ' +
          (recording
            ? 'bg-seal/15 text-seal ring-2 ring-seal/40 shadow-sm moji-mic-active'
            : working
              ? 'text-ink-faint'
              : 'text-ink-soft hover:bg-line/40 hover:text-seal')
        }
      >
        {working ? (
          <Loader2 size={15} className="animate-spin text-ink-faint" />
        ) : (
          <MicGlyph size={15} filled={recording} />
        )}
      </button>
    </div>
  )
}
