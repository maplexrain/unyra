/*
 * This file owns the exam window's **answer-session state** — bridge to the main window
 * (receive state / send answer events / ready retry / confirm close), answer draft, handwritten
 * sheet photos, screen-switch guard mount, per-second timing and deadline check (including
 * auto submit at deadline), submit and give-up, confirmation-dialog state, and derived values
 * used for rendering (phase / startedAt / deadline / remaining overtime, etc.).
 *
 * Moved over unchanged from the state, communication and callback blocks in the ExamWindow.tsx
 * main component (comments came with it), reduced to an XxxDeps single-object logic hook per
 * this repo's convention. Question scrolling (gotoQuestion) is declared by the host and passed
 * in; the hook does not care how scrolling is implemented (only the question stream scrolls;
 * see the top of ExamWindow.tsx and ./scroll).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { native } from '../../lib/native'
import type { ExamMatchError, ExamQuestion } from '../../learn/exam'
import type { ExamWindowState } from '../../learn/useExamBridge'
import { t } from '../../i18n'
import { isBlank } from './examDraft'
import type { Draft } from './examDraft'

const EMPTY_QUESTIONS: ExamQuestion[] = []

/** Minimal input the session needs from the host (all declared by the host first; no late binding) */
export interface ExamSessionDeps {
  /** The 'force submit at deadline' toggle chosen before the exam: start sends it to the main window, and auto submit at deadline reads it too */
  forceSubmit: boolean
  /** Question-jump action used after an answer settles to jump to the next question (host's scrollToQuestion, stable identity) */
  gotoQuestion: (questionId: string) => void
}

/**
 * Exam session. Returns the bridge (guest), session state, all session actions and derived
 * values for rendering; communication with the main window, timing, screen-switch guard and
 * auto submit are all sealed inside this hook.
 */
