/**
 * Action task wrapper and WAAPI action compiler (ActionCompiler)
 * Compiles declarative VisualVerb / Speak / Wait / Checkpoint into a RunningTask with a
 * controllable handle, and coordinates with the WebAudio sound engine (sfxEngine) for
 * deterministic audio-visual sync (muted on fast-forward).
 */
import type { StageViewport } from './StageViewport'
import { runAnimeAnimation } from './animations'
import { startSfx, type SfxHandle } from './sfx/sfxEngine'
import { ANIME_ACTION_VERBS, WAKING_VERBS } from './verbs'
import { getPluginClassroomAction } from './pluginRegistry'
import type {
  ITTSAdapter,
  LessonAction,
  RunningTask,
  SpeakAction,
  VisualAction,
  WaitAction,
} from './types'

const INTRINSIC_VERB_SFX: Record<string, string> = {
  countUp: 'count',
  typewriter: 'typing',
  stamp: 'stamp',
  tada: 'success',
}

export interface CompileOptions {
  /** Muted compilation (for seekTo fast-forward replay; never emits a sound) */
  silent?: boolean
}

export class ActionCompiler {
  private stage: StageViewport
  private tts: ITTSAdapter

  constructor(stage: StageViewport, tts: ITTSAdapter) {
    this.stage = stage
    this.tts = tts
  }

  public compile(
    action: LessonAction,
    playbackRate: number = 1.0,
    onVoiceReady?: () => void,
    opts?: CompileOptions,
  ): RunningTask {
    if (action.type === 'speak') {
      return this.compileSpeak(action, playbackRate, onVoiceReady)
    }
    if (action.type === 'wait') {
      return this.compileWait(action, playbackRate)
    }
    if (action.type === 'checkpoint') {
      // Legacy courseware compatibility: checkpoints are treated as ignored placeholders, returning a finished task and never waiting for a click
      return {
        pause: () => {},
        resume: () => {},
        abort: () => {},
        instantFinish: () => {},
        finished: Promise.resolve(),
      }
    }
    return this.compileVisual(action, playbackRate, opts)
  }

  /** Preload narration audio in the background */
  public preloadSpeak(text: string, rate: number = 1.0): void {
    if (this.tts.preload) {
      void this.tts.preload(text, rate)
    }
  }

  /** Compile a narration action */
  private compileSpeak(
    action: SpeakAction,
    rate: number,
    onVoiceReady?: () => void,
  ): RunningTask {
    const handle = this.tts.speak(action.text, rate)
    if (onVoiceReady) {
      if (handle.ready) {
        handle.ready.then(onVoiceReady).catch(onVoiceReady)
      } else {
        onVoiceReady()
      }
    }
    const fallbackMs = Math.max(1200, (action.text.length * 200) / rate)
    const safeFinished = handle.finished.catch(() => {
      return new Promise<void>((resolve) => {
        setTimeout(resolve, fallbackMs)
      })
    })

    return {
      pause: () => handle.pause(),
      resume: () => handle.resume(),
      abort: () => handle.stop(),
      instantFinish: () => handle.stop(),
      finished: safeFinished,
    }
  }

  /** Compile a breath-pause action */
  private compileWait(action: WaitAction, rate: number): RunningTask {
    let timerId: number | null = null
    let remaining = Math.max(0, action.duration / rate)
    let startTime = Date.now()
    let settled = false
    let resolveFn!: () => void

    const finished = new Promise<void>((resolve) => {
      resolveFn = resolve
    })
    const clearTimer = () => {
      if (timerId !== null) {
        clearTimeout(timerId)
        timerId = null
      }
    }
    const finish = () => {
      if (settled) return
      settled = true
      clearTimer()
      resolveFn()
    }
    timerId = window.setTimeout(finish, remaining)

    return {
      pause: () => {
        if (timerId !== null) {
          clearTimer()
          remaining -= Date.now() - startTime
        }
      },
      resume: () => {
        if (!settled && timerId === null && remaining > 0) {
          startTime = Date.now()
          timerId = window.setTimeout(finish, remaining)
        }
      },
      abort: finish,
      instantFinish: finish,
      finished,
    }
  }

