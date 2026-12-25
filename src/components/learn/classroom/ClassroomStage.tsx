import { useEffect, useRef } from 'react'
import { StageViewport } from '../../../learn/classroom/StageViewport'
import type { PlaybackStatus, SubtitleStyleConfig } from '../../../learn/classroom/types'
import { DEFAULT_SUBTITLE_SETTINGS } from '../../../learn/classroom/types'
import katex from 'katex'
import { t } from '../../../i18n'

export interface ClassroomStageProps {
  onViewportReady: (viewport: StageViewport) => void
  /** Click anywhere on the canvas toggles play / pause (same as Space). */
  onTogglePlay: () => void
  subtitle?: string
  status: PlaybackStatus
  showSubtitle?: boolean
  subtitleStyle?: SubtitleStyleConfig
}

/** Renders subtitle text with LaTeX formula support (must not contain a period) */
function renderSubtitleHtml(text: string): string {
  // Must not contain a period; strip them all
  const clean = text.replace(/[。.]/g, '')
  // Convert $...$
  const html = clean.replace(/(^|[^\\])\$([^\$\n]+?)\$/g, (_, prefix, tex) => {
    try {
      const rendered = katex.renderToString(tex.trim(), { displayMode: false, throwOnError: false })
      return `${prefix}${rendered}`
    } catch {
      return `${prefix}$${tex}$`
    }
  })
  // Force a single line and remove extra whitespace
  return html.replace(/\s+/g, ' ').trim()
}

export default function ClassroomStage({
  onViewportReady,
  onTogglePlay,
  subtitle,
  status,
  showSubtitle = true,
  subtitleStyle = DEFAULT_SUBTITLE_SETTINGS.style,
}: ClassroomStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<StageViewport | null>(null)

  useEffect(() => {
    if (!containerRef.current) return
    const vp = new StageViewport(containerRef.current)
    viewportRef.current = vp
    onViewportReady(vp)

    return () => {
      vp.destroy()
      viewportRef.current = null
    }
  }, [onViewportReady])

  const strokeColor = subtitleStyle.strokeColor || '#000000'
  const strokeWidth = subtitleStyle.strokeWidth ?? 1.5

  return (
    <div
      data-classroom-stage
      className="classroom-stage relative flex-1 w-full h-full min-h-0 bg-paper-deep overflow-hidden select-none flex items-center justify-center cursor-pointer"
      onClick={onTogglePlay}
      role="button"
      tabIndex={-1}
      aria-label={status === 'playing' ? t('Click canvas to pause') : t('Click canvas to play')}
    >
      {/* 16:9 canvas host container (scaled to cover the whole stage edge-to-edge) */}
      <div ref={containerRef} className="w-full h-full" />

      {/* Bottom dynamic subtitle (toggleable, white text with black outline; z-10 to avoid covering console dialogs and interaction overlays) */}
      {showSubtitle && subtitle && status !== 'ended' && (
        <div
          className="absolute bottom-10 left-0 right-0 z-10 flex justify-center pointer-events-none px-6"
        >
          <div
            className={`max-w-[85%] px-7 py-3 rounded-2xl select-none transition-all duration-300 flex items-center justify-center ${
              subtitleStyle.bgMode === 'solid'
                ? 'bg-mask/90 border border-line-strong/40 shadow-2xl backdrop-blur-md'
                : subtitleStyle.bgMode === 'none'
                ? 'bg-transparent shadow-none'
                : 'bg-mask/50 backdrop-blur-md border border-white/10 shadow-xl'
            }`}
          >
            <div
              className="font-bold text-center tracking-wide leading-relaxed text-white"
              style={{
                fontSize: `${subtitleStyle.fontSize || 22}px`,
                color: subtitleStyle.color || '#ffffff',
                paintOrder: 'stroke fill',
                WebkitTextStroke: strokeWidth > 0 ? `${strokeWidth}px ${strokeColor}` : 'none',
                textShadow:
                  strokeWidth > 0
                    ? `-1.5px -1.5px 0 ${strokeColor}, 1.5px -1.5px 0 ${strokeColor}, -1.5px 1.5px 0 ${strokeColor}, 1.5px 1.5px 0 ${strokeColor}, 0 2px 5px rgba(0,0,0,0.85)`
                    : '0 2px 4px rgba(0,0,0,0.8)',
              }}
              dangerouslySetInnerHTML={{ __html: renderSubtitleHtml(subtitle) }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
