import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import type { StageViewport } from '../../../learn/classroom/StageViewport'
import { ActionCompiler } from '../../../learn/classroom/ActionCompiler'
import { LessonScheduler } from '../../../learn/classroom/LessonScheduler'
import { defaultClassroomTTS } from '../../../learn/classroom/ttsAdapter'
import { createDefaultLessonCourse } from '../../../learn/classroom/defaults'
import { getEdges, getNodeOfKind } from '../../../learn/v4/selectors'
import type {
  ClassroomEntity,
  LessonCourse,
  SchedulerSnapshot,
  TimelineBeat,
  SubtitleStyleConfig,
} from '../../../learn/classroom/types'
import { DEFAULT_SUBTITLE_SETTINGS } from '../../../learn/classroom/types'
import type { LearnStore } from '../../../learn/types'
import ClassroomStage from './ClassroomStage'
import ClassroomTimeline from './ClassroomTimeline'
import ClassroomControls from './ClassroomControls'
import ClassroomResourceDock from './ClassroomResourceDock'
import ClassroomEditorModal from './ClassroomEditorModal'
import { useClassroomVideoExport } from './useClassroomVideoExport'
import { Presentation, Sparkles, FileCode } from 'lucide-react'
import { t } from '../../../i18n'

export interface ClassroomViewProps {
  classroomId: string
  store: LearnStore
  onOpenTab: (kind: string, targetId: string, extra?: Record<string, unknown>) => void
  onGenerateClassroom?: (classroomId: string) => void
  onUpdateClassroom?: (entity: ClassroomEntity) => void
  onToast?: (message: string) => void
  /** File classroom: body comes from the XML file, not the node's data.course */
  courseOverride?: LessonCourse
  titleOverride?: string
  /** File classrooms edit XML directly; legacy node classrooms still use JSON */
  dslFormat?: 'json' | 'xml'
  /** Open the source file (source-code view) */
  onEditSource?: () => void
}

