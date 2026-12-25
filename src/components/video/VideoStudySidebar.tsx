/**
 * Video tab · left overlay (VideoStudyTab split module):
 * expanded / collapsed by tab:
 * - Height shrink: top-[40px] bottom-[56px], fully clearing the top title bar and bottom
 *   control bar to avoid overlap;
 * - Style: no radius, no border, no mask gradient, background blur down to 2px;
 * - Three vertical rows split, height weight ratio 1:1:1, equal height (1 episode list, 1
 *   subtitle list, 1 video chapters).
 *
 * Moved over unchanged from the leftOverlay block in VideoStudyTab.tsx (comments came with it),
 * reduced to a presentational component with props item by item; source switch / seek /
 * chapter generation go through facade inline callbacks — onResolveSource has video.fields
 * filled by the facade before runResolve; the three list mount refs are owned by useVideoStudy
 * and passed in to mount.
 */

import type { RefObject } from 'react'
import { Captions, ListTree, ListVideo, Loader2, RotateCcw, X } from 'lucide-react'
import { spawnInkRipple } from '../../lib/motion'
import { t } from '../../i18n'
import { formatClock } from '../../video/transcript'
import type { TranscriptSegment, VideoSource } from '../../video/types'
import type { VideoChapter } from '../../learn/types'

interface Props {
  /** Whether the overlay is expanded (tab switch / player button switch) */
  open: boolean
  /** Current resolution result: episode / page list and title */
  source: VideoSource | null
  /** Resolving: disable the episode / page switch buttons */
  busy: boolean
  /** Transcript segment */
  segments: TranscriptSegment[]
  /** Which subtitle row the playback is on */
  activeIdx: number
  /** Current source's chapter rows */
  chapterRows: VideoChapter[]
  /** Which chapter playback falls in */
  activeChapterIdx: number
  /** Chapters generating (disabled, spinner) */
  chaptersBusy: boolean
  /** Total transcript subtitle character count: used to cap 50,000 chars to avoid context explosion */
  totalTranscriptChars: number
  /** Whether usable subtitles exist */
  hasTranscript: boolean
  /** Notice copy for subtitle fetch failure / missing; null = no extra notice */
  transcriptNote: string | null
  /** Subtitle list scroll-container mount point: used for subtitle-follow scrolling */
  listRef: RefObject<HTMLDivElement | null>
  /** Subtitle row mount point (by row order) */
  rowRefs: RefObject<Array<HTMLDivElement | null>>
  /** Chapter list container mount point */
  chapterListRef: RefObject<HTMLDivElement | null>
  /** Collapse the overlay */
  onClose: () => void
  /** Switch to a source (collection item / split P): the facade fills video.fields then runs runResolve */
  onResolveSource: (source: string) => void
  /** Jump to the given millisecond */
  onSeekMs: (ms: number) => void
  /** Manually generate chapters or re-chapter */
  onRunChapters: (force?: boolean) => void
}

