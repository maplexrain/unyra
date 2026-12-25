/**
 * The TTS read-aloud button on an AI message bubble.
 *
 * One click calls the unified TTS adapter manager to speak; while speaking the state shows a
 * dynamic highlight and rhythmic cue, and clicking again stops it.
 */

import { memo } from 'react'
import { Volume2, Square, Loader2 } from 'lucide-react'
import { useTTS } from '../../lib/tts'
import { ttsModeOf } from '../../lib/capabilities'
import { t } from '../../i18n'

interface Props {
  text: string
}

export const MessageSpeakButton = memo(function MessageSpeakButton({ text }: Props) {
  const { currentText, state, speak, stop } = useTTS()
  const off = ttsModeOf() === 'off'

  const isCurrent = currentText === text
  const isPlaying = isCurrent && state === 'playing'
  const isLoading = isCurrent && state === 'loading'

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (isPlaying || isLoading) {
      stop()
      return
    }
    try {
      await speak(text)
    } catch (err) {
      console.warn('[TTS] Speak failed:', err)
    }
  }

  if (off) return null

  return (
    <button
      type="button"
      title={isPlaying ? t('Stop reading') : isLoading ? t('Preparing audio...') : t('Read aloud')}
      onClick={handleClick}
      className={`flex h-6 items-center justify-center rounded px-1.5 transition cursor-pointer ${
        isPlaying
          ? 'text-seal bg-seal/10 font-medium'
          : isLoading
            ? 'text-ink-faint animate-spin'
            : 'text-ink-faint hover:bg-line/70 hover:text-ink'
      }`}
    >
      {isLoading ? (
        <Loader2 size={12} className="animate-spin" />
      ) : isPlaying ? (
        <Square size={12} className="fill-current" />
      ) : (
        <Volume2 size={12} />
      )}
    </button>
  )
})
