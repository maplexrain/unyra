/**
 * Deterministic classroom runtime scheduler (LessonScheduler).
 * Drives action lifecycle, maintains blocking/non-blocking dual-channel concurrency,
 * and performs 0ms deterministic silent fast-forward (Deterministic Seek).
 */
import type { ActionCompiler } from './ActionCompiler'
import type { StageViewport } from './StageViewport'
import { startSfx, stopAllSfx, type SfxHandle } from './sfx/sfxEngine'
import { buildTimelineBeats, findBeatIndex } from './timeline'
import type {
  LessonAction,
  LessonCourse,
  PlaybackStatus,
  RunningTask,
  SchedulerSnapshot,
  TimelineBeat,
} from './types'

export class LessonScheduler {
  private status: PlaybackStatus = 'idle'
  private sceneIndex = 0
  private actionIndex = 0
  private playbackRate = 1.0

  private activeBlockingTask: RunningTask | null = null
  private activeSceneSfx: SfxHandle | null = null
  private backgroundTasks = new Set<RunningTask>()
  private runToken = 0
  private beats: TimelineBeat[] = []
  private resumeWaiters: Array<() => void> = []

  private course: LessonCourse
  private stage: StageViewport
  private compiler: ActionCompiler
  private onStateChange: (snapshot: SchedulerSnapshot) => void

  constructor(
    course: LessonCourse,
    stage: StageViewport,
    compiler: ActionCompiler,
    onStateChange: (snapshot: SchedulerSnapshot) => void,
  ) {
    this.course = course
    this.stage = stage
    this.compiler = compiler
    this.onStateChange = onStateChange
    this.beats = buildTimelineBeats(this.course)
    this.maintainPreloadBuffer()
  }

  /** Get the timeline beat list */
  public getBeats(): TimelineBeat[] {
    return this.beats
  }

  /** Update the current course (e.g. when streaming-appending a Scene) */
  public updateCourse(course: LessonCourse): void {
    this.course = course
    this.beats = buildTimelineBeats(this.course)
    this.emitState()
  }

  /** Set playback speed */
  public setPlaybackRate(rate: number): void {
    this.playbackRate = Math.max(0.5, Math.min(3.0, rate))
    this.emitState()
  }

  /** Get the current snapshot */
  public getSnapshot(): SchedulerSnapshot {
    return this.buildSnapshot()
  }

  /** Initialize and mount the first scene DOM, staying idle pending a manual play trigger (fully muted) */
  public mountInitial(): void {
    if (this.course.scenes.length > 0) {
      const scene = this.course.scenes[0]
      this.stage.mountScene(scene.html ?? '')
      this.sceneIndex = 0
      this.actionIndex = 0
      this.status = 'idle'
      this.maintainPreloadBuffer()
      this.emitState()
    }
  }

  /** Start or resume playback */
  public async play(): Promise<void> {
    if (this.status === 'playing') return
    if (this.status === 'paused') {
      this.resume()
      return
    }

    if (this.status === 'ended') {
      this.sceneIndex = 0
      this.actionIndex = 0
    }

    this.status = 'playing'
    const currentToken = ++this.runToken
    this.maintainPreloadBuffer()
    this.emitState()

    while (this.sceneIndex < this.course.scenes.length) {
      if (currentToken !== this.runToken) return
      const scene = this.course.scenes[this.sceneIndex]
      const actions = scene.actions ?? []

      if (this.actionIndex === 0) {
        this.stage.mountScene(scene.html ?? '')
        if (scene.sfx && scene.sfx !== 'none') {
          this.activeSceneSfx?.stop()
          this.activeSceneSfx = startSfx(scene.sfx, { rate: this.playbackRate })
        }
      }

      while (this.actionIndex < actions.length) {
        if (currentToken !== this.runToken) return
        if (this.isPaused()) {
          await this.waitWhilePaused(currentToken)
          if (currentToken !== this.runToken) return
        }
        const action = actions[this.actionIndex]

        if (action.type === 'checkpoint') {
          // Checkpoints in legacy courseware no longer pause: the classroom plays continuously, skip directly to avoid stalling progress
          this.actionIndex++
          this.maintainPreloadBuffer()
          continue
        }

        if (action.type === 'speak') {
          this.maintainPreloadBuffer()
          let voiceEmitted = false
          const onVoiceReady = () => {
            if (!voiceEmitted && currentToken === this.runToken) {
              voiceEmitted = true
              this.emitState(action)
            }
          }

          const task = this.compiler.compile(action, this.playbackRate, onVoiceReady)
          const fallbackTimer = window.setTimeout(onVoiceReady, 60)

          const isBlocking = action.blocking ?? true
          if (isBlocking) {
            this.activeBlockingTask = task
            await task.finished
            clearTimeout(fallbackTimer)
            this.activeBlockingTask = null
            if (currentToken !== this.runToken) return
            // The task may have been ended externally while paused (another voice, tab switch):
            // never race ahead while the scheduler is paused.
            await this.waitWhilePaused(currentToken)
            if (currentToken !== this.runToken) return
          } else {
            this.backgroundTasks.add(task)
            task.finished.finally(() => {
              clearTimeout(fallbackTimer)
              this.backgroundTasks.delete(task)
            })
          }

          this.actionIndex++
          this.maintainPreloadBuffer()
          continue
        }

        this.emitState(action)
        const task = this.compiler.compile(action, this.playbackRate)
        const isBlocking = action.blocking ?? false

        if (isBlocking) {
          this.activeBlockingTask = task
          await task.finished
          this.activeBlockingTask = null
          if (currentToken !== this.runToken) return
          await this.waitWhilePaused(currentToken)
          if (currentToken !== this.runToken) return
        } else {
          this.backgroundTasks.add(task)
          task.finished.finally(() => {
            this.backgroundTasks.delete(task)
          })
        }

        this.actionIndex++
      }

      this.flushBackgroundTasks()
      this.sceneIndex++
      this.actionIndex = 0
      this.maintainPreloadBuffer()
    }

    if (currentToken === this.runToken) {
      this.status = 'ended'
      this.emitState()
    }
  }

