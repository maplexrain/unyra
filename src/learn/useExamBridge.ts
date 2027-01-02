/**
 * Bridge between the exam window and the main window (**main-window side**).
 *
 * Division is written up front because it is the only architecture decision in this
 * block:
 * - **The main window owns the data**: opening the exam, answering, per-question
 *   time, screen switches, submitting, giving up all persist back here (it holds the
 *   store; persistence is its job);
 * - **The exam window only sends events and receives state**: it cannot even read the
 *   store; fullscreen, countdown, and timing area are all on its own side, but it
 *   writes no data.
 *
 * Two consequences are worth noting:
 * 1. If the exam window crashes / is killed hard, the main window still holds one
 *    ongoing exam — so there is an onClosed fallback and startup cleanup (see
 *    reapStale); otherwise the main window stays stuck behind a black mask. (Per
 *    -question time is also computed here: the exam window only reports "what landed
 *    on which question"; time is derived by learn/examRecords from the timestamps of
 *    two adjacent landings — so the UI side needs no timing cooperation.)
 * 2. After submission, the "scoring + explanation" workflow is triggered **here**:
 *    scoring must read the just-submitted paper, and only here knows "when the
 *    submission counts".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { native } from '../lib/native'
import type { Exam, ExamAnswer, ExamAttempt, ExamKind, ExamLevel, ExamMatchError, ExamQuestion } from './exam'
import { examTotalPoints } from './exam'
import { normalizeExamAnswer, normalizeExamQuestions } from './exam/optionContent'
import { newAttempt, recordBlurEnd, recordBlurStart, recordInput } from './examRecords'
import {
  abandonExamAttemptInStore,
  findExamAttemptInStore,
  ongoingAttemptInStore,
  submitExamAttemptInStore,
  upsertExamAttemptInStore,
} from './v4/storeOps'
import { examByIdInStore } from './v4/examOps'
import type { LearnStore } from './types'
import { registerExamStarter } from '../lib/examStart'
import { t } from '../i18n'

/** State pushed to the exam window. The main process only forwards; the shape is agreed by both sides */
export interface ExamWindowState {
  /** intro: exam not started (start / exit); running: in progress; settled: wrapped up (submitted or given up) */
  phase: 'intro' | 'running' | 'settled'
  examId: string
  nodeId: string
  title: string
  kind: ExamKind
  level: ExamLevel
  /** 0 = untimed */
  minutes: number
  totalPoints: number
  questions: ExamQuestion[]
  /** Present when running; the exam window restores answering from it (kept even if the window reopens) */
  attempt?: {
    id: string
    startedAt: number
    forceSubmit: boolean
    answers: ExamAnswer[]
    handwrittenImages?: string[]
    matchErrors?: ExamMatchError[]
  }
  /** The message shown when settled */
  notice?: string
}

/** Event sent from the exam window */
export type ExamWindowEvent =
  /** UI mounted: please push the current state over (the open payload is not guaranteed to arrive, see the note in lib/native) */
  | { type: 'ready' }
  | { type: 'start'; at: number; forceSubmit: boolean }
  | { type: 'input'; questionId: string; value: string[]; text?: string; image?: string; rawImage?: string; at: number }
  /** Open-book only: a material pick or manual entry did not match the active blank */
  | { type: 'matchError'; questionId: string; value: string; at: number }
  | { type: 'blurStart'; at: number }
  | { type: 'blurEnd'; at: number }
  | { type: 'setHandwritten'; images: string[] }
  /** Submit (including the forced submit at the deadline) */
  | { type: 'submit'; at: number }
  /** Give up: score 0, no scoring, no explanation */
  | { type: 'abandon'; at: number }

export interface ExamLive {
  examId: string
  attemptId: string
  nodeId: string
  /** Paper type; the main window skips the black shield for openbook */
  kind: ExamKind
}

/** The in-progress attempt (it shows the black mask when present); the list disables the "exam" button from it */
export interface ExamBridgeApi {
  /** Open the exam window (the not-started copy gets intro); when live is non-empty, focus the existing window instead */
  openExam: (examId: string) => void
  /** Bring the exam window back to the front (the button on the black mask) */
  reveal: () => void
  /** The in-progress attempt; null = not taking an exam */
  live: ExamLive | null
}

/** Clean up the last leftover "in progress" at startup — it is dirty data when the app was killed hard */
let reaped = false

