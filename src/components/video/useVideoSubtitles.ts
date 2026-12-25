/*
 * This file owns VideoPlayer's **subtitle system** — track selection (off / built-in /
 * external), external subtitle file import (.srt / .vtt / .json), timeline offset and font-size
 * scale (remembered settings), and the reset action that clears the previous episode's external
 * subtitles on stream switch.
 * Moved over unchanged from the subtitle block in VideoPlayer.tsx (comments came with it);
 * Toast hints and external-load callbacks are passed in through a Deps single object per repo
 * convention. The per-frame activeCue computation stays in the facade (it follows currentTime).
 */

import { useCallback, useState } from 'react'
import { t } from '../../i18n'
import { parseSubtitleFile, toTranscript } from '../../video/subtitles'
import type { Transcript, TranscriptSegment } from '../../video/types'
import { SUBTITLE_SCALE_STORAGE_KEY, readStoredSubtitleScale } from './videoPlayerShared'

/** Minimal capabilities the subtitle system needs from the host */
export interface VideoSubtitleDeps {
  /** Floating Toast at the top of the player (used for import success / failure and font-size adjustment) */
  showToast: (msg: string) => void
  /** Hand a Transcript back to the host after external subtitle parsing succeeds (the host uses it for transcription / summary) */
  onExternalSubtitleLoaded?: (transcript: Transcript) => void
}

/**
 * Subtitle system: track and external-subtitle state, import, timeline offset and font-size
 * scale, and the reset action that clears the previous episode's external subtitles on stream
 * switch (clearExternalSubtitles).
 */
export function useVideoSubtitles({ showToast, onExternalSubtitleLoaded }: VideoSubtitleDeps) {
  // Subtitle system
  const [subtitleTrack, setSubtitleTrack] = useState<'off' | 'builtin' | 'external'>('builtin')
  const [externalSegments, setExternalSegments] = useState<TranscriptSegment[]>([])
  const [externalName, setExternalName] = useState<string>('')
  const [subtitleOffsetMs, setSubtitleOffsetMs] = useState(0) // Subtitle time offset
  const [subtitleScale, setSubtitleScale] = useState(readStoredSubtitleScale) // Subtitle font-size scale factor

  // Subtitle font-size scale fine adjustment
  const changeSubtitleScale = useCallback((scale: number) => {
    setSubtitleScale(scale)
    try {
      localStorage.setItem(SUBTITLE_SCALE_STORAGE_KEY, String(scale))
    } catch {
      // Ignore the error
    }
    showToast(t('Subtitle size: {0}x', String(scale)))
  }, [showToast])

  // Import external subtitle file (.srt / .vtt / .json)
  const handleSubtitleFile = useCallback(
    (file: File) => {
      const reader = new FileReader()
      reader.onload = (e) => {
        const content = String(e.target?.result ?? '')
        const parsed = parseSubtitleFile(content, file.name)
        if (!parsed.length) {
          showToast(t('No valid subtitles parsed from file'))
          return
        }
        setExternalSegments(parsed)
        setExternalName(file.name)
        setSubtitleTrack('external')
        setSubtitleOffsetMs(0)
        showToast(t('Loaded external subtitles: {0} cues in total', String(parsed.length)))

        if (onExternalSubtitleLoaded) {
          onExternalSubtitleLoaded(toTranscript(parsed, file.name))
        }
      }
      reader.onerror = () => {
        showToast(t('Failed to read subtitle file'))
      }
      reader.readAsText(file, 'utf-8')
    },
    [onExternalSubtitleLoaded, showToast],
  )

  /**
   * External subtitles belong to the previous episode: clear them on stream switch, so someone
   * else's subtitles are not hung on the new episode.
   * (The four inline statements from the old src-change effect, moved over verbatim: the track
   * falls back to built-in rather than hard-switching off.)
   */
  const clearExternalSubtitles = useCallback(() => {
    setExternalSegments([])
    setExternalName('')
    setSubtitleOffsetMs(0)
    setSubtitleTrack((mode) => (mode === 'external' ? 'builtin' : mode))
  }, [])

  return {
    subtitleTrack,
    setSubtitleTrack,
    externalSegments,
    externalName,
    subtitleOffsetMs,
    setSubtitleOffsetMs,
    subtitleScale,
    changeSubtitleScale,
    handleSubtitleFile,
    clearExternalSubtitles,
  }
}
