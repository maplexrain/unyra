import type { PlaybackStatus, SubtitleStyleConfig } from '../../../learn/classroom/types'
import ClassroomSubtitleMenu from './ClassroomSubtitleMenu'
import ClassroomSfxMenu from './ClassroomSfxMenu'
import ClassroomHoverTip from './ClassroomHoverTip'
import {
  Play,
  Pause,
  RotateCcw,
  SkipBack,
  SkipForward,
  Maximize,
  Minimize,
  Gauge,
  Check,
} from 'lucide-react'
import { t } from '../../../i18n'

export interface ClassroomControlsProps {
  status: PlaybackStatus
  playbackRate: number
  onTogglePlay: () => void
  onPrevBeat: () => void
  onNextBeat: () => void
  onSetRate: (rate: number) => void
  onReplay: () => void
  isFullscreen: boolean
  onToggleFullscreen: () => void
  showSubtitle: boolean
  onToggleSubtitle: () => void
  subtitleStyle: SubtitleStyleConfig
  onChangeSubtitleStyle: (patch: Partial<SubtitleStyleConfig>) => void
}

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 2.0]

export default function ClassroomControls({
  status,
  playbackRate,
  onTogglePlay,
  onPrevBeat,
  onNextBeat,
  onSetRate,
  onReplay,
  isFullscreen,
  onToggleFullscreen,
  showSubtitle,
  onToggleSubtitle,
  subtitleStyle,
  onChangeSubtitleStyle,
}: ClassroomControlsProps) {
  const isPlaying = status === 'playing'
  const isEnded = status === 'ended'

  return (
    <div className="relative z-40 flex items-center justify-between px-4 py-2 border-t border-line/40 bg-card/90 backdrop-blur-md select-none shrink-0">
      {/* Left: core playback controls */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onPrevBeat}
          title={t('Previous beat')}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft hover:bg-line/60 hover:text-ink transition cursor-pointer"
        >
          <SkipBack size={16} />
        </button>

        {isEnded ? (
          <button
            type="button"
            onClick={onReplay}
            title={t('Restart lesson')}
            className="flex h-8.5 w-8.5 items-center justify-center rounded-lg bg-seal text-white hover:bg-seal-deep shadow-xs transition cursor-pointer"
          >
            <RotateCcw size={16} />
          </button>
        ) : (
          <button
            type="button"
            onClick={onTogglePlay}
            title={isPlaying ? t('Pause (Space)') : t('Play (Space)')}
            className="flex h-8.5 w-8.5 items-center justify-center rounded-lg bg-seal text-white hover:bg-seal-deep shadow-xs transition cursor-pointer"
          >
            {isPlaying ? <Pause size={17} /> : <Play size={17} className="ml-0.5" />}
          </button>
        )}

        <button
          type="button"
          onClick={onNextBeat}
          title={t('Next beat')}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft hover:bg-line/60 hover:text-ink transition cursor-pointer"
        >
          <SkipForward size={16} />
        </button>

        {/* Status indicator caption */}
        <div className="ml-2 text-[12px] font-mono text-ink-faint">
          {status === 'playing'
            ? t('Playing...')
            : status === 'paused'
            ? t('Paused')
            : status === 'ended'
            ? t('Finished')
            : t('Ready')}
        </div>
      </div>

      {/* Right: playback settings and fullscreen */}
      <div className="flex items-center gap-2">
        {/* Playback speed: button stays compact, hover shows the speed options */}
        <ClassroomHoverTip
          panelClassName="w-32"
          trigger={
            <button
              type="button"
              title={t('Playback speed')}
              aria-label={t('Playback speed')}
              className="flex h-8 items-center gap-1.5 px-2.5 rounded-lg border border-line/40 text-[12px] font-semibold text-ink-soft hover:bg-line/50 hover:text-ink transition cursor-pointer"
            >
              <Gauge size={14} />
              <span>{playbackRate}x</span>
            </button>
          }
        >
          <div className="space-y-1">
            {SPEED_OPTIONS.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => onSetRate(rate)}
                aria-pressed={playbackRate === rate}
                className={`flex w-full items-center justify-between px-2 py-1 rounded-lg text-[12px] font-semibold transition cursor-pointer ${
                  playbackRate === rate
                    ? 'bg-seal/15 text-seal'
                    : 'text-ink-soft hover:bg-line/50 hover:text-ink'
                }`}
              >
                <span>{rate}x</span>
                {playbackRate === rate && <Check size={12} />}
              </button>
            ))}
          </div>
        </ClassroomHoverTip>

        {/* Subtitle quick toggle + hover style settings */}
        <ClassroomSubtitleMenu
          showSubtitle={showSubtitle}
          onToggleSubtitle={onToggleSubtitle}
          subtitleStyle={subtitleStyle}
          onChangeSubtitleStyle={onChangeSubtitleStyle}
        />

        {/* Sound quick toggle + hover volume settings */}
        <ClassroomSfxMenu />

        {/* Fullscreen toggle */}
        <button
          type="button"
          onClick={onToggleFullscreen}
          title={isFullscreen ? t('Exit fullscreen') : t('Fullscreen')}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-line/40 text-ink-soft hover:bg-line/50 hover:text-ink transition cursor-pointer"
        >
          {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
        </button>
      </div>
    </div>
  )
}