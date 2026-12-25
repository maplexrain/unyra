/*
 * This file owns the bottom control bar's **button row**: play/pause and time display,
 * left selection/subtitle/segment and right-notes drawer toggles, volume group (mute
 * toggle + hover slider), subtitle menu (track switch / external import / timeline
 * nudge / font size ratio), speed menu (preset tiers and ±0.1 nudge), screenshot,
 * horizontal mirror, fullscreen.
 * Moved verbatim from the control-bar button row block in VideoPlayer.tsx (styles and
 * comments untouched); the presentational component takes props per item and inline
 * callbacks per repo convention.
 */

import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'
import {
  BookOpen,
  Camera,
  Captions,
  Check,
  FlipHorizontal,
  Gauge,
  ListTree,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  Upload,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { t } from '../../i18n'
import { formatClock } from '../../video/transcript'
import type { Transcript, TranscriptSegment } from '../../video/types'
import { SPEED_PRESETS } from './videoPlayerShared'

export interface VideoControlBarProps {
  isPlaying: boolean
  /** Play/pause toggle */
  togglePlay: () => void
  currentTime: number
  effectiveDuration: number
  /** Left selection/subtitle/segment drawer toggle (omitted when no list; button not drawn) */
  onToggleLeftOverlay?: () => void
  leftOverlayOpen: boolean
  /** Right notes panel toggle */
  onToggleRightOverlay?: () => void
  rightOverlayOpen: boolean
  /** Volume control group */
  isMuted: boolean
  volume: number
  volumeHovered: boolean
  setVolumeHovered: (v: boolean) => void
  toggleMute: () => void
  changeVolume: (val: number) => void
  /** Subtitle menu */
  subtitleMenuOpen: boolean
  setSubtitleMenuOpen: (v: boolean) => void
  /** When the subtitle menu opens, close the speed menu (the two are mutually exclusive) */
  setSpeedMenuOpen: (v: boolean) => void
  subtitleTrack: 'off' | 'builtin' | 'external'
  setSubtitleTrack: (track: 'off' | 'builtin' | 'external') => void
  transcript?: Transcript | null
  externalSegments: TranscriptSegment[]
  externalName: string
  subtitleOffsetMs: number
  setSubtitleOffsetMs: Dispatch<SetStateAction<number>>
  subtitleScale: number
  changeSubtitleScale: (scale: number) => void
  /** Hidden subtitle import input hook (the input itself stays in the facade) */
  fileInputRef: RefObject<HTMLInputElement | null>
  /** Speed menu */
  speedMenuOpen: boolean
  playbackRate: number
  changePlaybackRate: (rate: number) => void
  /** Right-side function buttons */
  takeScreenshot: () => void
  isMirrored: boolean
  toggleMirror: () => void
  isFullscreen: boolean
  toggleFullscreen: () => void
}

export function VideoControlBar({
  isPlaying,
  togglePlay,
  currentTime,
  effectiveDuration,
  onToggleLeftOverlay,
  leftOverlayOpen,
  onToggleRightOverlay,
  rightOverlayOpen,
  isMuted,
  volume,
  volumeHovered,
  setVolumeHovered,
  toggleMute,
  changeVolume,
  subtitleMenuOpen,
  setSubtitleMenuOpen,
  setSpeedMenuOpen,
  subtitleTrack,
  setSubtitleTrack,
  transcript,
  externalSegments,
  externalName,
  subtitleOffsetMs,
  setSubtitleOffsetMs,
  subtitleScale,
  changeSubtitleScale,
  fileInputRef,
  speedMenuOpen,
  playbackRate,
  changePlaybackRate,
  takeScreenshot,
  isMirrored,
  toggleMirror,
  isFullscreen,
  toggleFullscreen,
}: VideoControlBarProps) {
  const speedMenuRef = useRef<HTMLDivElement>(null)

  // Click blank space or press Escape to close the speed panel.
  useEffect(() => {
    if (!speedMenuOpen) return
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (speedMenuRef.current && !speedMenuRef.current.contains(e.target as Node)) {
        setSpeedMenuOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSpeedMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [speedMenuOpen, setSpeedMenuOpen])

  return (
    <div className="mt-1 flex items-center justify-between text-white/90">
      {/* Left: play/pause and time display */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={togglePlay}
          title={isPlaying ? t('Pause (Space)') : t('Play (Space)')}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-white/90 transition hover:bg-white/20 hover:text-white"
        >
          {isPlaying ? <Pause size={17} className="fill-white" /> : <Play size={17} className="ml-0.5 fill-white" />}
        </button>

        <div className="flex items-center gap-1 font-mono text-[12px] text-white/80">
          <span className="text-white">{formatClock(currentTime * 1000)}</span>
          <span className="text-white/40">/</span>
          <span>{formatClock(effectiveDuration * 1000)}</span>
        </div>
      </div>

      {/* Right-side control group */}
      <div className="flex items-center gap-1.5">
        {/* Left drawer toggle: episodes / subtitles / segments */}
        {onToggleLeftOverlay && (
          <button
            type="button"
            onClick={onToggleLeftOverlay}
            title={leftOverlayOpen ? t('Collapse list panel (Tab)') : t('Expand list panel (Tab)')}
            aria-expanded={leftOverlayOpen}
            className={
              'flex h-8 items-center gap-1.5 px-2.5 rounded-lg text-[11.5px] transition hover:bg-white/20 ' +
              (leftOverlayOpen ? 'bg-white/25 text-seal font-medium' : 'text-white/80 hover:text-white')
            }
          >
            <ListTree size={15} />
            <span>{t('Episodes / subtitles / segments')}</span>
            <kbd className="hidden sm:inline rounded bg-white/10 px-1 py-0.5 text-[9px] font-mono text-white/60">Tab</kbd>
          </button>
        )}

        {/* Right notes panel toggle */}
        {onToggleRightOverlay && (
          <button
            type="button"
            onClick={onToggleRightOverlay}
            title={rightOverlayOpen ? t('Collapse notes (double-tap Shift)') : t('Expand notes (double-tap Shift)')}
            aria-expanded={rightOverlayOpen}
            className={
              'flex h-8 items-center gap-1.5 px-2.5 rounded-lg text-[11.5px] transition hover:bg-white/20 ' +
              (rightOverlayOpen ? 'bg-white/25 text-seal font-medium' : 'text-white/80 hover:text-white')
            }
          >
            <BookOpen size={15} />
            <span>{t('Note')}</span>
            <kbd className="hidden sm:inline rounded bg-white/10 px-1 py-0.5 text-[9px] font-mono text-white/60">Shift ×2</kbd>
          </button>
        )}

        {/* Volume control group */}
        <div
          onMouseEnter={() => setVolumeHovered(true)}
          onMouseLeave={() => setVolumeHovered(false)}
          className="relative flex items-center"
        >
          <button
            type="button"
            onClick={toggleMute}
            title={isMuted ? t('Unmute (M)') : t('Mute (M)')}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/20 hover:text-white"
          >
            {isMuted || volume === 0 ? (
              <VolumeX size={17} />
            ) : volume < 0.5 ? (
              <Volume1 size={17} />
            ) : (
              <Volume2 size={17} />
            )}
          </button>

          {/* Volume slider (expands on hover) */}
          <div
            className={`flex items-center overflow-hidden transition-all duration-200 ${
              volumeHovered ? 'w-20 opacity-100 mr-2' : 'w-0 opacity-0'
            }`}
          >
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={isMuted ? 0 : volume}
              onChange={(e) => changeVolume(parseFloat(e.target.value))}
              className="h-1 w-20 cursor-pointer accent-seal"
              title={t('Volume {0}%', String(Math.round((isMuted ? 0 : volume) * 100)))}
            />
          </div>
        </div>

        {/* External subtitle control: expands on hover (per user decision; no click required anymore) */}
        <div
          className="relative"
          onMouseEnter={() => {
            setSubtitleMenuOpen(true)
            setSpeedMenuOpen(false)
          }}
          onMouseLeave={() => setSubtitleMenuOpen(false)}
        >
          <button
            type="button"
            title={t('Subtitle settings')}
            className={`flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-medium transition hover:bg-white/20 ${
              subtitleTrack !== 'off' ? 'bg-white/15 text-seal font-semibold' : 'text-white/80'
            }`}
          >
            <Captions size={15} />
            <span>{subtitleTrack === 'off' ? t('Subtitles') : t('CC On')}</span>
          </button>

          {/* Subtitle menu panel */}
          {subtitleMenuOpen && (
            <div className="absolute right-0 bottom-full mb-2 w-52 rounded-xl border border-white/15 bg-card/95 p-2 text-ink shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95">
              <div className="px-2 py-1 text-[11px] font-semibold text-ink-faint">
                {t('Subtitle tracks')}
              </div>

              <button
                type="button"
                onClick={() => {
                  setSubtitleTrack('off')
                  setSubtitleMenuOpen(false)
                }}
                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[12px] text-ink hover:bg-line/50"
              >
                <span>{t('Turn off subtitles')}</span>
                {subtitleTrack === 'off' && <Check size={13} className="text-seal" />}
              </button>

              {transcript?.segments?.length ? (
                <button
                  type="button"
                  onClick={() => {
                    setSubtitleTrack('builtin')
                    setSubtitleMenuOpen(false)
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[12px] text-ink hover:bg-line/50"
                >
                  <span className="truncate">
                    {t('Built-in / Transcript subtitles')}
                    {transcript.language ? ` (${transcript.language})` : ''}
                  </span>
                  {subtitleTrack === 'builtin' && <Check size={13} className="text-seal" />}
                </button>
              ) : null}

              {externalSegments.length ? (
                <button
                  type="button"
                  onClick={() => {
                    setSubtitleTrack('external')
                    setSubtitleMenuOpen(false)
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[12px] text-ink hover:bg-line/50"
                >
                  <span className="truncate" title={externalName}>
                    {t('External: {0}', externalName || t('Custom subtitles'))}
                  </span>
                  {subtitleTrack === 'external' && <Check size={13} className="text-seal" />}
                </button>
              ) : null}

              <div className="my-1 border-t border-line/60" />

              {/* Import local external subtitles button */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[12px] font-medium text-seal hover:bg-seal/10"
              >
                <Upload size={13} />
                <span>{t('Import external subtitles (.srt/.vtt)')}</span>
              </button>

              {/* Timeline sync offset */}
              {subtitleTrack !== 'off' && (
                <div className="mt-1 pt-1 border-t border-line/60">
                  <div className="flex items-center justify-between px-2 text-[10.5px] text-ink-faint">
                    <span>{t('Offset adjustment')}</span>
                    <span className="font-mono text-seal">
                      {subtitleOffsetMs > 0 ? `+${subtitleOffsetMs}ms` : `${subtitleOffsetMs}ms`}
                    </span>
                  </div>
                  <div className="mt-1 grid grid-cols-4 gap-1 px-1">
                    <button
                      type="button"
                      onClick={() => setSubtitleOffsetMs((v) => v - 500)}
                      className="rounded bg-line/40 py-0.5 text-center font-mono text-[10px] text-ink hover:bg-line"
                    >
                      -0.5s
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubtitleOffsetMs(0)}
                      className="flex items-center justify-center rounded bg-line/40 py-0.5 text-center font-mono text-[10px] text-ink hover:bg-line"
                      title={t('Reset')}
                    >
                      <RotateCcw size={10} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubtitleOffsetMs((v) => v + 500)}
                      className="rounded bg-line/40 py-0.5 text-center font-mono text-[10px] text-ink hover:bg-line"
                    >
                      +0.5s
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubtitleOffsetMs((v) => v + 1000)}
                      className="rounded bg-line/40 py-0.5 text-center font-mono text-[10px] text-ink hover:bg-line"
                    >
                      +1s
                    </button>
                  </div>
                </div>
              )}

              {/* Subtitle font-size scale */}
              {subtitleTrack !== 'off' && (
                <div className="mt-1 pt-1 border-t border-line/60">
                  <div className="flex items-center justify-between px-2 text-[10.5px] text-ink-faint">
                    <span>{t('Subtitle size')}</span>
                    <span className="font-mono text-seal font-medium">{subtitleScale}x</span>
                  </div>
                  <div className="mt-1 grid grid-cols-4 gap-1 px-1">
                    {[
                      { label: t('Small'), scale: 0.8 },
                      { label: t('Standard'), scale: 1.0 },
                      { label: t('Large'), scale: 1.25 },
                      { label: t('Extra large'), scale: 1.5 },
                    ].map((item) => (
                      <button
                        key={item.scale}
                        type="button"
                        onClick={() => changeSubtitleScale(item.scale)}
                        className={`rounded py-0.5 text-center text-[10px] transition ${
                          subtitleScale === item.scale
                            ? 'bg-seal text-white font-medium shadow-xs'
                            : 'bg-line/40 text-ink hover:bg-line'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Speed menu: pinned open on click, high z-index; closes after picking a rate or clicking away */}
        <div ref={speedMenuRef} className="relative z-50">
          <button
            type="button"
            onClick={() => {
              setSpeedMenuOpen(!speedMenuOpen)
              if (!speedMenuOpen) {
                setSubtitleMenuOpen(false)
              }
            }}
            title={t('Playback rate')}
            className={`flex h-8 min-w-[42px] items-center justify-center rounded-lg px-2 text-[12px] font-medium transition cursor-pointer select-none ${
              speedMenuOpen
                ? 'bg-white/25 text-seal font-semibold'
                : 'text-white/80 hover:bg-white/20 hover:text-white'
            }`}
          >
            <span>{playbackRate === 1.0 ? t('Speed') : `${playbackRate}x`}</span>
          </button>

          {/* Speed selection panel */}
          {speedMenuOpen && (
            <div className="absolute right-0 bottom-full mb-3 w-48 rounded-2xl border border-line/80 dark:border-white/15 bg-card/95 text-ink shadow-2xl backdrop-blur-xl ring-1 ring-black/5 dark:ring-white/10 p-2.5 z-50 animate-in fade-in zoom-in-95 duration-150 select-none">
              <div className="flex items-center justify-between px-1 pb-2 border-b border-line/60">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-soft">
                  <Gauge size={13} className="text-seal" />
                  <span>{t('Speed')}</span>
                </div>
                <span className="font-mono text-[11.5px] font-bold text-seal bg-seal/10 dark:bg-seal/25 px-1.5 py-0.5 rounded">
                  {playbackRate}x
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1 py-2">
                {SPEED_PRESETS.map((rate) => {
                  const active = playbackRate === rate
                  return (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => {
                        changePlaybackRate(rate)
                        setSpeedMenuOpen(false)
                      }}
                      className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11.5px] font-mono transition-all cursor-pointer ${
                        active
                          ? 'bg-seal text-white font-semibold shadow-xs'
                          : 'text-ink hover:bg-line/50 dark:hover:bg-white/10'
                      }`}
                    >
                      <span>{rate === 1.0 ? '1.0x' : `${rate}x`}</span>
                      {active && <Check size={12} className="stroke-[2.5]" />}
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center justify-between border-t border-line/60 pt-2 px-0.5 gap-1">
                <button
                  type="button"
                  onClick={() => changePlaybackRate(playbackRate - 0.1)}
                  disabled={playbackRate <= 0.25}
                  className="flex-1 rounded-md py-1 text-center font-mono text-[11px] text-ink-soft hover:bg-line/60 hover:text-ink disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer"
                  title={t('Decrease 0.1x')}
                >
                  -0.1
                </button>
                <button
                  type="button"
                  onClick={() => {
                    changePlaybackRate(1.0)
                    setSpeedMenuOpen(false)
                  }}
                  className="flex-1 rounded-md py-1 text-center text-[11px] text-ink-soft hover:bg-line/60 hover:text-ink transition cursor-pointer"
                  title={t('Reset to 1.0x speed')}
                >
                  {t('Normal')}
                </button>
                <button
                  type="button"
                  onClick={() => changePlaybackRate(playbackRate + 0.1)}
                  disabled={playbackRate >= 3.0}
                  className="flex-1 rounded-md py-1 text-center font-mono text-[11px] text-ink-soft hover:bg-line/60 hover:text-ink disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer"
                  title={t('Increase 0.1x')}
                >
                  +0.1
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Screenshot current frame */}
        <button
          type="button"
          onClick={takeScreenshot}
          title={t('Screenshot (save frame & copy to clipboard)')}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/20 hover:text-white"
        >
          <Camera size={16} />
        </button>

        {/* Horizontal mirror flip */}
        <button
          type="button"
          onClick={toggleMirror}
          title={isMirrored ? t('Disable mirror') : t('Flip horizontally')}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition hover:bg-white/20 ${
            isMirrored ? 'bg-white/20 text-seal' : 'text-white/80 hover:text-white'
          }`}
        >
          <FlipHorizontal size={16} />
        </button>

        {/* Fullscreen toggle */}
        <button
          type="button"
          onClick={toggleFullscreen}
          title={isFullscreen ? t('Exit fullscreen (F)') : t('Fullscreen (F)')}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/20 hover:text-white"
        >
          {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
        </button>
      </div>
    </div>
  )
}