export default function VideoStudySidebar({
  open,
  source,
  busy,
  segments,
  activeIdx,
  chapterRows,
  activeChapterIdx,
  chaptersBusy,
  totalTranscriptChars,
  hasTranscript,
  transcriptNote,
  listRef,
  rowRefs,
  chapterListRef,
  onClose,
  onResolveSource,
  onSeekMs,
  onRunChapters,
}: Props) {
  return (
    <div
      className={
        'absolute left-0 top-[40px] bottom-[56px] z-20 flex w-[340px] max-w-[46vw] flex-col overflow-hidden bg-black/85 text-white backdrop-blur-[2px] shadow-2xl transition-all duration-200 ' +
        (open ? 'opacity-100 translate-x-0 pointer-events-auto' : 'opacity-0 -translate-x-4 pointer-events-none')
      }
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* First row (weight 1): episode list */}
      <div className="flex flex-1 min-h-0 flex-col bg-white/[0.02]">
        <div className="flex shrink-0 items-center justify-between px-3 pt-2 pb-1 bg-white/[0.02]">
          <div className="flex items-center gap-1.5 min-w-0">
            <ListVideo size={14} className="text-pink-400 shrink-0" />
            <span className="text-[12px] font-semibold text-white/95 truncate">
              {source?.collection ? t('Collection / episodes') : t('Episode list')}
            </span>
            {source?.pages && (
              <span className="rounded bg-white/10 px-1.5 py-0.2 text-[10px] text-white/60 shrink-0">
                {source.pages.length}P
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            title={t('Collapse list (Tab)')}
            className="rounded p-1 text-white/50 hover:bg-white/10 hover:text-white transition cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {source?.collection && (
            <div className="pb-2">
              <div className="px-2 pb-0.5 pt-1 text-[10.5px] font-medium text-white/50">
                {t('Collection')} · {source.collection.name}
              </div>
              {source.collection.items.map((item) => (
                <button
                  key={item.source}
                  type="button"
                  title={item.title}
                  disabled={busy}
                  onClick={() => onResolveSource(item.source)}
                  className={
                    'flex w-full items-center gap-2 rounded px-2 py-1 text-left transition cursor-pointer disabled:opacity-50 ' +
                    (item.current ? 'bg-pink-500/25 text-white font-medium' : 'text-white/80 hover:bg-white/10')
                  }
                >
                  <span className="min-w-0 flex-1 truncate text-[11.5px]">{item.title}</span>
                  <span
                    className={
                      'shrink-0 font-mono text-[10px] ' +
                      (item.current ? 'text-pink-400 font-semibold' : 'text-white/50')
                    }
                  >
                    {item.durationMs ? formatClock(item.durationMs) : '--:--'}
                  </span>
                </button>
              ))}
            </div>
          )}

          {source?.pages && (
            <div>
              {source.collection && (
                <div className="px-2 pb-0.5 pt-1 text-[10.5px] font-medium text-white/50">
                  {t('Pages')} · {source.pages.length}
                </div>
              )}
              {source.pages.map((item) => (
                <button
                  key={item.source}
                  type="button"
                  title={item.title}
                  disabled={busy}
                  onClick={() => onResolveSource(item.source)}
                  className={
                    'flex w-full items-center gap-2 rounded py-1 pl-3 pr-2 text-left transition cursor-pointer disabled:opacity-50 ' +
                    (item.current ? 'bg-pink-500/25 text-white font-medium' : 'text-white/80 hover:bg-white/10')
                  }
                >
                  <span className="shrink-0 font-mono text-[10px] text-white/50">P{item.page}</span>
                  <span className="min-w-0 flex-1 truncate text-[11.5px]">{item.title}</span>
                  <span
                    className={
                      'shrink-0 font-mono text-[10px] ' +
                      (item.current ? 'text-pink-400 font-semibold' : 'text-white/50')
                    }
                  >
                    {item.durationMs ? formatClock(item.durationMs) : '--:--'}
                  </span>
                </button>
              ))}
            </div>
          )}

          {!source?.collection && !source?.pages && (
            <div className="flex h-full flex-col items-center justify-center p-3 text-center text-[11.5px] text-white/45">
              <span className="truncate max-w-[280px]">{source?.title ?? t('Single video')}</span>
            </div>
          )}
        </div>
      </div>

      {/* Second row (weight 1): subtitle list */}
      <div className="flex flex-1 min-h-0 flex-col border-t border-white/10">
        <div className="flex shrink-0 items-center justify-between px-3 pt-2 pb-1 bg-white/[0.02]">
          <div className="flex items-center gap-1.5 min-w-0">
            <Captions size={14} className="text-pink-400 shrink-0" />
            <span className="text-[12px] font-semibold text-white/95 truncate">{t('Subtitle list')}</span>
            {segments.length > 0 && (
              <span className="rounded bg-white/10 px-1.5 py-0.2 text-[10px] text-white/60 shrink-0">
                {segments.length}
              </span>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1" ref={listRef}>
          {segments.length ? (
            segments.map((seg, i) => (
              <div key={seg.startMs} ref={(el) => { rowRefs.current[i] = el }}>
                <button
                  type="button"
                  onClick={() => onSeekMs(seg.startMs)}
                  className={
                    'flex w-full items-start gap-2 rounded px-2 py-1.5 text-left transition cursor-pointer ' +
                    (i === activeIdx ? 'bg-pink-500/25 text-white' : 'text-white/80 hover:bg-white/10')
                  }
                >
                  <span
                    className={
                      'mt-px w-11 shrink-0 pt-px text-right font-mono text-[10.5px] ' +
                      (i === activeIdx ? 'text-pink-400 font-semibold' : 'text-white/50')
                    }
                  >
                    {formatClock(seg.startMs)}
                  </span>
                  <span
                    className={
                      'min-w-0 flex-1 text-[12px] leading-relaxed ' +
                      (i === activeIdx ? 'font-medium text-white' : 'text-white/85')
                    }
                  >
                    {seg.text}
                  </span>
                </button>
              </div>
            ))
          ) : (
            <div className="flex h-full items-center justify-center p-3 text-center text-[11.5px] text-white/50">
              {transcriptNote ?? t('No transcript available for this source.')}
            </div>
          )}
        </div>
      </div>

      {/* Third row (weight 1): video chapters */}
      <div className="flex flex-1 min-h-0 flex-col border-t border-white/10 bg-white/[0.01]">
        <div className="flex shrink-0 items-center justify-between px-3 pt-2 pb-1 bg-white/[0.02]">
          <div className="flex items-center gap-1.5 min-w-0">
            <ListTree size={14} className="text-pink-400 shrink-0" />
            <span className="text-[12px] font-semibold text-white/95 truncate">{t('Chapters')}</span>
            {chapterRows.length > 0 && (
              <span className="rounded bg-white/10 px-1.5 py-0.2 text-[10px] text-white/60 shrink-0">
                {chapterRows.length}
              </span>
            )}
          </div>
          {chaptersBusy ? (
            <span className="flex items-center gap-1 text-[10.5px] text-pink-300">
              <Loader2 size={11} className="animate-spin" />
              {t('Generating…')}
            </span>
          ) : hasTranscript && chapterRows.length > 0 ? (
            <button
              type="button"
              onClick={(e) => {
                spawnInkRipple(e)
                onRunChapters(true)
              }}
              title={t('Regenerate AI video chapters')}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-white/70 hover:text-white hover:bg-white/10 transition moji-press cursor-pointer"
            >
              <RotateCcw size={11} className="transition-transform" />
              <span>{t('Re-segment')}</span>
            </button>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1" ref={chapterListRef}>
          {chapterRows.length ? (
            chapterRows.map((ch, i) => (
              <button
                key={ch.startMs}
                type="button"
                onClick={() => onSeekMs(ch.startMs)}
                title={ch.summary}
                className={
                  'flex w-full items-start gap-2 rounded px-2 py-1.5 text-left transition cursor-pointer ' +
                  (i === activeChapterIdx ? 'bg-pink-500/25 text-white' : 'text-white/80 hover:bg-white/10')
                }
              >
                <span
                  className={
                    'mt-px w-11 shrink-0 pt-px text-right font-mono text-[10.5px] ' +
                    (i === activeChapterIdx ? 'text-pink-400 font-semibold' : 'text-white/50')
                  }
                >
                  {formatClock(ch.startMs)}
                </span>
                <span
                  className={
                    'min-w-0 flex-1 text-[12px] leading-relaxed ' +
                    (i === activeChapterIdx ? 'font-medium text-white' : 'text-white/85')
                  }
                >
                  {ch.summary}
                </span>
              </button>
            ))
          ) : chaptersBusy ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-[11.5px] text-white/60">
              <Loader2 size={16} className="animate-spin text-pink-400" />
              <span>{t('Generating semantic video chapters…')}</span>
            </div>
          ) : !hasTranscript ? (
            <div className="flex h-full items-center justify-center p-3 text-center text-[11.5px] text-white/40">
              {t('No subtitles available for segmentation')}
            </div>
          ) : totalTranscriptChars > 50000 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center">
              <p className="text-[11.5px] leading-relaxed text-amber-300">
                {t('Transcript has {0} characters (exceeds 50,000 character limit)', totalTranscriptChars.toLocaleString())}
              </p>
              <p className="text-[10.5px] text-white/50">
                {t('Manual generation required for long videos to prevent exceeding context window')}
              </p>
              <button
                type="button"
                onClick={() => onRunChapters()}
                className="mt-1 rounded-md bg-pink-600 px-3 py-1.5 text-[11.5px] font-medium text-white shadow transition hover:bg-pink-700 cursor-pointer"
              >
                {t('Manually generate chapters')}
              </button>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-[11.5px] text-white/50">
              <span>{t('Chapters will be generated automatically during playback')}</span>
              <button
                type="button"
                onClick={() => onRunChapters()}
                className="rounded-md bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/80 hover:bg-white/20 transition cursor-pointer"
              >
                {t('Generate chapters now')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