  /** Compile a semantic visual verb */
  private compileVisual(action: VisualAction, rate: number, opts?: CompileOptions): RunningTask {
    const el = this.stage.getElement(action.target)
    const noop: RunningTask = {
      pause: () => {},
      resume: () => {},
      abort: () => {},
      instantFinish: () => {},
      finished: Promise.resolve(),
    }
    if (!el) return noop

    // Plugin custom action: handed straight to the plugin run(target, params); duration only controls timeline progress;
    // no pause/resume provided (if the plugin needs it, handle it itself via params), so it never enters the core animation channel.
    const pluginAction = getPluginClassroomAction(action.verb)
    if (pluginAction) {
      const ms = Math.max(50, (action.params?.duration ?? pluginAction.duration ?? 300) / rate)
      let timer: number | null = null
      let finish!: () => void
      const finished = new Promise<void>((resolve) => {
        finish = resolve
        timer = window.setTimeout(resolve, ms)
      })
      void Promise.resolve()
        .then(() => pluginAction.run(el, action.params as Record<string, unknown> | undefined))
        .catch((err) => console.warn('[classroom] Plugin action failed:', err))
      return {
        pause: () => {},
        resume: () => {},
        abort: () => {
          if (timer !== null) window.clearTimeout(timer)
          timer = null
          finish()
        },
        instantFinish: () => {
          if (timer !== null) window.clearTimeout(timer)
          timer = null
          finish()
        },
        finished,
      }
    }

    const resolvedAnim = action.verb === 'animate' ? action.params?.animation || 'popIn' : action.verb
    const defaultMs =
      resolvedAnim === 'typewriter' ? 1200 : resolvedAnim === 'countUp' ? 1100 : ANIME_ACTION_VERBS.has(action.verb) ? 620 : 480
    const duration = Math.max(50, (action.params?.duration ?? defaultMs) / rate)

    // Determine whether this action carries a sound effect (strictly muted in fast-forward mode, silent=true)
    let sfxHandle: SfxHandle | null = null
    if (!opts?.silent) {
      const explicitSfx = action.params?.sfx
      const attrSfx = WAKING_VERBS.has(action.verb) ? el.getAttribute('data-sfx') : null
      const sfxName = explicitSfx !== undefined ? explicitSfx : (attrSfx ?? INTRINSIC_VERB_SFX[resolvedAnim])
      if (sfxName && sfxName !== 'none') {
        const sfxDuration =
          resolvedAnim === 'typewriter'
            ? Math.max(duration, ((action.params?.text || el.dataset.fullText || el.textContent || '').length * 42) / rate)
            : duration
        sfxHandle = startSfx(sfxName, { duration: sfxDuration })
      }
    }

    // Animation verbs go through runAnimeAnimation
    if (ANIME_ACTION_VERBS.has(action.verb)) {
      const task = runAnimeAnimation(el, resolvedAnim, duration, action.params as Record<string, unknown> | undefined)
      return {
        pause: task.pause,
        resume: task.resume,
        abort: () => {
          sfxHandle?.stop()
          task.abort()
        },
        instantFinish: () => {
          sfxHandle?.stop()
          task.instantFinish()
        },
        finished: task.finished,
      }
    }

    let anim: Animation | null = null
    let fallbackTimer: number | null = null
    let settleTransition: (() => void) | null = null
    const settleFallback = () => {
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer)
        fallbackTimer = null
      }
      const settle = settleTransition
      settleTransition = null
      settle?.()
    }

    // 0ms final-state application (for instantFinish and after animation completes)
    const applyFinalState = () => {
      switch (action.verb) {
        case 'appear':
          el.removeAttribute('data-hidden')
          el.style.opacity = '1'
          el.style.transform = el.dataset.baseTransform || ''
          break
        case 'disappear':
          el.setAttribute('data-hidden', 'true')
          el.style.opacity = '0'
          break
        case 'highlight':
          el.classList.add('fx-highlight')
          if (action.params?.color) {
            el.style.setProperty('--fx-color', action.params.color)
          }
          break
        case 'unhighlight':
          el.classList.remove('fx-highlight')
          break
        case 'dimOthers':
          if (el.parentElement) {
            Array.from(el.parentElement.children).forEach((child) => {
              const sib = child as HTMLElement
              if (sib.id) {
                if (sib === el) {
                  sib.style.opacity = '1'
                  sib.style.filter = 'none'
                  sib.style.transform = sib.dataset.baseTransform || ''
                } else {
                  sib.style.opacity = '0.26'
                  sib.style.filter = 'blur(0.8px) saturate(0.75)'
                  sib.style.transform = `${sib.dataset.baseTransform || ''} scale(0.985)`.trim()
                }
              }
            })
          }
          break
        case 'resetFocus':
          if (el.parentElement) {
            Array.from(el.parentElement.children).forEach((child) => {
              const sib = child as HTMLElement
              if (sib.id) {
                sib.style.opacity = '1'
                sib.style.filter = 'none'
                sib.style.transform = sib.dataset.baseTransform || ''
              }
            })
          }
          break
        case 'move': {
          const prevX = Number(el.dataset.tx || 0)
          const prevY = Number(el.dataset.ty || 0)
          const nextX = prevX + (action.params?.x ?? 0)
          const nextY = prevY + (action.params?.y ?? 0)
          el.dataset.tx = String(nextX)
          el.dataset.ty = String(nextY)
          const t = `translate(${nextX}px, ${nextY}px)`
          el.dataset.baseTransform = t
          el.style.transform = t
          break
        }
        case 'scale': {
          const s = action.params?.scale ?? 1.12
          const tx = Number(el.dataset.tx || 0)
          const ty = Number(el.dataset.ty || 0)
          const t = `translate(${tx}px, ${ty}px) scale(${s})`
          el.dataset.baseTransform = t
          el.style.transform = t
          break
        }
        case 'drawSvg':
          el.removeAttribute('data-hidden')
          el.style.opacity = '1'
          ;(el as unknown as SVGGeometryElement).style.strokeDashoffset = '0'
          break
        case 'updateText':
          if (action.params?.text !== undefined) {
            el.textContent = action.params.text
          }
          break
        case 'pulse':
          break
      }
    }

    const runAnimation = (): Promise<void> => {
      if (typeof el.animate === 'function') {
        switch (action.verb) {
          case 'appear': {
            el.removeAttribute('data-hidden')
            const base = el.dataset.baseTransform || ''
            anim = el.animate(
              [
                { opacity: 0, transform: `${base} translateY(22px) scale(0.975)`.trim() },
                { opacity: 1, transform: base || 'translateY(0) scale(1)' },
              ],
              { duration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' },
            )
            break
          }
          case 'disappear': {
            anim = el.animate(
              [
                { opacity: 1, transform: el.dataset.baseTransform || 'scale(1)' },
                { opacity: 0, transform: `${el.dataset.baseTransform || ''} scale(0.97)`.trim() },
              ],
              { duration, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
            )
            break
          }
          case 'pulse': {
            const base = el.dataset.baseTransform || ''
            anim = el.animate(
              [
                { transform: `${base} scale(1)` },
                { transform: `${base} scale(1.06)` },
                { transform: `${base} scale(1)` },
              ],
              { duration: Math.max(duration, 420), easing: 'ease-in-out' },
            )
            break
          }
          case 'drawSvg': {
            el.removeAttribute('data-hidden')
            el.style.opacity = '1'
            const svgEl = el as unknown as SVGGeometryElement
            const len = typeof svgEl.getTotalLength === 'function' ? svgEl.getTotalLength() : 600
            svgEl.style.strokeDasharray = String(len)
            anim = el.animate(
              [{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
              { duration: Math.max(duration, 650), easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
            )
            break
          }
          case 'move': {
            const prevX = Number(el.dataset.tx || 0)
            const prevY = Number(el.dataset.ty || 0)
            const nextX = prevX + (action.params?.x ?? 0)
            const nextY = prevY + (action.params?.y ?? 0)
            anim = el.animate(
              [
                { transform: `translate(${prevX}px, ${prevY}px)` },
                { transform: `translate(${nextX}px, ${nextY}px)` },
              ],
              { duration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' },
            )
            break
          }
          default: {
            // highlight / unhighlight / dimOthers / resetFocus / scale / updateText
            const targets: HTMLElement[] =
              (action.verb === 'dimOthers' || action.verb === 'resetFocus') && el.parentElement
                ? Array.from(el.parentElement.children).filter((c): c is HTMLElement => !!(c as HTMLElement).id)
                : [el]
            targets.forEach((t) => {
              t.style.transition = `all ${duration}ms cubic-bezier(0.16, 1, 0.3, 1)`
            })
            applyFinalState()
            return new Promise<void>((res) => {
              settleTransition = res
              fallbackTimer = window.setTimeout(() => {
                targets.forEach((t) => {
                  t.style.transition = ''
                })
                settleFallback()
              }, duration)
            })
          }
        }

        if (anim) {
          return anim.finished
            .then(() => {
              applyFinalState()
              anim?.cancel()
            })
            .catch(() => {})
        }
      }

      applyFinalState()
      return Promise.resolve()
    }

    const finished = runAnimation()

    return {
      pause: () => anim?.pause(),
      resume: () => anim?.play(),
      abort: () => {
        sfxHandle?.stop()
        settleFallback()
        anim?.cancel()
      },
      instantFinish: () => {
        sfxHandle?.stop()
        settleFallback()
        anim?.cancel()
        applyFinalState()
      },
      finished,
    }
  }
}
