import { useCallback, useEffect, useRef, useState } from 'react'
import { native } from '../../../lib/native'
import { t } from '../../../i18n'
import { defaultClassroomTTS } from '../../../learn/classroom/ttsAdapter'
import { beginSfxCapture } from '../../../learn/classroom/sfx/sfxEngine'
import type { LessonScheduler } from '../../../learn/classroom/LessonScheduler'
import type { PlaybackStatus } from '../../../learn/classroom/types'

/** 导出画布固定 16:9；课堂画布本身也是 16:9，截图只做等比缩放与留边 */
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

/** 挑选当前 Chromium 支持的录制格式；MP4 优先，实在不支持时退回 WebM */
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
  return cleaned || '课堂视频'
}

/** 把 TTS 与音效两条音频流混成一条；只有一条时直接用，不额外建 AudioContext */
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
 * 把当前课堂按真实播放录成视频：画面来自窗口截图的连续帧，声音来自课堂 TTS 的 WebAudio 捕获。
 * 不引入 FFmpeg：Chromium 支持 H.264/AAC 时直接出 MP4，不支持时明确退回 WebM。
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
      // 单帧抓取失败不打断整段录制；下一拍继续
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
              { name: 'MP4 视频', extensions: ['mp4'] },
              { name: t('全部文件'), extensions: ['*'] },
            ]
          : [
              { name: 'WebM 视频', extensions: ['webm'] },
              { name: t('全部文件'), extensions: ['*'] },
            ]
      const res = await native().saveBinary({
        suggestedName: `${safeFileName(optionsRef.current.title)}.${ext}`,
        data: bytes,
        title: t('导出课堂视频'),
        filters,
      })
      if (!res.ok) {
        if (res.canceled) {
          optionsRef.current.onToast(t('已取消导出'))
        } else {
          optionsRef.current.onToast(t('导出视频失败：{0}', res.error || t('未知错误')))
        }
        return
      }
      optionsRef.current.onToast(
        ext === 'mp4'
          ? t('课堂视频已导出为 MP4')
          : t('当前环境不支持 MP4 编码，已导出为 WebM 视频'),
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
      optionsRef.current.onToast(t('当前环境不支持录制视频'))
      return
    }
    const scheduler = getScheduler()
    const stage = optionsRef.current.getStageElement()
    if (!scheduler || !stage) {
      optionsRef.current.onToast(t('课堂还没有准备好，无法导出视频'))
      return
    }
    const mime = pickClassroomVideoMime()
    if (!mime) {
      optionsRef.current.onToast(t('当前环境没有可用的视频编码器'))
      return
    }

    const rect = stage.getBoundingClientRect()
    if (rect.width < 32 || rect.height < 32) {
      optionsRef.current.onToast(t('课堂画面太小，无法录制'))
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

    // 先抓一帧，避免视频开头是一张空白画布
    await drawFrame()

    const ttsAudio = defaultClassroomTTS.beginAudioCapture()
    const sfxAudio = beginSfxCapture()
    const mixed = mixAudioStreams(
      [ttsAudio, sfxAudio].filter((stream): stream is MediaStream => !!stream),
    )
    mixCtxRef.current = mixed?.ctx ?? null
    if (!mixed) optionsRef.current.onToast(t('未捕获到课堂音频，视频可能只有画面'))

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
        t('无法开始录制：{0}', err instanceof Error ? err.message : t('未知错误')),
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
        optionsRef.current.onToast(t('已取消导出'))
        return
      }
      const blob = new Blob(chunks, { type: stoppedMime })
      void saveBlob(blob, stoppedMime)
        .catch((err) => {
          optionsRef.current.onToast(
            t('导出视频失败：{0}', err instanceof Error ? err.message : t('未知错误')),
          )
        })
        .finally(() => reset())
    }
    recorder.onerror = () => {
      if (settled) return
      settled = true
      optionsRef.current.onToast(t('录制视频失败'))
      reset()
    }

    try {
      recorder.start(1000)
    } catch (err) {
      reset()
      optionsRef.current.onToast(
        t('无法开始录制：{0}', err instanceof Error ? err.message : t('未知错误')),
      )
      return
    }

    setExportState('recording')
    optionsRef.current.onToast(t('开始录制课堂视频，请保持课堂窗口在前台'))
    frameTimerRef.current = window.setInterval(() => void drawFrame(), FRAME_INTERVAL_MS)
    scheduler.seekTo(0, 0)
  }, [drawFrame, getScheduler, reset, saveBlob, setExportState, stopFrameLoop])

  // 播放自然结束：留 400ms 收尾，确保最后一句字幕与画面进入视频。
  // 必须先见过 playing，避免从「已演播完毕」的课堂点导出时被旧状态立刻收掉。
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
          t('无法开始录制：{0}', err instanceof Error ? err.message : t('未知错误')),
        )
      })
    },
    cancelExport: cancel,
  }
}