export default function ClassroomView({
  classroomId,
  store,
  onOpenTab,
  onGenerateClassroom,
  onUpdateClassroom,
  onToast,
  courseOverride,
  titleOverride,
  dslFormat = 'json',
  onEditSource,
}: ClassroomViewProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const entity = useMemo<ClassroomEntity>(() => {
    const rec = getNodeOfKind(store, classroomId, 'classroom')
    const course = courseOverride ?? rec?.data.course ?? createDefaultLessonCourse('新课堂')
    return {
      id: classroomId,
      title: titleOverride ?? rec?.title ?? '新课堂',
      createdAt: rec?.createdAt ?? 0,
      updatedAt: rec?.updatedAt ?? 0,
      course,
      childNodeIds: getEdges(store).filter((e) => e.from === classroomId).map((e) => e.to),
    }
  }, [classroomId, store, courseOverride, titleOverride])
  const [course, setCourse] = useState<LessonCourse>(() => entity.course)

  useEffect(() => {
    setCourse(entity.course)
  }, [entity])

  // Scheduler and viewport references
  const viewportRef = useRef<StageViewport | null>(null)
  const schedulerRef = useRef<LessonScheduler | null>(null)

  // Playback state snapshot
  const [snapshot, setSnapshot] = useState<SchedulerSnapshot>({
    status: 'idle',
    sceneIndex: 0,
    actionIndex: 0,
    activeBeatIndex: 0,
    playbackRate: 1.0,
  })
  const [beats, setBeats] = useState<TimelineBeat[]>([])

  // Subtitle config (default white text with black outline, on by default; user preference remembered)
  const [showSubtitle, setShowSubtitle] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem('moji:classroom:subtitle_show')
      return v !== null ? v === 'true' : true
    } catch {
      return true
    }
  })

  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyleConfig>(() => {
    try {
      const raw = localStorage.getItem('moji:classroom:subtitle_style')
      if (raw) return { ...DEFAULT_SUBTITLE_SETTINGS.style, ...JSON.parse(raw) }
    } catch {}
    return DEFAULT_SUBTITLE_SETTINGS.style
  })

  const handleToggleSubtitle = useCallback(() => {
    setShowSubtitle((prev) => {
      const next = !prev
      try {
        localStorage.setItem('moji:classroom:subtitle_show', String(next))
      } catch {}
      return next
    })
  }, [])

  const handleChangeSubtitleStyle = useCallback((patch: Partial<SubtitleStyleConfig>) => {
    setSubtitleStyle((prev) => {
      const next = { ...prev, ...patch }
      try {
        localStorage.setItem('moji:classroom:subtitle_style', JSON.stringify(next))
      } catch {}
      return next
    })
  }, [])

  // UI state
  const [isResourcesOpen, setIsResourcesOpen] = useState(false)
  const [isEditorOpen, setIsEditorOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)

  // Get the mounted child-node list (look up downstream in the V4 graph)
  const childNodeIds = useMemo(() => {
    return getEdges(store).filter((e) => e.from === classroomId).map((e) => e.to)
  }, [store, classroomId])

  // Initialize the scheduler when StageViewport is ready
  const handleViewportReady = useCallback((vp: StageViewport) => {
    viewportRef.current = vp
    const compiler = new ActionCompiler(vp, defaultClassroomTTS)
    const scheduler = new LessonScheduler(course, vp, compiler, (s) => {
      setSnapshot(s)
    })
    schedulerRef.current = scheduler
    setBeats(scheduler.getBeats())

    // Disable autoplay; mount the first frame on initial attach, stay idle-ready, wait for the user to press play
    scheduler.mountInitial()
  }, [course])

  // Fullscreen state sync
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement)
      setTimeout(() => viewportRef.current?.recalculateScale(), 100)
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      schedulerRef.current?.destroy()
      schedulerRef.current = null
    }
  }, [])

  // Keyboard shortcuts (space play/pause, left/right arrows switch beats)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return

      if (e.code === 'Space') {
        e.preventDefault()
        if (snapshot.status === 'playing') {
          schedulerRef.current?.pause()
        } else {
          schedulerRef.current?.play()
        }
      } else if (e.code === 'ArrowRight') {
        e.preventDefault()
        schedulerRef.current?.nextBeat()
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault()
        schedulerRef.current?.prevBeat()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [snapshot.status])

  // Control actions
  const handleTogglePlay = () => {
    if (snapshot.status === 'playing') {
      schedulerRef.current?.pause()
    } else {
      schedulerRef.current?.play()
    }
  }

  const handlePrevBeat = () => schedulerRef.current?.prevBeat()
  const handleNextBeat = () => schedulerRef.current?.nextBeat()
  const handleSetRate = (rate: number) => schedulerRef.current?.setPlaybackRate(rate)
  const handleReplay = () => schedulerRef.current?.seekTo(0, 0)
  const handleSeek = (sIdx: number, aIdx: number) => schedulerRef.current?.seekTo(sIdx, aIdx)

  const { exportState, startExport, cancelExport } = useClassroomVideoExport({
    status: snapshot.status,
    title: course.title || t('课堂'),
    getScheduler: () => schedulerRef.current,
    // Capture the 'stage outer layer' rather than a single canvas: the subtitle overlay is its sibling and goes into the video too
    getStageElement: () => viewportRef.current?.getHost().parentElement ?? null,
    onToast: onToast ?? (() => {}),
  })

  const handleToggleFullscreen = () => {
    if (!rootRef.current) return
    if (!document.fullscreenElement) {
      rootRef.current.requestFullscreen().catch(() => {})
    } else {
      document.exitFullscreen().catch(() => {})
    }
  }

  // Save and hot-reload the courseware DSL
  const handleSaveCourse = (nextCourse: LessonCourse) => {
    setCourse(nextCourse)
    const nextEntity: ClassroomEntity = {
      ...entity,
      title: nextCourse.title || entity.title,
      course: nextCourse,
    }
    onUpdateClassroom?.(nextEntity)

    if (schedulerRef.current) {
      schedulerRef.current.updateCourse(nextCourse)
      setBeats(schedulerRef.current.getBeats())
      if (nextCourse.scenes.length > 0) {
        schedulerRef.current.seekTo(0, 0)
      }
    }
  }

  const currentScene = course.scenes[snapshot.sceneIndex]
  const isCourseEmpty = course.scenes.length === 0

  return (
    <div
      ref={rootRef}
      className="flex flex-col w-full h-full min-h-0 bg-paper text-ink overflow-hidden select-none"
    >
      {/* Top title bar: follows the theme palette */}
      <header className="flex items-center justify-between px-5 py-2.5 border-b border-line/60 bg-card/70 backdrop-blur-md shrink-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center justify-center w-8 h-8 rounded-xl bg-seal/15 text-seal shrink-0 shadow-2xs">
            <Presentation size={17} />
          </div>
          <div className="flex items-baseline gap-2 min-w-0">
            <h1 className="text-[14px] font-bold text-ink-strong truncate">
              {course.title || t('课堂')}
            </h1>
            {currentScene && (
              <span className="text-[12px] text-ink-soft truncate opacity-85">
                · {currentScene.title}
              </span>
            )}
          </div>
        </div>

        {/* Right: frame progress pill and fullscreen entry */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-line/40 text-[11px] font-mono text-ink-soft">
            <span>{t('画面')}</span>
            <span className="font-bold text-ink">
              {isCourseEmpty ? '0' : snapshot.sceneIndex + 1} / {course.scenes.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsEditorOpen(true)}
            title={dslFormat === 'xml' ? t('编写 XML') : t('编写 DSL')}
            className="p-1.5 rounded-lg text-ink-soft hover:bg-line/60 hover:text-ink transition cursor-pointer"
          >
            <FileCode size={16} />
          </button>
          {onEditSource && (
            <button
              type="button"
              onClick={onEditSource}
              className="rounded-lg px-2.5 py-1 text-[11px] font-medium text-ink-soft transition hover:bg-line/60 hover:text-ink"
            >
              {t('编辑源码')}
            </button>
          )}
        </div>
      </header>

      {/* Main stage and side resource dock */}
      <div className="flex flex-1 min-h-0 relative overflow-hidden bg-paper-deep">
        {/* Empty courseware guide state */}
        {isCourseEmpty ? (
          <div className="flex-1 w-full h-full flex items-center justify-center p-6 select-none bg-paper-deep">
            <div className="flex flex-col items-center gap-5 max-w-md text-center p-8 rounded-3xl bg-card border border-line shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-200">
              <div className="flex items-center justify-center w-16 h-16 rounded-2xl bg-seal/15 text-seal border border-seal/20 shadow-md">
                <Presentation size={32} />
              </div>
              <div className="space-y-2">
                <div className="text-[20px] font-bold text-ink-strong">{t('课堂尚未生成')}</div>
                <div className="text-[13px] text-ink-soft leading-relaxed">
                  {t('当前课堂暂无画面与动作。您可以让 AI 导师结合上游教学内容，生成 16:9 连续播放的课堂视频，或手动编写课件 DSL。')}
                </div>
              </div>
              <div className="flex items-center gap-3 w-full pt-2">
                <button
                  type="button"
                  onClick={() => onGenerateClassroom?.(classroomId)}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-seal hover:bg-seal-deep text-white font-bold text-[13.5px] shadow-lg shadow-seal/25 transition active:scale-98 cursor-pointer"
                >
                  <Sparkles size={16} />
                  <span>{t('生成课堂')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditorOpen(true)}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-card hover:bg-line/40 text-ink-soft hover:text-ink font-medium text-[13px] transition active:scale-98 cursor-pointer border border-line"
                >
                  <FileCode size={15} />
                  <span>{t('编写 DSL')}</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <ClassroomStage
            onViewportReady={handleViewportReady}
            subtitle={snapshot.subtitle}
            status={snapshot.status}
            showSubtitle={showSubtitle}
            subtitleStyle={subtitleStyle}
          />
        )}

        {/* Related child resource dock */}
        {isResourcesOpen && (
          <ClassroomResourceDock
            store={store}
            classroomId={classroomId}
            childNodeIds={childNodeIds}
            onClose={() => setIsResourcesOpen(false)}
            onOpenTab={onOpenTab}
          />
        )}
      </div>

      {/* Bottom beat timeline, no scale marks */}
      <ClassroomTimeline
        beats={beats}
        activeBeatIndex={snapshot.activeBeatIndex}
        status={snapshot.status}
        onSeek={handleSeek}
      />

      {/* Bottom control bar: follows the theme colors */}
      <ClassroomControls
        status={snapshot.status}
        playbackRate={snapshot.playbackRate}
        onTogglePlay={handleTogglePlay}
        onPrevBeat={handlePrevBeat}
        onNextBeat={handleNextBeat}
        onSetRate={handleSetRate}
        onReplay={handleReplay}
        isFullscreen={isFullscreen}
        onToggleFullscreen={handleToggleFullscreen}
        onToggleResources={() => setIsResourcesOpen((o) => !o)}
        hasResources={childNodeIds.length > 0}
        isResourcesOpen={isResourcesOpen}
        onOpenEditor={() => setIsEditorOpen(true)}
        showSubtitle={showSubtitle}
        onToggleSubtitle={handleToggleSubtitle}
        subtitleStyle={subtitleStyle}
        onChangeSubtitleStyle={handleChangeSubtitleStyle}
        exportState={exportState}
        onExportVideo={startExport}
        onCancelExport={cancelExport}
      />

      {/* Courseware JSON editor modal */}
      {isEditorOpen && (
        <ClassroomEditorModal
          course={course}
          format={dslFormat}
          onClose={() => setIsEditorOpen(false)}
          onSave={handleSaveCourse}
        />
      )}
    </div>
  )
}
