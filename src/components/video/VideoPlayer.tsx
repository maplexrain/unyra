/**
 * Custom video player component (VideoPlayer).
 *
 * Features:
 * 1. Basic playback control: play/pause, seek, buffered progress, time display (current/total);
 * 2. Playback speed: 0.25x minimum, 3.0x maximum, preset selection and fine adjustment, settings persisted;
 * 3. Volume: mute toggle, smooth slider, volume persisted;
 * 4. Fullscreen and shortcuts: fullscreen toggle, double-click fullscreen, space play/pause, arrow keys seek and volume;
 * 5. External subtitles: import .srt, .vtt, .json subtitles, built-in/external switch, timeline trim (-1s ~ +1s), on-screen subtitle rendering;
 * 6. Progress-bar hover preview: real-time timestamp, offscreen 16:9 thumbnail frame preview;
 * 7. Frame capture: full-resolution current frame, auto-download and write to clipboard, shutter flash feedback;
 * 8. Mirror: horizontally flip the frame (essential for dance/teaching/gesture learning), subtitles and UI controls unaffected;
 * 9. UI polish: frosted dark gradient, control bar auto-hides after 2.5s idle, large center play indicator, Toast hints.
 *
 * Split structure (carried over as-is; rationale comments follow the code): playback control
 * logic → useVideoPlayback.ts; subtitle system → useVideoSubtitles.ts; summary segment
 * timestamp matching → useVideoChapters.ts; progress-bar interaction area (the segment-point
 * onMouseDown stopPropagation sensitive zone is kept as-is inside the component) →
 * VideoProgressBar.tsx; bottom control bar button row → VideoControlBar.tsx; constants and
 * local storage reads → videoPlayerShared.ts. This file is the external facade: props/handle
 * interface, episode-switch curtain and JSX orchestration; existing exports (including default)
 * are unchanged.
 */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import { Loader2, Pause, Play } from 'lucide-react'
import {
  calculateSubtitleLayout,
  findActiveSubtitle,
  SUBTITLE_HARD_TEXT_SHADOW,
} from '../../video/subtitles'
import type { Transcript, TranscriptSegment } from '../../video/types'
import type { VideoChapter } from '../../learn/types'
import { VideoControlBar } from './VideoControlBar'
import { VideoProgressBar } from './VideoProgressBar'
import { findHoverChapter } from './useVideoChapters'
import { useVideoPlayback } from './useVideoPlayback'
import { useVideoSubtitles } from './useVideoSubtitles'

export interface VideoPlayerProps {
  src: string
  title?: string
  /** Sub-line under the top title: current episode / part P (may be empty) */
  subLabel?: string
  durationMs?: number
  transcript?: Transcript | null
  onTimeUpdate?: (currentMs: number) => void
  onSeeked?: (currentMs: number) => void
  onExternalSubtitleLoaded?: (transcript: Transcript) => void
  /**
   * Right floating panel (collection / episode list). Mounted inside the player root
   * container — it opens even in fullscreen, which is why it is not in the outer layout
   * (fullscreen shows only the containerRef subtree).
   */
  sidePanel?: React.ReactNode
  /**
   * "Freeze frame" curtain while switching episodes: shown with the src on token change
   * (the last frame of the previous episode), faded out once the new stream's first frame is
   * ready (loadeddata). Visual only, no part of playback logic.
   */
  transitionStill?: { token: string; src: string } | null
  /** Bottom control bar's collection/episode list toggle (omitted when there is no list; button not drawn) */
  onToggleSidePanel?: () => void
  /** Whether the list is expanded right now (drives button highlight and hint text) */
  sidePanelOpen?: boolean
  /** Whether the tab is active: the video tab keepalive hides without unmounting; playback must stop while hidden */
  active?: boolean
  /**
   * Current source's AI semantic segments ("video segments", see learn/video/summarize):
   * segment points on the progress bar — click to jump to the segment start, hover to see
   * its summary; when the hover preview falls inside a segment, that segment's title shows
   * below the preview.
   */
  chapters?: VideoChapter[] | null
  className?: string
  leftOverlay?: React.ReactNode
  leftOverlayOpen?: boolean
  onToggleLeftOverlay?: () => void
  rightOverlay?: React.ReactNode
  rightOverlayOpen?: boolean
  onToggleRightOverlay?: () => void
  onPlay?: () => void
}

