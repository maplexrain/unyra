/*
 * The video engine of the video-study tab (VideoStudyTab split module):
 * resolve (runResolve: episode-change curtain → grab frame → resolve → open the media-relay
 * relay stream), auto-resolve on entry in bound state, moji:video protocol hyperlink jump
 * handling, playback progress report and resume, content semantic chapters (manual +
 * automatic on playback, 50,000 char cap), tab audio registration (quick mute button),
 * subtitle-row follow scrolling, and the refs the facade JSX mounts (player handle, subtitle
 * list/rows, chapter list). Moved over unchanged from VideoStudyTab.tsx (comments came with it),
 * reduced to a Deps single-object logic hook per repo convention; the progress throttle /
 * external-subtitle load in the facade JSX events moved over unchanged as handleTimeUpdate /
 * handleSeeked / applyExternalSubtitle three callbacks, behavior unchanged.
 * Stream address is re-registered on every resolve (media-relay does not persist); the resolve
 * result is not persisted with the tab.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../../i18n'
import { resolveVideoSource } from '../../lib/videoPlugins'
import { openRelayStream } from '../../video/registry'
import { segmentIndexAt } from '../../video/transcript'
import { summarizeVideoChapters } from '../../learn/video/summarize'
import { registerVideoAudio } from '../../learn/video/videoRegistry'
import { setVideoLinkHandler, type VideoJumpTarget } from '../../lib/videoLink'
import type { Transcript, VideoSource } from '../../video/types'
import type { VideoRecap, VideoResource } from '../../learn/types'
import type { VideoPlayerHandle } from './VideoPlayer'

/** Inputs the video engine needs from the host (tab facade) */
export interface VideoStudyDeps {
  /** Bound video resource; empty = creation state (engine auto-resolve applies to bound state only) */
  video: VideoResource | null
  /** Whether this tab is active right now: do not take over moji:video jumps when switched away */
  active: boolean
  /** Own tab id: key for audio-control registration (the tab strip's quick mute button looks it up) */
  tabId?: string
  /** Write back the title on resolution success (the resource list shows the real title) */
  onResolved?: (title: string) => void
  /** Episode switch: write the 'stationed item' into the resource (reopen returns to the same episode) */
  onSelection?: (source: string, title: string) => void
  /** Playback progress (ms, reported after throttle): the workspace writes it into the video resource, next open jumps back automatically */
  onProgress?: (positionMs: number, source: string) => void
  /** Video chapter save: written into the resource by current source */
  onSaveRecap?: (source: string, recap: VideoRecap) => void
}

/**
 * Video engine: returns resolve / playback / chapter state (used directly by the facade JSX and
 * sidebar) and all control callbacks.
 */
