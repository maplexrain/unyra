/*
 * This file owns VideoPlayer's **playback control** — play/progress/buffered state, volume
 * and speed (settings persisted), fullscreen and mirror, menu popups, control-bar auto-hide,
 * progress-bar hover preview and drag seek, screen shortcuts, frame capture (the episode-switch
 * curtain and screenshot share one canvas logic), stop playback when the tab is hidden, and the
 * sync effect that applies volume/mute/speed to the <video> element.
 *
 * Moved out of VideoPlayer.tsx's playback-control block as-is (comments carried along), and
 * collected into a deps-object logic hook per repo convention: the same refs the facade JSX
 * needs are created in the facade and passed in. The subtitle system lives in
 * useVideoSubtitles.ts; the episode-switch curtain and external imperative handle stay in the
 * facade. Refs passed in from the facade are stable references; those named by exhaustive-deps
 * are added to deps only to pass lint, behavior unchanged (same approach as useTabMark).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, RefObject } from 'react'
import { t } from '../../i18n'
import { formatClock } from '../../video/transcript'
import {
  CENTER_FEEDBACK_MS,
  MUTED_STORAGE_KEY,
  PLAYBACK_RATE_STORAGE_KEY,
  VOLUME_STORAGE_KEY,
  readStoredMuted,
  readStoredRate,
  readStoredVolume,
} from './videoPlayerShared'

/** Minimal host capabilities required by playback control */
export interface VideoPlaybackDeps {
  /** Video source URL: the sync effect that re-applies volume/mute/speed depends on it */
  src: string
  /** Whether the tab is active right now: the video tab keepalive hides without unmounting; playback must stop while hidden */
  active: boolean
  /** Estimated total duration in (ms) from the caller: used as total until metadata is ready */
  propDurationMs?: number
  /** Title used for the screenshot filename */
  title?: string
  /** Report back the current time (ms) after progress-bar drag / click seek */
  onSeeked?: (currentMs: number) => void
  /** Main <video> element mount point: the facade JSX mounts it too (repo convention: ref created in the facade and passed in) */
  videoRef: RefObject<HTMLVideoElement | null>
  /** Player root container mount point: fullscreen hangs on it, its own size listener measures it too */
  containerRef: RefObject<HTMLDivElement | null>
  /** Progress-bar interaction area mount point: drag/click seek converts by its measured rectangle */
  progressBarRef: RefObject<HTMLDivElement | null>
  /** Offscreen preview video mount point: hover thumbnails take frames from it */
  previewVideoRef: RefObject<HTMLVideoElement | null>
  /** Hover frame preview canvas mount point */
  previewCanvasRef: RefObject<HTMLCanvasElement | null>
}

/**
 * Playback control: returns play/progress/volume/speed/fullscreen/mirror/menu popup/feedback
 * state (including setters — the facade JSX event handlers use them directly) and all control
 * callbacks.
 */