function shapeState(exam: Exam, attempt: ExamAttempt | undefined, notice?: string): ExamWindowState {
  const fallbackTags = exam.title.trim() ? [exam.title.trim()] : []
  const questions = normalizeExamQuestions(exam.questions, { fallbackTags })
  const answers = attempt
    ? attempt.answers.map((answer) => {
        const q = questions.find((x) => x.id === answer.questionId)
        return q ? normalizeExamAnswer(q, answer) : answer
      })
    : []
  return {
    phase: attempt ? 'running' : notice ? 'settled' : 'intro',
    examId: exam.id,
    nodeId: exam.nodeId,
    title: exam.title,
    kind: exam.kind,
    level: exam.level,
    minutes: exam.minutes,
    totalPoints: examTotalPoints(exam),
    questions,
    ...(attempt
      ? {
          attempt: {
            id: attempt.id,
            startedAt: attempt.startedAt,
            forceSubmit: attempt.forceSubmit,
            answers,
            ...(attempt.handwrittenImages ? { handwrittenImages: attempt.handwrittenImages } : {}),
            ...(attempt.matchErrors?.length ? { matchErrors: attempt.matchErrors } : {}),
          },
        }
      : {}),
    ...(notice ? { notice } : {}),
  }
}

export function useExamBridge(opts: {
  getLatest: () => LearnStore
  set: (next: LearnStore) => void
  /** Run the "scoring + explanation" workflow after submission */
  onSubmitted: (examId: string, attemptId: string) => void
  /** Open-book only: bring the paper's source material forward when the exam starts */
  onOpenMaterial?: (examId: string) => void
}): ExamBridgeApi {
  const [live, setLive] = useState<ExamLive | null>(null)
  /**
   * Mirror of live: the IPC event callback is **registered once** and cannot read the
   * latest state, so a ref copy follows along each time. Synced with an effect rather
   * than assigned during render — changing ref during render is a React taboo (the
   * compiler skips the component's whole optimization), and by the time the callback
   * actually fires it is already synced.
   */
  const liveRef = useRef<ExamLive | null>(null)
  useEffect(() => {
    liveRef.current = live
  })
  /** The copy just opened, whose ready has not arrived yet; used to decide what state to push when ready arrives */
  const pendingRef = useRef<string | null>(null)
  const optsRef = useRef(opts)
  useEffect(() => {
    optsRef.current = opts
  })

  const push = useCallback((state: ExamWindowState) => {
    try {
      native().examHost.push(state)
    } catch {
      // No exam-window bridge (running tests in browser): skip silently; this channel is "best effort" by nature
    }
  }, [])

  /* Clear the ongoing left over from last time at startup: app killed hard, or exam window exited without finishing the flow */
  useEffect(() => {
    if (reaped) return
    reaped = true
    const s = optsRef.current.getLatest()
    const orphan = ongoingAttemptInStore(s)
    if (!orphan) return
    optsRef.current.set(abandonExamAttemptInStore(s, orphan.exam.id, orphan.attempt.id, Date.now()))
  }, [])

  useEffect(() => {
    const host = (() => {
      try {
        return native().examHost
      } catch {
        return null
      }
    })()
    if (!host) return

    const handle = (raw: unknown): void => {
      const ev = raw as ExamWindowEvent
      const { getLatest, set, onSubmitted, onOpenMaterial } = optsRef.current
      const examId = liveRef.current?.examId ?? pendingRef.current
      if (!ev || !examId) return
      const store = getLatest()
      const exam = examByIdInStore(store, examId)
      if (!exam) return

      switch (ev.type) {
        case 'ready': {
          const running = exam.attempts.find((a) => a.status === 'ongoing')
          if (running) {
            const next = { examId, attemptId: running.id, nodeId: exam.nodeId, kind: exam.kind }
            liveRef.current = next
            setLive(next)
            push(shapeState(exam, running))
            if (exam.kind === 'openbook') onOpenMaterial?.(examId)
            return
          }
          push(shapeState(exam, undefined))
          return
        }

        case 'start': {
          if (exam.attempts.some((a) => a.status === 'ongoing')) return
          const attemptId = crypto.randomUUID()
          const attempt = newAttempt(attemptId, ev.at, ev.forceSubmit)
          set(upsertExamAttemptInStore(store, examId, attempt))
          const next = { examId, attemptId, nodeId: exam.nodeId, kind: exam.kind }
          liveRef.current = next
          setLive(next)
          push(shapeState(exam, attempt))
          if (exam.kind === 'openbook') onOpenMaterial?.(examId)
          return
        }

        case 'input': {
          const attemptId = liveRef.current?.attemptId
          if (!attemptId) return
          const attempt = findExamAttemptInStore(store, examId, attemptId)
          if (!attempt || attempt.status !== 'ongoing') return
          set(
            upsertExamAttemptInStore(
              store,
              examId,
              recordInput(attempt, exam, {
                questionId: ev.questionId,
                value: ev.value,
                text: ev.text,
                image: ev.image,
                rawImage: ev.rawImage,
                at: ev.at,
              }),
            ),
          )
          return
        }

        case 'matchError': {
          const attemptId = liveRef.current?.attemptId
          if (!attemptId) return
          const attempt = findExamAttemptInStore(store, examId, attemptId)
          if (!attempt || attempt.status !== 'ongoing') return
          const matchErrors = [
            ...(attempt.matchErrors ?? []),
            { questionId: ev.questionId, value: ev.value, at: ev.at },
          ].slice(-200)
          set(upsertExamAttemptInStore(store, examId, { ...attempt, matchErrors }))
          return
        }

        case 'blurStart':
        case 'blurEnd': {
          const attemptId = liveRef.current?.attemptId
          if (!attemptId) return
          const attempt = findExamAttemptInStore(store, examId, attemptId)
          if (!attempt || attempt.status !== 'ongoing') return
          const next =
            ev.type === 'blurStart' ? recordBlurStart(attempt, ev.at) : recordBlurEnd(attempt, ev.at)
          set(upsertExamAttemptInStore(store, examId, next))
          return
        }

        case 'setHandwritten': {
          const attemptId = liveRef.current?.attemptId
          if (!attemptId) return
          const attempt = findExamAttemptInStore(store, examId, attemptId)
          if (!attempt || attempt.status !== 'ongoing') return
          set(upsertExamAttemptInStore(store, examId, { ...attempt, handwrittenImages: ev.images }))
          return
        }

        case 'submit': {
          const attemptId = liveRef.current?.attemptId
          if (!attemptId) return
          set(submitExamAttemptInStore(store, examId, attemptId, ev.at))
          liveRef.current = null
          setLive(null)
          push({ ...shapeState(exam, undefined), phase: 'settled', notice: t('Submitted; the tutor is grading and writing explanations...') })
          // Let the UI show that message first, then close the window
          window.setTimeout(() => host.close(), 900)
          onSubmitted(examId, attemptId)
          return
        }

        case 'abandon': {
          const attemptId = liveRef.current?.attemptId
          if (!attemptId) return
          set(abandonExamAttemptInStore(store, examId, attemptId, ev.at))
          liveRef.current = null
          setLive(null)
          push({ ...shapeState(exam, undefined), phase: 'settled', notice: t('This exam was abandoned (scored 0).') })
          window.setTimeout(() => host.close(), 900)
          return
        }
      }
    }

    const offEvent = host.onEvent(handle)
    const offClosed = host.onClosed(() => {
      // Fallback: window closed but this session still hangs (killed hard, crash, main process collected the window)
      const current = liveRef.current
      liveRef.current = null
      setLive(null)
      if (!current) return
      const { getLatest, set } = optsRef.current
      const store = getLatest()
      const attempt = findExamAttemptInStore(store, current.examId, current.attemptId)
      if (attempt && attempt.status === 'ongoing') {
        set(abandonExamAttemptInStore(store, current.examId, current.attemptId, Date.now()))
      }
    })
    return () => {
      offEvent()
      offClosed()
    }
  }, [push])

  const openExam = useCallback(
    (examId: string) => {
      const store = optsRef.current.getLatest()
      const running = ongoingAttemptInStore(store)
      // A session is already in progress: only bring the window forward, do not open a second time (single-instance window)
      if (running) {
        pendingRef.current = running.exam.id
        liveRef.current = { examId: running.exam.id, attemptId: running.attempt.id, nodeId: running.exam.nodeId, kind: running.exam.kind }
        setLive(liveRef.current)
        try {
          void native().examHost.open(shapeState(running.exam, running.attempt))
        } catch {
          // No bridge, then skip: in this case there is no real in-progress session either
        }
        return
      }
      const exam = examByIdInStore(store, examId)
      if (!exam) return
      pendingRef.current = examId
      try {
        void native().examHost.open(shapeState(exam, undefined))
      } catch {
        return
      }
    },
    [],
  )

  const reveal = useCallback(() => {
    const current = liveRef.current
    try {
      if (!current) return
      const store = optsRef.current.getLatest()
      const exam = examByIdInStore(store, current.examId)
      const running = exam?.attempts.find((a) => a.id === current.attemptId)
      const state = exam ? shapeState(exam, running) : { examId: current.examId, nodeId: current.nodeId }
      native().examHost.open(state)
    } catch {
      // Same as above: nothing to do without a bridge
    }
  }, [])

  /*
   * Publish "start an exam" for surfaces that cannot reach this bridge by props (an exam paper preview
   * inside a chat bubble, see lib/examStart). The rule lives here so every entry keeps it: one attempt
   * at a time — clicking the paper of the exam already running just brings the window forward, clicking
   * another paper is refused instead of silently hijacking the attempt.
   */
  useEffect(() => {
    registerExamStarter((examId: string) => {
      const store = optsRef.current.getLatest()
      const running = ongoingAttemptInStore(store)
      if (running) {
        if (running.exam.id !== examId) return 'busy'
        pendingRef.current = examId
        reveal()
        return 'started'
      }
      if (!examByIdInStore(store, examId)) return 'unavailable'
      openExam(examId)
      return 'started'
    })
    return () => registerExamStarter(null)
  }, [openExam, reveal])

  return useMemo(() => ({ openExam, reveal, live }), [openExam, reveal, live])
}