export interface VideoPlayerHandle {
  seekMs: (ms: number) => void
  /** Grab the current frame as dataURL: freeze the last frame before switching episodes, covering the black screen before the new stream's first frame arrives */
  captureFrame: () => string | null
  play: () => Promise<void>
  pause: () => void
  getVideoElement: () => HTMLVideoElement | null
  /** Read muted state (used by the tab-bar quick button; same state as the player button and persistence) */
  getMuted: () => boolean
  /** Write muted state: into the state machine; the element attribute is applied by the sync effect */
  setMuted: (muted: boolean) => void
}

export const VideoPlayer = forwardRef<VideoPlayerHandle, VideoPlayerProps>(
  function VideoPlayer(
    {
      src,
      title = '',
      subLabel,
      durationMs: propDurationMs,
      transcript,
      onTimeUpdate,
      onSeeked,
      onExternalSubtitleLoaded,
      sidePanel: _sidePanel,
      transitionStill,
      onToggleSidePanel: _onToggleSidePanel,
      sidePanelOpen: _sidePanelOpen = false,
      leftOverlay,
      leftOverlayOpen = false,
      onToggleLeftOverlay,
      rightOverlay,
      rightOverlayOpen = false,
      onToggleRightOverlay,
      onPlay,
      active = true,
      chapters,
      className = '',
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null)
    const videoRef = useRef<HTMLVideoElement | null>(null)
    const previewVideoRef = useRef<HTMLVideoElement | null>(null)
    const previewCanvasRef = useRef<HTMLCanvasElement | null>(null)
    const progressBarRef = useRef<HTMLDivElement | null>(null)
    const fileInputRef = useRef<HTMLInputElement | null>(null)

    // Playback control (play/progress/buffered, volume/speed, fullscreen/mirror, menu popups, feedback hints and all control callbacks):
    // State and logic live in useVideoPlayback; the same refs the facade JSX needs are created here and passed in (repo convention)
    const {
      isPlaying,
      setIsPlaying,
      currentTime,
      setCurrentTime,
      setDuration,
      buffered,
      setBuffered,
      isBuffering,
      setIsBuffering,
      isControlsVisible,
      setIsControlsVisible,
      videoAspect,
      setVideoAspect,
      effectiveDuration,
      volume,
      isMuted,
      isMutedRef,
      applyMuted,
      playbackRate,
      isFullscreen,
      isMirrored,
      fsAnimating,
      toggleFullscreen,
      toggleMirror,
      speedMenuOpen,
      setSpeedMenuOpen,
      subtitleMenuOpen,
      setSubtitleMenuOpen,
      volumeHovered,
      setVolumeHovered,
      playerDimensions,
      hoverPercent,
      hoverTime,
      hoverPosPx,
      handleProgressMouseDown,
      handleProgressMouseMove,
      handleProgressMouseLeave,
      handlePreviewVideoSeeked,
      flashActive,
      centerIndicator,
      setCenterIndicator,
      toastMessage,
      showToast,
      scheduleHideControls,
      handleMouseMove,
      handleMouseLeave,
      togglePlay,
      changePlaybackRate,
      changeVolume,
      toggleMute,
      takeScreenshot,
      captureFrame,
    } = useVideoPlayback({
      src,
      active,
      propDurationMs,
      title,
      onSeeked,
      videoRef,
      containerRef,
      progressBarRef,
      previewVideoRef,
      previewCanvasRef,
    })

    // Subtitle system (tracks/external/timeline offset/font scaling): state and import logic live in the hook, showToast passed in
    const {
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
    } = useVideoSubtitles({ showToast, onExternalSubtitleLoaded })

    /** Episode-switch curtain (freeze last frame): swap the image only when the token changes; fade out when the new stream's first frame arrives */
    const [still, setStill] = useState<{ token: string; src: string } | null>(null)
    const [stillFading, setStillFading] = useState(false)
    const stillRef = useRef<{ token: string; src: string } | null>(null)
    const stillTokenRef = useRef('')

    // Reference methods exposed to the parent component
    useImperativeHandle(
      ref,
      () => ({
        captureFrame,
        seekMs: (ms: number) => {
          const video = videoRef.current
          if (!video) return
          const targetSec = Math.max(0, ms / 1000)
          video.currentTime = targetSec
          setCurrentTime(targetSec)
          void video.play().catch(() => {})
        },
        play: async () => {
          if (videoRef.current) await videoRef.current.play()
        },
        pause: () => {
          if (videoRef.current) videoRef.current.pause()
        },
        getVideoElement: () => videoRef.current,
        getMuted: () => isMutedRef.current,
        setMuted: applyMuted,
      }),
      // setCurrentTime (useState setter) / isMutedRef (ref) are stable references; adding them to deps is only to pass lint, behavior unchanged
      [captureFrame, applyMuted, setCurrentTime, isMutedRef],
    )

    /**
     * Parent passes in the curtain: queue only, do not show immediately. On clicking next
     * episode the old frame is still playing; covering it early would make it look "frozen
     * for 1–2 seconds"; reveal it when the src actually switches (see below).
     */
    const pendingStillRef = useRef<{ token: string; src: string } | null>(null)
    useEffect(() => {
      if (transitionStill) pendingStillRef.current = transitionStill
    }, [transitionStill])

    /** Fade out the curtain after the new stream's first frame is ready; repeated calls are harmless */
    const releaseStill = useCallback(() => {
      if (!stillRef.current) return
      stillRef.current = null
      setStillFading(true)
      window.setTimeout(() => {
        setStill(null)
        setStillFading(false)
      }, 220)
    }, [])

    /** Fallback: if the stream stalls, do not let the curtain cover the frame forever (8s) */
    useEffect(() => {
      if (!still) return
      const timer = window.setTimeout(() => releaseStill(), 8000)
      return () => window.clearTimeout(timer)
    }, [still, releaseStill])

    /**
     * Switching streams (change episode / source): reload on the same <video>, no component
     * rebuild — fullscreen state hangs on the container; rebuilding it exits fullscreen in the
     * browser. Here we load + start playback manually, making up for the behavior that
     * autoPlay used to provide.
     */
    const prevSrcRef = useRef(src)
    useEffect(() => {
      if (prevSrcRef.current === src) return
      prevSrcRef.current = src
      const video = videoRef.current
      if (!video) return
      // The curtain reveals at exactly this moment: new src mounted, first frame not yet arrived — the window where black screen must not be visible
      const pending = pendingStillRef.current
      if (pending && pending.token !== stillTokenRef.current) {
        stillTokenRef.current = pending.token
        stillRef.current = pending
        setStill(pending)
        setStillFading(false)
      }
      setCurrentTime(0)
      setBuffered(0)
      setCenterIndicator(null)
      // External subtitles belong to the previous episode: clear them on stream switch, so someone else's subtitles are not left on the new episode (see useVideoSubtitles.clearExternalSubtitles)
      clearExternalSubtitles()
      video.load()
      void video.play().catch(() => {
        // The browser may block autoplay: keep paused; one click from the user starts it
      })
      // setCurrentTime / setBuffered / setCenterIndicator (useState setters) and clearExternalSubtitles (useCallback []) are stable references; added to deps only to pass lint, behavior unchanged
    }, [src, setCurrentTime, setBuffered, setCenterIndicator, clearExternalSubtitles])

    // Compute the subtitle that should display right now
    const activeSegments: TranscriptSegment[] =
      subtitleTrack === 'external'
        ? externalSegments
        : subtitleTrack === 'builtin' && transcript?.segments
          ? transcript.segments
          : []
    const currentMs = currentTime * 1000
    const activeCue =
      subtitleTrack !== 'off'
        ? findActiveSubtitle(activeSegments, currentMs, subtitleOffsetMs)
        : null

    // Progress bar percentage
    const currentPercent = effectiveDuration > 0 ? (currentTime / effectiveDuration) * 100 : 0
    const bufferedPercent = effectiveDuration > 0 ? (buffered / effectiveDuration) * 100 : 0

    /*
     * Which segment the hover timestamp falls in (segment title below the progress-bar preview):
     * startMs <= hover time < next segment's startMs (last segment runs to the end).
     */
    const hoverChapter = findHoverChapter(chapters, hoverTime)

    // Precisely compute subtitle font size and positioning from the player's own size (width, height and video frame ratio)
    const subtitleLayout = calculateSubtitleLayout(
      playerDimensions.width,
      playerDimensions.height,
      isControlsVisible,
      videoAspect,
      subtitleScale,
    )

    return (
      <div
        ref={containerRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        style={{ containerType: 'inline-size' }}
        className={`group/player relative flex h-full w-full select-none items-center justify-center overflow-hidden bg-black text-white ${
          isFullscreen && !isControlsVisible ? 'cursor-none' : ''
        } ${fsAnimating ? 'moji-fs-in' : ''} ${className}`}
      >
        {/* Shutter flash layer */}
        <div
          className={`pointer-events-none absolute inset-0 z-40 bg-white transition-opacity duration-200 ${
            flashActive ? 'opacity-70' : 'opacity-0'
          }`}
        />

        {/* Top floating toast */}
        {toastMessage && (
          <div className="pointer-events-none absolute top-4 z-40 flex items-center justify-center transition-all duration-200 animate-in fade-in slide-in-from-top-2">
            <span className="rounded-full border border-white/15 bg-black/75 px-3 py-1 text-[11.5px] font-medium text-white shadow-lg backdrop-blur-md">
              {toastMessage}
            </span>
          </div>
        )}

        {/* Main video element */}
        <video
          ref={videoRef}
          src={src}
          crossOrigin="anonymous"
          playsInline
          autoPlay
          style={{ transform: isMirrored ? 'scaleX(-1)' : 'none' }}
          onClick={togglePlay}
          onDoubleClick={toggleFullscreen}
          onPlay={() => {
            setIsPlaying(true)
            scheduleHideControls()
            onPlay?.()
          }}
          onPause={() => {
            setIsPlaying(false)
            setIsControlsVisible(true)
          }}
          onTimeUpdate={(e) => {
            const cur = e.currentTarget.currentTime
            setCurrentTime(cur)
            if (onTimeUpdate) onTimeUpdate(cur * 1000)
          }}
          onSeeked={(e) => {
            const cur = e.currentTarget.currentTime
            setCurrentTime(cur)
            if (onSeeked) onSeeked(cur * 1000)
          }}
          onLoadedData={() => releaseStill()}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration
            if (Number.isFinite(d) && d > 0) setDuration(d)
            if (e.currentTarget.videoWidth && e.currentTarget.videoHeight) {
              setVideoAspect(e.currentTarget.videoWidth / e.currentTarget.videoHeight)
            }
          }}
          onDurationChange={(e) => {
            const d = e.currentTarget.duration
            if (Number.isFinite(d) && d > 0) setDuration(d)
          }}
          onProgress={(e) => {
            const v = e.currentTarget
            if (v.buffered.length > 0) {
              setBuffered(v.buffered.end(v.buffered.length - 1))
            }
          }}
          onWaiting={() => setIsBuffering(true)}
          onPlaying={() => setIsBuffering(false)}
          onCanPlay={() => setIsBuffering(false)}
          className="h-full w-full object-contain"
        />

        {/* Episode-switch curtain: covers the black gap before the new stream's first frame arrives (z-10: above the video, below controls and subtitles) */}
        {still && (
          <img
            src={still.src}
            alt=""
            aria-hidden="true"
            className={
              'pointer-events-none absolute inset-0 z-10 h-full w-full object-contain transition-opacity duration-200 ' +
              (stillFading ? 'opacity-0' : 'opacity-100')
            }
          />
        )}

        {/* Hidden offscreen preview video (for progress-bar hover frame preview) */}
        <video
          ref={previewVideoRef}
          src={src}
          crossOrigin="anonymous"
          preload="auto"
          muted
          onSeeked={handlePreviewVideoSeeked}
          className="hidden pointer-events-none"
        />

        {/* Buffering / waiting indicator */}
        {isBuffering && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/20">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-black/60 backdrop-blur-xs">
              <Loader2 size={24} className="animate-spin text-white" />
            </div>
          </div>
        )}

        {/* Center play/pause bubble animation (play icon when paused, pause icon when playing) */}
        {centerIndicator && (
          <div className="moji-center-pop pointer-events-none absolute z-30 flex items-center justify-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-black/60 shadow-xl backdrop-blur-sm">
              {centerIndicator === 'play' ? (
                <Pause size={32} className="text-white fill-white" />
              ) : (
                <Play size={32} className="ml-1 text-white fill-white" />
              )}
            </div>
          </div>
        )}

        {/* On-screen subtitle layer (unaffected by video mirroring): scales to the player's own size, no background, hard non-spreading stroke via text-shadow */}
        {activeCue && (
          <div
            style={{
              bottom: `${subtitleLayout.bottomPx}px`,
              maxWidth: `${subtitleLayout.maxTextWidthPx}px`,
              transition: 'bottom 0.2s ease-out',
            }}
            className="pointer-events-none absolute z-20 w-full px-4 text-center"
          >
            <span
              style={{
                fontSize: `${subtitleLayout.fontSizePx}px`,
                lineHeight: 1.35,
                letterSpacing: '0.08em',
                textShadow: SUBTITLE_HARD_TEXT_SHADOW,
              }}
              className="inline-block whitespace-pre-line bg-transparent font-bold tracking-wider text-white"
            >
              {activeCue.text}
            </span>
          </div>
        )}

        {/*
          Top title layer: current video + episode subtitle line.
          Shows and hides together with the bottom control bar — they both retract after 2.5s
          of mouse inactivity (see scheduleHideControls), stay visible while paused; same applies in fullscreen.
        */}
        {(title || subLabel) && (
          <div
            className={`pointer-events-none absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/90 via-black/40 to-transparent px-4 pb-6 pt-2.5 transition-opacity duration-300 ${
              isControlsVisible ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="flex min-w-0 items-baseline gap-2 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
              {/* Title width limit (truncate): yield the right side to the episode name — a long title must not squeeze the episode out */}
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-white">{title}</span>
              {subLabel && (
                <span className="max-w-[45%] shrink-0 truncate text-[11px] text-white/75">{subLabel}</span>
              )}
            </div>
          </div>
        )}

        {/* Bottom controller gradient background and control bar (raised to z-50 when speed/subtitle overlay opens) */}
        <div
          className={`absolute inset-x-0 bottom-0 ${
            speedMenuOpen || subtitleMenuOpen ? 'z-50' : 'z-30'
          } flex flex-col justify-end bg-gradient-to-t from-black/90 via-black/45 to-transparent pt-7 pb-2 px-3 transition-opacity duration-300 drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)] ${
            isControlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Progress bar interaction area (segment point onMouseDown stopPropagation sensitive zone, kept as-is in the child component) */}
          <VideoProgressBar
            progressBarRef={progressBarRef}
            onMouseDown={handleProgressMouseDown}
            onMouseMove={handleProgressMouseMove}
            onMouseLeave={handleProgressMouseLeave}
            hoverPercent={hoverPercent}
            hoverTime={hoverTime}
            hoverPosPx={hoverPosPx}
            previewCanvasRef={previewCanvasRef}
            currentPercent={currentPercent}
            bufferedPercent={bufferedPercent}
            effectiveDuration={effectiveDuration}
            chapters={chapters}
            hoverChapter={hoverChapter}
            onChapterClick={(ch) => {
              const video = videoRef.current
              if (!video) return
              video.currentTime = ch.startMs / 1000
              setCurrentTime(ch.startMs / 1000)
            }}
          />

          {/* Control bar button row */}
          <VideoControlBar
            isPlaying={isPlaying}
            togglePlay={togglePlay}
            currentTime={currentTime}
            effectiveDuration={effectiveDuration}
            onToggleLeftOverlay={onToggleLeftOverlay}
            leftOverlayOpen={leftOverlayOpen}
            onToggleRightOverlay={onToggleRightOverlay}
            rightOverlayOpen={rightOverlayOpen}
            isMuted={isMuted}
            volume={volume}
            volumeHovered={volumeHovered}
            setVolumeHovered={setVolumeHovered}
            toggleMute={toggleMute}
            changeVolume={changeVolume}
            subtitleMenuOpen={subtitleMenuOpen}
            setSubtitleMenuOpen={setSubtitleMenuOpen}
            setSpeedMenuOpen={setSpeedMenuOpen}
            subtitleTrack={subtitleTrack}
            setSubtitleTrack={setSubtitleTrack}
            transcript={transcript}
            externalSegments={externalSegments}
            externalName={externalName}
            subtitleOffsetMs={subtitleOffsetMs}
            setSubtitleOffsetMs={setSubtitleOffsetMs}
            subtitleScale={subtitleScale}
            changeSubtitleScale={changeSubtitleScale}
            fileInputRef={fileInputRef}
            speedMenuOpen={speedMenuOpen}
            playbackRate={playbackRate}
            changePlaybackRate={changePlaybackRate}
            takeScreenshot={takeScreenshot}
            isMirrored={isMirrored}
            toggleMirror={toggleMirror}
            isFullscreen={isFullscreen}
            toggleFullscreen={toggleFullscreen}
          />
        </div>

        {/* Left floating panel (episodes + subtitles + video segments): toggled by Tab, mounted in the player root container */}
        {leftOverlay}

        {/* Right floating panel (notes column): toggled by Tab, mounted in the player root container */}
        {rightOverlay}

        {/* Hidden subtitle-file import input */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".srt,.vtt,.json,.txt"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) handleSubtitleFile(file)
            e.target.value = ''
          }}
          className="hidden"
        />
      </div>
    )
  },
)

VideoPlayer.displayName = 'VideoPlayer'
export default VideoPlayer