export function useVideoStudy({
  video,
  active,
  tabId,
  onResolved,
  onSelection,
  onProgress,
  onSaveRecap,
}: VideoStudyDeps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Resolve result: stream address (media-relay) + transcript + metadata; null = not resolved yet */
  const [relayUrl, setRelayUrl] = useState<string | null>(null)
  const [source, setSource] = useState<VideoSource | null>(null)
  const [transcript, setTranscript] = useState<Transcript | null>(null)
  const [transcriptNote, setTranscriptNote] = useState<string | null>(null)
  /** Player position at this moment (ms) */
  const [currentMs, setCurrentMs] = useState(0)

  /** Which item is currently resolved (episode source) */
  const [currentSource, setCurrentSource] = useState(() => video?.selection?.source ?? video?.input ?? '')

  /** Chapters generating (disabled, spinner) */
  const [chaptersBusy, setChaptersBusy] = useState(false)

  /** Pending cross-episode jump target time (ms) */
  const pendingSeekMsRef = useRef<number | null>(null)

  /** Episode-change curtain */
  const [switchStill, setSwitchStill] = useState<{ token: string; src: string } | null>(null)

  const playerRef = useRef<VideoPlayerHandle | null>(null)

  useEffect(() => {
    if (!tabId) return
    registerVideoAudio(tabId, {
      getMuted: () => playerRef.current?.getMuted() ?? false,
      setMuted: (muted) => playerRef.current?.setMuted(muted),
      element: playerRef.current?.getVideoElement() ?? null,
    })
    return () => registerVideoAudio(tabId, null)
  }, [tabId, relayUrl])

  const lastProgressRef = useRef(0)
  const currentSourceRef = useRef<string>('')
  const listRef = useRef<HTMLDivElement | null>(null)
  const rowRefs = useRef<Array<HTMLDivElement | null>>([])
  const chapterListRef = useRef<HTMLDivElement | null>(null)

  const segments = transcript?.segments ?? []
  const activeIdx = segments.length ? segmentIndexAt(segments, currentMs) : -1

  /** Current source's chapter rows */
  const recapOfSource = video?.recaps?.[currentSource] ?? null
  const chapterRows = recapOfSource?.chapters ?? []

  /** Which chapter playback falls in */
  const activeChapterIdx = chapterRows.length
    ? chapterRows.reduce((acc, ch, i) => (currentMs >= ch.startMs ? i : acc), -1)
    : -1

  /** Total transcript subtitle character count: used to cap 50,000 chars to avoid context explosion */
  const totalTranscriptChars = useMemo(() => {
    return segments.reduce((sum, seg) => sum + (seg.text ? seg.text.length : 0), 0)
  }, [segments])

  /**
   * Resolve the video source
   */
  const runResolve = useCallback(
    async (text: string, fields?: Record<string, string | number | boolean>) => {
      if (!text || busy) return
      const frame = playerRef.current?.captureFrame() ?? null
      if (frame) setSwitchStill({ token: Math.random().toString(36).slice(2), src: frame })
      setBusy(true)
      setError(null)
      setTranscriptNote(null)
      try {
        const src = await resolveVideoSource(text, fields)
        const url = await openRelayStream(src)
        setSource(src)
        setRelayUrl(url)
        setTranscript(src.transcript ?? null)
        if (src.transcript) setTranscriptNote(null)
        else if (src.transcriptError) setTranscriptNote(t('Failed to fetch subtitles: {0}', src.transcriptError))
        else setTranscriptNote(t('This source has no subtitles: for login-required platforms, fill in credentials under Settings → Plugins and retry.'))
        setCurrentMs(0)
        currentSourceRef.current = text
        setCurrentSource(text)
        lastProgressRef.current = 0
        onResolved?.(src.title)
        if (video && text !== (video.selection?.source ?? video.input)) onSelection?.(text, src.title)
        if (pendingSeekMsRef.current !== null) {
          const targetSeek = pendingSeekMsRef.current
          pendingSeekMsRef.current = null
          window.setTimeout(() => {
            playerRef.current?.seekMs(targetSeek)
          }, 350)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    },
    [busy, onResolved, video, onSelection],
  )

  const autoResolvedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!video) return
    const targetSource = video.selection?.source ?? video.input
    const key = `${video.id}::${targetSource}`
    if (autoResolvedRef.current === key) return
    autoResolvedRef.current = key
    void runResolve(targetSource, video.fields)
  }, [video, runResolve])

  /**
   * Register the video hyperlink (moji:video protocol) jump handler
   */
  useEffect(() => {
    if (!active) return

    const handleJump = (target: VideoJumpTarget) => {
      const pages = source?.pages ?? []
      if (typeof target.page === 'number' && pages.length > 0) {
        const targetPage = pages.find((p) => p.page === target.page)
        if (targetPage && !targetPage.current) {
          pendingSeekMsRef.current = typeof target.timeMs === 'number' ? target.timeMs : null
          void runResolve(targetPage.source, video?.fields)
          return
        }
      }
      if (typeof target.timeMs === 'number') {
        playerRef.current?.seekMs(target.timeMs)
      }
    }

    const restore = setVideoLinkHandler((target) => {
      handleJump(target)
    })

    const onCustomJump = (e: Event) => {
      const detail = (e as CustomEvent<VideoJumpTarget>).detail
      if (detail && typeof detail.timeMs === 'number') {
        handleJump(detail)
      }
    }
    window.addEventListener('moji:video:jump', onCustomJump)

    return () => {
      restore()
      window.removeEventListener('moji:video:jump', onCustomJump)
    }
  }, [active, source?.pages, runResolve, video?.fields])

  /** Progress report */
  useEffect(() => {
    const el = playerRef.current?.getVideoElement()
    if (!el || !onProgress) return
    const flush = () => {
      const ms = el.currentTime * 1000
      lastProgressRef.current = ms
      onProgress(ms, currentSourceRef.current)
    }
    el.addEventListener('pause', flush)
    el.addEventListener('ended', flush)
    return () => {
      el.removeEventListener('pause', flush)
      el.removeEventListener('ended', flush)
    }
  }, [relayUrl, onProgress])

  /** Resume playback */
  const resumedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!relayUrl || !video) return
    const resumeKey = video.id + '|' + currentSourceRef.current
    if (resumedRef.current === resumeKey) return
    resumedRef.current = resumeKey
    const progress = video.progress
    if (!progress) return
    if (progress.source && progress.source !== currentSourceRef.current) return
    const saved = progress.positionMs
    if (saved < 5000) return
    if (source?.durationMs && saved > source.durationMs - 5000) return
    const timer = window.setTimeout(() => {
      playerRef.current?.seekMs(saved)
      lastProgressRef.current = saved
    }, 350)
    return () => window.clearTimeout(timer)
  }, [relayUrl, video, source?.durationMs])

  const seekMs = useCallback((ms: number) => {
    playerRef.current?.seekMs(ms)
  }, [])

  /**
   * Generate content chapters for the current video (no longer generating a video summary):
   * output is the semantic chapter list only; chapter points update into the progress bar and
   * overlay chapter list.
   */
  const runChapters = useCallback(async (force = false) => {
    if (!transcript?.segments?.length || chaptersBusy) return
    const src = currentSourceRef.current || currentSource
    if (!force && video?.recaps?.[src]?.chapters?.length) return
    setChaptersBusy(true)
    setError(null)
    try {
      const chapters = await summarizeVideoChapters({
        title: source?.title ?? video?.title ?? '',
        transcript,
      })
      onSaveRecap?.(src, { summary: recapOfSource?.summary ?? '', chapters })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setChaptersBusy(false)
    }
  }, [transcript, chaptersBusy, currentSource, video?.recaps, video?.title, source?.title, onSaveRecap, recapOfSource?.summary])

  const autoChapterTriedRef = useRef<Set<string>>(new Set())
  const runChaptersRef = useRef<(force?: boolean) => Promise<void>>(async () => {})
  useEffect(() => {
    runChaptersRef.current = runChapters
  })

  /**
   * Auto-generate chapters right away when the video plays:
   * capped at 50,000 characters; beyond 50,000, generation requires a manual click.
   */
  const triggerAutoChaptersOnPlay = useCallback(() => {
    if (!video || !transcript?.segments?.length) return
    if (totalTranscriptChars > 50000) return
    const src = currentSourceRef.current || currentSource
    if (!src) return
    if (video.recaps?.[src]?.chapters?.length) return
    if (chaptersBusy) return
    const key = `${video.id}::${src}`
    if (autoChapterTriedRef.current.has(key)) return
    autoChapterTriedRef.current.add(key)
    void runChaptersRef.current()
  }, [video, transcript, totalTranscriptChars, currentSource, chaptersBusy])

  /** Current subtitle row follow positioning */
  useEffect(() => {
    const list = listRef.current
    const row = activeIdx >= 0 ? rowRefs.current[activeIdx] : null
    if (!list || !row) return
    const contentTop = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop
    const max = Math.max(0, list.scrollHeight - list.clientHeight)
    const target = Math.max(0, Math.min(max, Math.round(contentTop - list.clientHeight * 0.2)))
    if (target !== list.scrollTop) list.scrollTo({ top: target, behavior: 'smooth' })
  }, [activeIdx, transcript])

  /** VideoPlayer onTimeUpdate: update current time + trigger on-playback auto chapters + report progress with 5s throttle (original facade inline callback moved over unchanged) */
  const handleTimeUpdate = (ms: number) => {
    setCurrentMs(ms)
    triggerAutoChaptersOnPlay()
    if (Math.abs(ms - lastProgressRef.current) >= 5000) {
      lastProgressRef.current = ms
      onProgress?.(ms, currentSourceRef.current)
    }
  }

  /** VideoPlayer onSeeked: update current time and report progress immediately (original facade inline callback moved over unchanged) */
  const handleSeeked = (ms: number) => {
    setCurrentMs(ms)
    lastProgressRef.current = ms
    onProgress?.(ms, currentSourceRef.current)
  }

  /** VideoPlayer onExternalSubtitleLoaded: after external subtitle loads, replace the transcript and clear the failure notice (original facade inline callback moved over unchanged) */
  const applyExternalSubtitle = (extTranscript: Transcript) => {
    setTranscript(extTranscript)
    setTranscriptNote(null)
  }

  return {
    busy,
    error,
    relayUrl,
    source,
    transcript,
    transcriptNote,
    /** Player position at this moment (ms) */
    currentMs,
    chaptersBusy,
    /** Episode-change curtain */
    switchStill,
    playerRef,
    listRef,
    rowRefs,
    chapterListRef,
    segments,
    activeIdx,
    chapterRows,
    activeChapterIdx,
    totalTranscriptChars,
    runResolve,
    seekMs,
    runChapters,
    triggerAutoChaptersOnPlay,
    handleTimeUpdate,
    handleSeeked,
    applyExternalSubtitle,
  }
}