  /** Pause playback */
  public pause(): void {
    if (this.status !== 'playing') return
    this.status = 'paused'
    this.activeSceneSfx?.stop()
    this.activeSceneSfx = null
    this.activeBlockingTask?.pause()
    this.backgroundTasks.forEach((t) => t.pause())
    this.emitState()
  }

  /** Resume playback */
  public resume(): void {
    if (this.status !== 'paused') return
    this.status = 'playing'
    this.activeBlockingTask?.resume()
    this.backgroundTasks.forEach((t) => t.resume())
    this.releaseResumeWaiters()
    this.emitState()
  }

  private isPaused(): boolean {
    return this.status === 'paused'
  }

  private waitWhilePaused(currentToken: number): Promise<void> {
    if (this.status !== 'paused' || currentToken !== this.runToken) return Promise.resolve()
    return new Promise<void>((resolve) => {
      this.resumeWaiters.push(resolve)
    })
  }

  private releaseResumeWaiters(): void {
    const waiters = this.resumeWaiters.splice(0)
    for (const resolve of waiters) resolve()
  }

  /** Legacy interface kept as a no-op: the classroom no longer has checkpoints that can stall */
  public continueFromCheckpoint(): void {}

  /**
   * Jump to any beat (Deterministic Seek, fully muted fast-forward pre-state).
   */
  public seekTo(targetSceneIndex: number, targetActionIndex: number): void {
    this.runToken++
    this.releaseResumeWaiters()
    this.activeSceneSfx?.stop()
    this.activeSceneSfx = null
    stopAllSfx()
    this.activeBlockingTask?.abort()
    this.activeBlockingTask = null
    this.abortBackgroundTasks()

    const targetScene = this.course.scenes[targetSceneIndex]
    if (!targetScene) return

    this.stage.mountScene(targetScene.html ?? '')

    const targetActions = targetScene.actions ?? []
    const end = Math.min(targetActionIndex, targetActions.length)
    for (let i = 0; i < end; i++) {
      const prevAction = targetActions[i]
      if (prevAction.type === 'visual') {
        const fastTask = this.compiler.compile(prevAction, 1.0, undefined, { silent: true })
        fastTask.instantFinish()
      }
    }

    this.sceneIndex = targetSceneIndex
    this.actionIndex = targetActionIndex
    this.status = 'idle'
    this.maintainPreloadBuffer()
    this.play()
  }

  /** Jump to the next beat */
  public nextBeat(): void {
    const curBeatIdx = findBeatIndex(this.beats, this.sceneIndex, this.actionIndex)
    if (curBeatIdx + 1 < this.beats.length) {
      const nextBeat = this.beats[curBeatIdx + 1]
      this.seekTo(nextBeat.sceneIndex, nextBeat.startActionIndex)
    }
  }

  /** Jump to the previous beat */
  public prevBeat(): void {
    const curBeatIdx = findBeatIndex(this.beats, this.sceneIndex, this.actionIndex)
    if (curBeatIdx - 1 >= 0) {
      const prevBeat = this.beats[curBeatIdx - 1]
      this.seekTo(prevBeat.sceneIndex, prevBeat.startActionIndex)
    } else {
      const cur = this.beats[0]
      if (cur) this.seekTo(cur.sceneIndex, cur.startActionIndex)
    }
  }

  /** Maintain the TTS preload sliding window looking back three sentences */
  public maintainPreloadBuffer(): void {
    const queue: string[] = []
    let s = this.sceneIndex
    let a = this.actionIndex

    while (s < this.course.scenes.length && queue.length < 3) {
      const scene = this.course.scenes[s]
      const actions = scene.actions ?? []
      while (a < actions.length && queue.length < 3) {
        const act = actions[a]
        if (act.type === 'speak' && act.text.trim()) {
          queue.push(act.text.trim())
        }
        a++
      }
      s++
      a = 0
    }

    for (const text of queue) {
      this.compiler.preloadSpeak(text, this.playbackRate)
    }
  }

  private flushBackgroundTasks(): void {
    this.backgroundTasks.forEach((t) => t.instantFinish())
    this.backgroundTasks.clear()
  }

  private abortBackgroundTasks(): void {
    this.backgroundTasks.forEach((t) => t.abort())
    this.backgroundTasks.clear()
  }

  private buildSnapshot(currentAction?: LessonAction): SchedulerSnapshot {
    const activeBeatIndex = findBeatIndex(this.beats, this.sceneIndex, this.actionIndex)
    const act = currentAction ?? this.course.scenes[this.sceneIndex]?.actions[this.actionIndex]
    return {
      status: this.status,
      sceneIndex: this.sceneIndex,
      actionIndex: this.actionIndex,
      activeBeatIndex,
      subtitle: act?.type === 'speak' ? act.text : undefined,
      playbackRate: this.playbackRate,
    }
  }

  private emitState(currentAction?: LessonAction): void {
    this.onStateChange(this.buildSnapshot(currentAction))
  }

  public destroy(): void {
    this.status = 'idle'
    this.runToken++
    this.releaseResumeWaiters()
    this.activeSceneSfx?.stop()
    this.activeSceneSfx = null
    stopAllSfx()
    this.activeBlockingTask?.abort()
    this.activeBlockingTask = null
    this.abortBackgroundTasks()
  }
}