export function useExamSession({ forceSubmit, gotoQuestion }: ExamSessionDeps) {
  const guest = useMemo(() => {
    try {
      return native().examGuest
    } catch {
      return null
    }
  }, [])

  const [state, setState] = useState<ExamWindowState | null>(null)
  const [answers, setAnswers] = useState<Record<string, Draft>>({})
  const [matchErrors, setMatchErrors] = useState<ExamMatchError[]>([])
  const [now, setNow] = useState(() => Date.now())
  const [confirm, setConfirm] = useState<null | 'submit' | 'abandon'>(null)
  const [localStart, setLocalStart] = useState<number | null>(null)
  const [handwrittenImages, setHandwrittenImages] = useState<string[]>([])
  const submittedRef = useRef(false)

  const phase = state?.phase ?? 'intro'
  const running = phase === 'running'
  const questions = useMemo(() => state?.questions ?? EMPTY_QUESTIONS, [state])
  const during = state?.attempt
  const startedAt = during?.startedAt ?? localStart
  const deadline = state && startedAt && state.minutes > 0 ? startedAt + state.minutes * 60_000 : null
  const overtimeMs = deadline ? Math.max(0, now - deadline) : 0
  const remainingMs = deadline ? deadline - now : 0
  const past = !!deadline && remainingMs <= 0

  /* ---------- Communication with the main window ---------- */

  useEffect(() => {
    if (!guest) return
    if (guest.getInitialState) {
      guest.getInitialState().then((init) => {
        const next = init as ExamWindowState
        if (next && typeof next === 'object' && next.phase && Array.isArray(next.questions)) {
          setState((prev) => prev ?? next)
          if (next.phase === 'running' && next.attempt) {
            if (Array.isArray(next.attempt.handwrittenImages)) {
              setHandwrittenImages(next.attempt.handwrittenImages)
            }
            setMatchErrors(Array.isArray(next.attempt.matchErrors) ? next.attempt.matchErrors : [])
            setAnswers((prev) => {
              if (Object.keys(prev).length) return prev
              const out: Record<string, Draft> = {}
              for (const a of next.attempt!.answers) {
                out[a.questionId] = { value: a.value ?? [], text: a.text ?? '', image: a.image, rawImage: a.rawImage }
              }
              return out
            })
          }
        }
      }).catch(() => {})
    }

    const off = guest.onState((raw) => {
      const next = raw as ExamWindowState
      if (!next || typeof next !== 'object' || !next.phase || !Array.isArray(next.questions)) return
      setState(next)
      if (next.phase === 'running' && next.attempt) {
        if (Array.isArray(next.attempt.handwrittenImages)) {
          setHandwrittenImages(next.attempt.handwrittenImages)
        }
        setMatchErrors(Array.isArray(next.attempt.matchErrors) ? next.attempt.matchErrors : [])
        setAnswers((prev) => {
          if (Object.keys(prev).length) return prev
          const out: Record<string, Draft> = {}
          for (const a of next.attempt!.answers) out[a.questionId] = { value: a.value ?? [], text: a.text ?? '', image: a.image, rawImage: a.rawImage }
          return out
        })
      }
    })
    guest.emit({ type: 'ready' })
    return off
  }, [guest])

  useEffect(() => {
    if (!guest) return
    return guest.onConfirmClose(() => {
      if (running) {
        setConfirm('abandon')
        return
      }
      guest.allowClose()
      window.close()
    })
  }, [guest, running])

  // If the exam state has not been fetched after the window mounted, periodically re-emit the ready signal, ruling out a single dropped IPC packet causing a hang
  useEffect(() => {
    if (state || !guest) return
    const timer = setInterval(() => {
      guest.emit({ type: 'ready' })
    }, 1000)
    return () => clearInterval(timer)
  }, [state, guest])

  /* ---------- Timing and deadline check ---------- */

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])

  useEffect(() => {
    if (!running || !past || !forceSubmit || submittedRef.current) return
    submittedRef.current = true
    guest?.emit({ type: 'submit', at: Date.now() })
  }, [running, past, forceSubmit, guest])

  /* ---------- Answer and question jump ---------- */

  const setAnswer = useCallback(
    (q: ExamQuestion, next: Draft, advance = false) => {
      setAnswers((prev) => ({ ...prev, [q.id]: next }))
      guest?.emit({
        type: 'input',
        questionId: q.id,
        value: next.value,
        ...(next.text ? { text: next.text } : {}),
        ...(next.image ? { image: next.image } : {}),
        ...(next.rawImage ? { rawImage: next.rawImage } : {}),
        at: Date.now(),
      })
      if (!advance) return
      const idx = questions.findIndex((x) => x.id === q.id)
      const rest = questions.slice(idx + 1).concat(questions.slice(0, idx))
      const target = rest.find((x) => isBlank(x, answers[x.id])) ?? rest[0]
      if (target) window.setTimeout(() => gotoQuestion(target.id), 260)
    },
    [answers, guest, questions, gotoQuestion],
  )

  const recordMatchError = useCallback(
    (questionId: string, value: string) => {
      const at = Date.now()
      const entry = { questionId, value, at }
      setMatchErrors((prev) => [...prev, entry].slice(-200))
      guest?.emit({ type: 'matchError', questionId, value, at })
    },
    [guest],
  )

  const addHandwrittenImage = useCallback((img: string) => {
    setHandwrittenImages((prev) => {
      if (prev.includes(img)) return prev
      const next = [...prev, img]
      guest?.emit({ type: 'setHandwritten', images: next })
      return next
    })
  }, [guest])

  const removeHandwrittenImage = useCallback((indexToRemove: number) => {
    setHandwrittenImages((prev) => {
      const next = prev.filter((_, i) => i !== indexToRemove)
      guest?.emit({ type: 'setHandwritten', images: next })
      return next
    })
  }, [guest])

  const updateHandwrittenImage = useCallback((indexToUpdate: number, newImg: string) => {
    setHandwrittenImages((prev) => {
      const next = prev.map((img, i) => (i === indexToUpdate ? newImg : img))
      guest?.emit({ type: 'setHandwritten', images: next })
      return next
    })
  }, [guest])

  const handleRequestSubmit = useCallback(() => {
    if (submittedRef.current) return
    setConfirm('submit')
  }, [])

  const submit = useCallback(
    (kind: 'submit' | 'abandon') => {
      if (submittedRef.current) return
      submittedRef.current = true
      guest?.emit(kind === 'submit' ? { type: 'submit', at: Date.now() } : { type: 'abandon', at: Date.now() })
      setConfirm(null)
      setState((s) =>
        s ? { ...s, phase: 'settled', notice: kind === 'submit' ? t('Submitted; the tutor is grading and writing explanations...') : t('This exam was abandoned (scored 0).') } : s,
      )
    },
    [guest],
  )

  const start = (): void => {
    const at = Date.now()
    setLocalStart(at)
    guest?.emit({ type: 'start', at, forceSubmit })
    guest?.setFullscreen(state?.kind !== 'openbook')
    setState((s) => (s ? { ...s, phase: 'running' } : s))
  }

  const quitWithoutStart = (): void => {
    guest?.allowClose()
    window.close()
  }

  return {
    /** The bridge on the exam-window side (load-failure retry also sends ready) */
    guest,
    /** The full exam state pushed by the main window (null = not fetched yet) */
    state,
    phase,
    running,
    questions,
    startedAt,
    deadline,
    overtimeMs,
    remainingMs,
    past,
    now,
    answers,
    matchErrors,
    handwrittenImages,
    /** Submit / give-up confirmation-dialog state; both the header's 'give up exam' and the dialog itself read and write it */
    confirm,
    setConfirm,
    setAnswer,
    recordMatchError,
    addHandwrittenImage,
    removeHandwrittenImage,
    updateHandwrittenImage,
    handleRequestSubmit,
    submit,
    start,
    quitWithoutStart,
  }
}
