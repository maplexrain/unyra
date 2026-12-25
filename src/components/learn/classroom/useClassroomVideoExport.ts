import { useCallback, useEffect, useRef, useState } from 'react'
import { native } from '../../../lib/native'
import { t } from '../../../i18n'
import { defaultClassroomTTS } from '../../../learn/classroom/ttsAdapter'
import { beginSfxCapture } from '../../../learn/classroom/sfx/sfxEngine'
import type { LessonScheduler } from '../../../learn/classroom/LessonScheduler'
import type { PlaybackStatus } from '../../../learn/classroom/types'

/** Exported canvas is fixed at 16:9; the classroom canvas itself is 16:9, so screenshots only scale proportionally and pad */
const OUT_W = 1280
const OUT_H = 720
const FRAME_INTERVAL_MS = 1000 / 20

export type ClassroomVideoExportState = 'idle' | 'recording' | 'saving'

const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
]

/** Pick the recording format supported by current Chromium; MP4 first, fall back to WebM if unsupported */
export function pickClassroomVideoMime(
  isSupported: (mime: string) => boolean = (mime) =>
    typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime),
): string | null {
  return MIME_CANDIDATES.find((mime) => isSupported(mime)) ?? null
}

export function classroomVideoExtension(mime: string): 'mp4' | 'webm' {
  return mime.startsWith('video/mp4') ? 'mp4' : 'webm'
}

function safeFileName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim()
  return cleaned || t('Classroom video')
}