export function useVideoPlayback(
  {
    src,
    active,
    propDurationMs,
    title = '',
    onSeeked,
    videoRef,
    containerRef,
    progressBarRef,
    previewVideoRef,
    previewCanvasRef,
  }: VideoPlaybackDeps,
) {
  // Play and progress state
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0) // Unit: seconds
  const [duration, setDuration] = useState(() => (propDurationMs && propDurationMs > 0 ? propDurationMs / 1000 : 0))
  const [buffered, setBuffered] = useState(0) // Buffered up to how many seconds
  const [isBuffering, setIsBuffering] = useState(false)
  const [isControlsVisible, setIsControlsVisible] = useState(true)
  const [videoAspect, setVideoAspect] = useState(16 / 9)

  // Volume and speed
  const [volume, setVolume] = useState(readStoredVolume)
  const [isMuted, setIsMuted] = useState(readStoredMuted)
  /** Immediate reading of the muted state: handle's getMuted reads the "now" value, not waiting for the next render */
  const isMutedRef = useRef(isMuted)
  useEffect(() => {
    isMutedRef.current = isMuted
  }, [isMuted])
  /** External (tab-bar quick mute) writes mute: same state and persistence as toggleMute; the element attribute is applied by the sync effect */
  const applyMuted = useCallback((muted: boolean) => {
    setIsMuted(muted)
    try {
      localStorage.setItem(MUTED_STORAGE_KEY, muted ? '1' : '0')
    } catch {
      // ignore
    }
  }, [])
  /**
   * Stop playback when the tab switches away: the video tab keepalive hides without unmounting,
   * and display:none does not stop sound — leaving the tab must explicitly pause. Coming back
   * does not resume automatically; the user presses play to continue from where it paused.
   */
  useEffect(() => {
    if (active) return
    videoRef.current?.pause()
  }, [active, videoRef])
  const [playbackRate, setPlaybackRate] = useState(readStoredRate)

  // Fullscreen and mirror
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [isMirrored, setIsMirrored] = useState(false)
  /** Short transition entering/exiting fullscreen (the real fullscreen switch is instant; this layer just smooths the jump) */
  const [fsAnimating, setFsAnimating] = useState(false)
  const fsTimerRef = useRef<number | null>(null)

  // Menu popup control
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false)
  const [subtitleMenuOpen, setSubtitleMenuOpen] = useState(false)
  const [volumeHovered, setVolumeHovered] = useState(false)

  // The player's own size (width, height), so subtitles respond to player size rather than screen size
  const [playerDimensions, setPlayerDimensions] = useState({ width: 0, height: 0 })

  // Progress-bar hover and preview
  const [hoverPercent, setHoverPercent] = useState<number | null>(null)
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const [hoverPosPx, setHoverPosPx] = useState(0)
  const isDraggingProgress = useRef(false)

  // Feedback and effects
  const [flashActive, setFlashActive] = useState(false)
  const [centerIndicator, setCenterIndicator] = useState<'play' | 'pause' | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const hideTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const centerTimerRef = useRef<number | null>(null)
  const lastPreviewSeekTimeRef = useRef<number>(0)

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null)
    }, 2200)
  }, [])

  /**
   * Grab the current frame (dataURL JPEG): used as the transition curtain when switching
   * episodes. Same canvas logic as screenshot (including mirror), just encoded to JPEG to save
   * memory.
   */
  const captureFrame = useCallback((): string | null => {
    const video = videoRef.current
    if (!video || !video.videoWidth || !video.videoHeight) return null
    try {
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      if (isMirrored) {
        ctx.translate(canvas.width, 0)
        ctx.scale(-1, 1)
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/jpeg', 0.7)
    } catch {
      // Canvas cross-origin tainted (should not happen: streams go through same-origin media-relay): usable without the curtain too
      return null
    }
  }, [isMirrored, videoRef])

  // Auto reset / sync video element properties
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.volume = volume
    video.muted = isMuted
    video.playbackRate = playbackRate
  }, [src, volume, isMuted, playbackRate, videoRef])

  // Listen to the player component's own size changes (decoupled from external screen size)
  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return

    const updateSize = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setPlayerDimensions({ width: Math.round(rect.width), height: Math.round(rect.height) })
      }
    }

    updateSize()

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect
        if (width > 0 && height > 0) {
          setPlayerDimensions({ width: Math.round(width), height: Math.round(height) })
        }
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [containerRef])

  // Effective total duration (prefer real metadata, fall back to caller estimate)
  const effectiveDuration = duration > 0 ? duration : (propDurationMs && propDurationMs > 0 ? propDurationMs / 1000 : 0)

  // Control-bar auto-hide scheduling
  const scheduleHideControls = useCallback(() => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    setIsControlsVisible(true)
    if (isPlaying && !speedMenuOpen && !subtitleMenuOpen && !volumeHovered) {
      hideTimerRef.current = window.setTimeout(() => {
        setIsControlsVisible(false)
      }, 2500)
    }
  }, [isPlaying, speedMenuOpen, subtitleMenuOpen, volumeHovered])

  const handleMouseMove = useCallback(() => {
    scheduleHideControls()
  }, [scheduleHideControls])

  const handleMouseLeave = useCallback(() => {
    if (isPlaying && !speedMenuOpen && !subtitleMenuOpen) {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
      setIsControlsVisible(false)
    }
  }, [isPlaying, speedMenuOpen, subtitleMenuOpen])

  // Play/pause toggle
  const togglePlay = useCallback(() => {
    if (speedMenuOpen || subtitleMenuOpen) {
      setSpeedMenuOpen(false)
      setSubtitleMenuOpen(false)
      return
    }
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      void video.play().then(() => {
        setCenterIndicator('play')
        if (centerTimerRef.current) window.clearTimeout(centerTimerRef.current)
        centerTimerRef.current = window.setTimeout(() => setCenterIndicator(null), CENTER_FEEDBACK_MS)
      }).catch(() => {})
    } else {
      video.pause()
      setCenterIndicator('pause')
      if (centerTimerRef.current) window.clearTimeout(centerTimerRef.current)
      centerTimerRef.current = window.setTimeout(() => setCenterIndicator(null), CENTER_FEEDBACK_MS)
    }
    scheduleHideControls()
  }, [scheduleHideControls, speedMenuOpen, subtitleMenuOpen, videoRef])


  // Close the popup menu on clicking outside
  useEffect(() => {
    if (!speedMenuOpen && !subtitleMenuOpen) return
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target?.closest('.group\\/player')) {
        setSpeedMenuOpen(false)
        setSubtitleMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [speedMenuOpen, subtitleMenuOpen])

  // Speed setting (clamped between 0.25 and 3.0)
  const changePlaybackRate = useCallback((rate: number) => {
    const clamped = Math.max(0.25, Math.min(3.0, Math.round(rate * 100) / 100))
    const video = videoRef.current
    if (video) video.playbackRate = clamped
    setPlaybackRate(clamped)
    try {
      localStorage.setItem(PLAYBACK_RATE_STORAGE_KEY, String(clamped))
    } catch {
      // ignore
    }
    showToast(t('Playback rate: {0}x', String(clamped)))
    setSpeedMenuOpen(false)
  }, [showToast, videoRef])

  // Volume adjustment
  const changeVolume = useCallback((val: number) => {
    const clamped = Math.max(0, Math.min(1, val))
    const video = videoRef.current
    if (video) {
      video.volume = clamped
      if (clamped > 0 && video.muted) {
        video.muted = false
        setIsMuted(false)
      }
    }
    setVolume(clamped)
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped))
    } catch {
      // ignore
    }
  }, [videoRef])

  const toggleMute = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    const nextMuted = !video.muted
    video.muted = nextMuted
    setIsMuted(nextMuted)
    try {
      localStorage.setItem(MUTED_STORAGE_KEY, nextMuted ? '1' : '0')
    } catch {
      // ignore
    }
    if (!nextMuted && volume === 0) {
      changeVolume(0.5)
    }
    showToast(nextMuted ? t('Muted') : t('Unmuted'))
  }, [changeVolume, volume, showToast, videoRef])

  // Fullscreen toggle
  const toggleFullscreen = useCallback(async () => {
    const container = containerRef.current
    if (!container) return
    try {
      if (!document.fullscreenElement) {
        await container.requestFullscreen()
        setIsFullscreen(true)
      } else {
        await document.exitFullscreen()
        setIsFullscreen(false)
      }
    } catch (err) {
      console.warn('Fullscreen toggle failed', err)
    }
  }, [containerRef])

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement)
      setFsAnimating(true)
      if (fsTimerRef.current) window.clearTimeout(fsTimerRef.current)
      fsTimerRef.current = window.setTimeout(() => setFsAnimating(false), 320)
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      if (fsTimerRef.current) window.clearTimeout(fsTimerRef.current)
    }
  }, [])

  // Horizontal mirror flip
  const toggleMirror = useCallback(() => {
    setIsMirrored((v) => {
      const next = !v
      showToast(next ? t('Horizontal mirror enabled') : t('Normal display restored'))
      return next
    })
  }, [showToast])

  // Capture the current frame
  const takeScreenshot = useCallback(() => {
    const video = videoRef.current
    if (!video || !video.videoWidth || !video.videoHeight) {
      showToast(t('Video not ready for screenshot'))
      return
    }

    // Shutter flash effect
    setFlashActive(true)
    window.setTimeout(() => setFlashActive(false), 200)

    try {
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      if (isMirrored) {
        ctx.translate(canvas.width, 0)
        ctx.scale(-1, 1)
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)

      // Try writing to the clipboard
      canvas.toBlob((blob) => {
        if (blob && navigator.clipboard && window.ClipboardItem) {
          try {
            void navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
          } catch {
            // Ignore clipboard write failure
          }
        }
      }, 'image/png')

      // Trigger file download
      const safeTitle = (title || 'video').replace(/[\\/:*?"<>|]/g, '_')
      const clockStr = formatClock(currentTime * 1000).replace(/:/g, '-')
      const filename = `${safeTitle}_${clockStr}.png`
      const url = canvas.toDataURL('image/png')
      const a = document.createElement('a')
      a.download = filename
      a.href = url
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)

      showToast(t('Screenshot saved and copied to clipboard'))
    } catch (err) {
      console.warn('Screenshot error', err)
      showToast(t('Screenshot failed: {0}', String(err)))
    }
  }, [currentTime, isMirrored, showToast, title, videoRef])

  // Progress-bar drag and seek
  const seekToPosition = useCallback(
    (clientX: number) => {
      const bar = progressBarRef.current
      const video = videoRef.current
      if (!bar || !video || effectiveDuration <= 0) return
      const rect = bar.getBoundingClientRect()
      const clickX = Math.max(0, Math.min(rect.width, clientX - rect.left))
      const percent = clickX / rect.width
      const targetSec = percent * effectiveDuration
      video.currentTime = targetSec
      setCurrentTime(targetSec)
      if (onSeeked) onSeeked(targetSec * 1000)
    },
    [effectiveDuration, onSeeked, progressBarRef, videoRef],
  )

  const handleProgressMouseDown = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      isDraggingProgress.current = true
      seekToPosition(e.clientX)

      const onMouseMove = (moveEvent: MouseEvent) => {
        if (isDraggingProgress.current) {
          seekToPosition(moveEvent.clientX)
        }
      }
      const onMouseUp = () => {
        isDraggingProgress.current = false
        window.removeEventListener('mousemove', onMouseMove)
        window.removeEventListener('mouseup', onMouseUp)
        window.removeEventListener('blur', onMouseUp)
      }
      window.addEventListener('mousemove', onMouseMove)
      window.addEventListener('mouseup', onMouseUp)
      // The window switches away mid-drag: no mouseup to wait for, finish in place (otherwise the two listeners stay attached)
      window.addEventListener('blur', onMouseUp)
    },
    [seekToPosition],
  )

  // Progress-bar hover and thumbnail preview
  const handleProgressMouseMove = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const bar = progressBarRef.current
      if (!bar || effectiveDuration <= 0) return
      const rect = bar.getBoundingClientRect()
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left))
      const percent = x / rect.width
      const timeSec = percent * effectiveDuration
      setHoverPercent(percent)
      setHoverTime(timeSec)

      // Thumbnail overlay width 160px; the centered offset keeps margins to avoid cropping
      const tooltipHalfWidth = 84
      const clampedX =
        rect.width > tooltipHalfWidth * 2
          ? Math.max(tooltipHalfWidth, Math.min(rect.width - tooltipHalfWidth, x))
          : rect.width / 2
      setHoverPosPx(clampedX)

      // Throttle seeks to the offscreen preview video (no loading state: seek is async, the loading icon would flash throughout the slide)
      const now = Date.now()
      if (now - lastPreviewSeekTimeRef.current > 80) {
        lastPreviewSeekTimeRef.current = now
        const pVid = previewVideoRef.current
        if (pVid && Number.isFinite(timeSec)) pVid.currentTime = timeSec
      }
    },
    [effectiveDuration, previewVideoRef, progressBarRef],
  )

  const handleProgressMouseLeave = useCallback(() => {
    setHoverPercent(null)
    setHoverTime(null)
  }, [])

  // When the offscreen preview video finishes seeking, draw the frame onto previewCanvasRef
  const handlePreviewVideoSeeked = useCallback(() => {
    const pVid = previewVideoRef.current
    const canvas = previewCanvasRef.current
    if (!pVid || !canvas || !pVid.videoWidth) return
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(pVid, 0, 0, canvas.width, canvas.height)
    }
  }, [previewCanvasRef, previewVideoRef])

  // Keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // If focus is in an input box or textarea, do not intercept shortcuts
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }

      const video = videoRef.current
      if (!video) return

      switch (e.code) {
        case 'Space':
          e.preventDefault()
          togglePlay()
          break
        case 'ArrowLeft':
          e.preventDefault()
          video.currentTime = Math.max(0, video.currentTime - 5)
          showToast(t('Rewind 5s'))
          break
        case 'ArrowRight':
          e.preventDefault()
          video.currentTime = Math.min(video.duration || effectiveDuration, video.currentTime + 5)
          showToast(t('Fast forward 5s'))
          break
        case 'ArrowUp':
          e.preventDefault()
          changeVolume(Math.min(1, volume + 0.05))
          break
        case 'ArrowDown':
          e.preventDefault()
          changeVolume(Math.max(0, volume - 0.05))
          break
        case 'KeyM':
          e.preventDefault()
          toggleMute()
          break
        case 'KeyF':
          e.preventDefault()
          void toggleFullscreen()
          break
        default:
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [changeVolume, effectiveDuration, toggleFullscreen, toggleMute, togglePlay, volume, showToast, videoRef])

  return {
    // Play and progress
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
    // Volume and speed
    volume,
    isMuted,
    /** Immediate reading of the muted state: used by handle's getMuted */
    isMutedRef,
    applyMuted,
    playbackRate,
    // Fullscreen and mirror
    isFullscreen,
    isMirrored,
    fsAnimating,
    toggleFullscreen,
    toggleMirror,
    // Menu popup
    speedMenuOpen,
    setSpeedMenuOpen,
    subtitleMenuOpen,
    setSubtitleMenuOpen,
    volumeHovered,
    setVolumeHovered,
    // Subtitle layout
    playerDimensions,
    // Progress-bar hover and drag
    hoverPercent,
    hoverTime,
    hoverPosPx,
    handleProgressMouseDown,
    handleProgressMouseMove,
    handleProgressMouseLeave,
    handlePreviewVideoSeeked,
    // Feedback and effects
    flashActive,
    centerIndicator,
    setCenterIndicator,
    toastMessage,
    showToast,
    // Control callbacks
    scheduleHideControls,
    handleMouseMove,
    handleMouseLeave,
    togglePlay,
    changePlaybackRate,
    changeVolume,
    toggleMute,
    takeScreenshot,
    // Frame capture (the facade assembles the imperative handle)
    captureFrame,
  }
}