/** Mix the TTS and sound-effect audio streams into one; use a single stream directly, without creating an extra AudioContext */
function mixAudioStreams(streams: MediaStream[]): {
  stream: MediaStream
  ctx: AudioContext | null
} | null {
  if (streams.length === 0) return null
  if (streams.length === 1) return { stream: streams[0], ctx: null }
  if (typeof window === 'undefined') return { stream: streams[0], ctx: null }
  const AC: typeof AudioContext | undefined =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return { stream: streams[0], ctx: null }
  try {
    const ctx = new AC()
    const dest = ctx.createMediaStreamDestination()
    for (const stream of streams) {
      ctx.createMediaStreamSource(stream).connect(dest)
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    return { stream: dest.stream, ctx }
  } catch {
    return { stream: streams[0], ctx: null }
  }
}

export interface ClassroomVideoExportOptions {
  status: PlaybackStatus
  title: string
  getScheduler: () => LessonScheduler | null
  getStageElement: () => HTMLElement | null
  onToast: (message: string) => void
}

/**
 * Record the current classroom as a video played for real: visuals come from consecutive window
 * screenshot frames, audio from the classroom TTS WebAudio capture. No FFmpeg: output MP4
 * directly when Chromium supports H.264/AAC, and fall back explicitly to WebM otherwise.
 */
export function useClassroomVideoExport({
  status,
  title,
  getScheduler,
  getStageElement,
  onToast,
}: ClassroomVideoExportOptions) {
  const [state, setState] = useState<ClassroomVideoExportState>('idle')
  const stateRef = useRef<ClassroomVideoExportState>('idle')
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const frameTimerRef = useRef<number | null>(null)
  const frameBusyRef = useRef(false)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const mixCtxRef = useRef<AudioContext | null>(null)
  const rectRef = useRef<DOMRect | null>(null)
  const cancelRef = useRef(false)
  const endedTimerRef = useRef<number | null>(null)
  const playbackSeenRef = useRef(false)
  const optionsRef = useRef({ title, getStageElement, onToast })
  optionsRef.current = { title, getStageElement, onToast }

  const setExportState = useCallback((next: ClassroomVideoExportState) => {
    stateRef.current = next
    setState(next)
  }, [])

  const stopFrameLoop = useCallback(() => {
    if (frameTimerRef.current !== null) {
      window.clearInterval(frameTimerRef.current)
      frameTimerRef.current = null
    }
  }, [])

  const drawFrame = useCallback(async () => {
    if (frameBusyRef.current) return
    const canvas = canvasRef.current
    const rect = rectRef.current
    if (!canvas || !rect || rect.width < 2 || rect.height < 2) return
    frameBusyRef.current = true
    try {
      const shot = await native().window.capture({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      })
      if (!shot.ok || !shot.dataUrl) return
      const img = new Image()
      img.src = shot.dataUrl
      await img.decode()
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.fillStyle = '#12100e'
      ctx.fillRect(0, 0, OUT_W, OUT_H)
      const scale = Math.min(OUT_W / rect.width, OUT_H / rect.height)
      const dw = rect.width * scale
      const dh = rect.height * scale
      ctx.drawImage(img, (OUT_W - dw) / 2, (OUT_H - dh) / 2, dw, dh)
    } catch {
      // A single frame grab failure does not interrupt the whole recording; continue on the next beat
    } finally {
      frameBusyRef.current = false
    }
  }, [])

  const clearEndedTimer = useCallback(() => {
    if (endedTimerRef.current !== null) {
      window.clearTimeout(endedTimerRef.current)
      endedTimerRef.current = null
    }
  }, [])

  const reset = useCallback(() => {
    stopFrameLoop()
    clearEndedTimer()
    recorderRef.current = null
    chunksRef.current = []
    canvasRef.current = null
    rectRef.current = null
    mixCtxRef.current?.close().catch(() => {})
    mixCtxRef.current = null
    cancelRef.current = false
    setExportState('idle')
  }, [clearEndedTimer, setExportState, stopFrameLoop])

  const saveBlob = useCallback(
    async (blob: Blob, mime: string) => {
      const ext = classroomVideoExtension(mime)
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const filters =
        ext === 'mp4'
          ? [
              { name: t('MP4 video'), extensions: ['mp4'] },
              { name: t('All files'), extensions: ['*'] },
            ]
          : [
              { name: t('WebM video'), extensions: ['webm'] },
              { name: t('All files'), extensions: ['*'] },
            ]
      const res = await native().saveBinary({
        suggestedName: `${safeFileName(optionsRef.current.title)}.${ext}`,
        data: bytes,
        title: t('Export classroom video'),
        filters,
      })
      if (!res.ok) {
        if (res.canceled) {
          optionsRef.current.onToast(t('Export cancelled'))
        } else {
          optionsRef.current.onToast(t('Video export failed: {0}', res.error || t('Unknown error')))
        }
        return
      }
      optionsRef.current.onToast(
        ext === 'mp4'
          ? t('Classroom video exported as MP4')
          : t('MP4 encoding is unavailable; exported as WebM'),
      )
    },
    [],
  )

  const stopRecording = useCallback(() => {
    clearEndedTimer()
    stopFrameLoop()
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') {
      setExportState('saving')
      rec.stop()
      return
    }
    reset()
  }, [clearEndedTimer, reset, setExportState, stopFrameLoop])

  const cancel = useCallback(() => {
    cancelRef.current = true
    getScheduler()?.pause()
    stopRecording()
  }, [getScheduler, stopRecording])

  const start = useCallback(async () => {
    if (stateRef.current !== 'idle') return
    if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement === 'undefined') {
      optionsRef.current.onToast(t('Video recording is unavailable in this environment'))
      return
    }
    const scheduler = getScheduler()
    const stage = optionsRef.current.getStageElement()
    if (!scheduler || !stage) {
      optionsRef.current.onToast(t('Classroom is not ready; cannot export video'))
      return
    }
    const mime = pickClassroomVideoMime()
    if (!mime) {
      optionsRef.current.onToast(t('No video encoder available in this environment'))
      return
    }

    const rect = stage.getBoundingClientRect()
    if (rect.width < 32 || rect.height < 32) {
      optionsRef.current.onToast(t('Classroom view is too small to record'))
      return
    }

    const canvas = document.createElement('canvas')
    canvas.width = OUT_W
    canvas.height = OUT_H
    canvasRef.current = canvas
    rectRef.current = rect
    cancelRef.current = false
    playbackSeenRef.current = false
    chunksRef.current = []

    // Grab one frame first, so the video does not open on a blank canvas
    await drawFrame()

    const ttsAudio = defaultClassroomTTS.beginAudioCapture()
    const sfxAudio = beginSfxCapture()
    const mixed = mixAudioStreams(
      [ttsAudio, sfxAudio].filter((stream): stream is MediaStream => !!stream),
    )
    mixCtxRef.current = mixed?.ctx ?? null
    if (!mixed) optionsRef.current.onToast(t('No classroom audio captured; video may be silent'))

    const videoStream = canvas.captureStream(20)
    const tracks = [
      ...videoStream.getVideoTracks(),
      ...(mixed ? mixed.stream.getAudioTracks() : []),
    ]
    const stream = new MediaStream(tracks)
    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: 4_000_000,
        audioBitsPerSecond: 128_000,
      })
    } catch (err) {
      videoStream.getVideoTracks().forEach((track) => track.stop())
      reset()
      optionsRef.current.onToast(
        t('Could not start recording: {0}', err instanceof Error ? err.message : t('Unknown error')),
      )
      return
    }
    recorderRef.current = recorder

    let settled = false
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data)
    }
    recorder.onstop = () => {
      if (settled) return
      settled = true
      const stoppedMime = recorder.mimeType || mime
      const chunks = chunksRef.current
      chunksRef.current = []
      const canceled = cancelRef.current
      cancelRef.current = false
      stopFrameLoop()
      videoStream.getVideoTracks().forEach((track) => track.stop())
      if (canceled) {
        reset()
        optionsRef.current.onToast(t('Export cancelled'))
        return
      }
      const blob = new Blob(chunks, { type: stoppedMime })
      void saveBlob(blob, stoppedMime)
        .catch((err) => {
          optionsRef.current.onToast(
            t('Video export failed: {0}', err instanceof Error ? err.message : t('Unknown error')),
          )
        })
        .finally(() => reset())
    }
    recorder.onerror = () => {
      if (settled) return
      settled = true
      optionsRef.current.onToast(t('Video recording failed'))
      reset()
    }

    try {
      recorder.start(1000)
    } catch (err) {
      reset()
      optionsRef.current.onToast(
        t('Could not start recording: {0}', err instanceof Error ? err.message : t('Unknown error')),
      )
      return
    }

    setExportState('recording')
    optionsRef.current.onToast(t('Recording classroom video; keep the classroom window in front'))
    frameTimerRef.current = window.setInterval(() => void drawFrame(), FRAME_INTERVAL_MS)
    scheduler.seekTo(0, 0)
  }, [drawFrame, getScheduler, reset, saveBlob, setExportState, stopFrameLoop])

  // Natural playback end: keep 400ms for the tail, so the last subtitle and frame make it into the video.
  // Must have seen playing first, so exporting from a classroom that already finished playing is not cut off immediately by stale state.
  useEffect(() => {
    if (status === 'playing') playbackSeenRef.current = true
    if (stateRef.current !== 'recording' || status !== 'ended' || !playbackSeenRef.current) return
    clearEndedTimer()
    endedTimerRef.current = window.setTimeout(() => stopRecording(), 400)
    return clearEndedTimer
  }, [clearEndedTimer, status, stopRecording])

  useEffect(
    () => () => {
      stopFrameLoop()
      clearEndedTimer()
      const rec = recorderRef.current
      if (rec && rec.state !== 'inactive') rec.stop()
    },
    [clearEndedTimer, stopFrameLoop],
  )

  return {
    exportState: state,
    isExporting: state !== 'idle',
    startExport: () => {
      void start().catch((err) => {
        reset()
        optionsRef.current.onToast(
          t('Could not start recording: {0}', err instanceof Error ? err.message : t('Unknown error')),
        )
      })
    },
    cancelExport: cancel,
  }
}
