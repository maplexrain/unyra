import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Timer,
} from 'lucide-react'
import LanButton from '../lan/LanButton'
import LanConnectDialog from '../lan/LanConnectDialog'
import { subscribeLanQrModal, openLanQrModal } from '../../lib/lanSync'
import ImageLightboxModal from './ImageLightboxModal'
import UnifiedHandwrittenSheetsCard from './UnifiedHandwrittenSheetsCard'
import { isElectron, isMac } from '../../lib/native'
import {
  EXAM_KIND_LABEL,
  EXAM_LEVEL_LABEL,
  QUESTION_TYPE_LABEL,
  formatDuration,
} from '../../learn/exam'
import { t } from '../../i18n'
import { nearestScrollTop } from './scroll'
import { emptyDraft, isBlank } from './examDraft'
import { IntroScreen } from './ExamIntroScreen'
import { QuestionBlock } from './ExamQuestionCard'
import { OpenBookQuestionCard } from './OpenBookQuestionCard'
import { useOpenBookMatch } from './useOpenBookMatch'
import { useExamSession } from './useExamSession'
import { useExamGuard } from './examGuard'
import { spawnInkRipple } from '../../lib/motion'

/**
 * Exam window: a standalone Electron window. This file is the facade — layout rendering and
 * question-flip scrolling stay here; the rest split by responsibility in this directory:
 * answer session state and the main-window bridge in ./useExamSession, focus guard in
 * ./examGuard, answer draft (Draft / isBlank) in ./examDraft, intro guide in
 * ./ExamIntroScreen, question cards in ./ExamQuestionCard.
 *
 * Design rules:
 * 1. Data is managed entirely by the main window: answers, focus switches, submission
 *    all emit back to the main window for persistence.
 * 2. High-density paper layout: no overuse of large rounded cards; space use first, several
 *    questions readable per screen.
 * 3. Per-question elapsed time is inferred automatically from the order of settled
 *    answers, no UI timing support needed.
 */

const PAD_X = 20
const PAD_TOP = 16
const PAD_BOTTOM = 24
const PAPER_MAX_W = 768
/** Leave a little breathing room above and below when scrolling to a question (aligned with the card border radius, not flush) */
const QUESTION_SCROLL_GAP = 12

export default function ExamWindow() {
  const [forceSubmit, setForceSubmit] = useState(true)
  const [stripOpen, setStripOpen] = useState(false)
  const [lanOpen, setLanOpen] = useState(false)
  const [previewImage, setPreviewImage] = useState<string | null>(null)
  const sheetsRef = useRef<HTMLDivElement | null>(null)

  // Watch the LAN sharing dialog (auto-popup on API intent or top-bar button)
  useEffect(() => {
    return subscribeLanQrModal((open) => {
      setLanOpen(open)
    })
  }, [])

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef(new Map<string, HTMLDivElement>())

  /* ---------- Answering and flipping questions ---------- */

  const scrollToQuestion = useCallback(
    (questionId: string, smooth = true) => {
      const el = itemRefs.current.get(questionId)
      const box = scrollRef.current
      if (!el || !box) return
      /* Scroll the question stream itself only, not el.scrollIntoView: that would scroll html/body along, and near the last questions the whole page gets pushed up leaving a blank below (see the note at the top of this file and ./scroll). Convert to the scroll-content coordinate system first, then let a pure function compute the target position. */
      const boxRect = box.getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      const top = nearestScrollTop(
        { scrollTop: box.scrollTop, clientHeight: box.clientHeight, scrollHeight: box.scrollHeight },
        { contentTop: rect.top - boxRect.top + box.scrollTop, height: rect.height },
        QUESTION_SCROLL_GAP,
      )
      if (top === box.scrollTop) return
      box.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' })
    },
    [],
  )

  const gotoQuestion = useCallback(
    (questionId: string) => {
      scrollToQuestion(questionId)
    },
    [scrollToQuestion],
  )

  /* ---------- Answer session (state and bridge both in ./useExamSession) ---------- */

  const session = useExamSession({ forceSubmit, gotoQuestion })
  const {
    guest,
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
  } = session

  const openBook = state?.kind === 'openbook'
  // Closed-book only: while an open-book paper is running the learner must be able to use the
  // main window's material previews, so neither the focus guard nor the black shield applies.
  useExamGuard({ guest, running: running && !openBook })

  const match = useOpenBookMatch({
    enabled: openBook && running,
    guest,
    questions,
    answers,
    matchErrors,
    setAnswer,
    recordMatchError,
  })

  /* ---------- Answer progress (rendered derived values) ---------- */

  const answeredCount = questions.filter((q) => !isBlank(q, answers[q.id])).length
  const totalCount = questions.length || 1
  const answeredPercent = Math.round((answeredCount / totalCount) * 100)

  const lastAnswered = (() => {
    for (let i = questions.length - 1; i >= 0; i--) if (!isBlank(questions[i], answers[questions[i].id])) return questions[i].id
    return ''
  })()

  const currentIdx = questions.findIndex((q) => q.id === lastAnswered)
  const activeIdx = currentIdx >= 0 ? currentIdx : 0

  const gotoPrev = () => {
    if (activeIdx > 0) {
      const target = questions[activeIdx - 1]
      if (target) gotoQuestion(target.id)
    }
  }

  const gotoNext = () => {
    if (activeIdx < questions.length - 1) {
      const target = questions[activeIdx + 1]
      if (target) gotoQuestion(target.id)
    }
  }

  /* ---------- Render ---------- */

  if (!state) {
    return (
      <div className="flex h-screen items-center justify-center bg-paper text-[13px] text-ink-faint">
        <div className="flex flex-col items-center gap-3">
          <div className="flex items-center gap-2">
          <Clock size={15} className="animate-spin text-seal" />
          <span>{t('Opening the exam...')}</span>
          </div>
          <button
            onClick={() => guest?.emit({ type: 'ready' })}
            className="rounded border border-line bg-card px-2.5 py-1 text-[11px] text-ink-soft hover:bg-paper hover:text-ink transition-colors cursor-pointer"
          >
            {t('If not loading, click to retry')}
          </button>
        </div>
      </div>
    )
  }

  return (
    /*
      The whole page is fixed to the window height and overflow is clipped: the exam window is
      standalone, so the page itself must never scroll.
      This used to be `h-full min-h-screen`: once anything stretched the root scroll element (e.g.
      scrollIntoView scrolled the html along), the whole page got pushed up with a blank block below.
      See the note in ./scroll.
    */
    <div className="flex h-screen flex-col overflow-hidden bg-paper text-ink select-none">
      {/* Compact top-bar HUD */}
      <header
        className={
          'app-drag relative flex shrink-0 items-center justify-between border-b border-line bg-card/90 px-4 h-12 ' +
          (isElectron() && isMac() ? 'pl-[76px]' : '')
        }
      >
        {/* Left: title and paper attributes */}
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-seal/10 text-seal">
            <Timer size={13} />
          </div>
          <span className="truncate text-[13px] font-semibold text-ink-strong max-w-[220px] sm:max-w-[320px]" title={state.title}>
            {state.title}
          </span>
          <div className="hidden sm:flex items-center gap-1 text-[10.5px]">
            <span className="rounded bg-line/60 px-1.5 py-px text-ink-soft">{t(EXAM_KIND_LABEL[state.kind])}</span>
            <span className="rounded bg-line/60 px-1.5 py-px text-ink-soft">{t(EXAM_LEVEL_LABEL[state.level])}</span>
            <span className="text-ink-faint tabular-nums ml-0.5">
              {t('{0} questions · {1} points total', questions.length, state.totalPoints)}
            </span>
          </div>
        </div>

        {/* Center: compact timer */}
        {running && (
          <div className="flex shrink-0 items-center justify-center">
            {deadline ? (
              past ? (
                <div
                  className="flex items-center gap-1.5 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-red-600 dark:text-red-400 animate-pulse"
                  title={t('Whether to force-submit at the deadline was your choice before starting')}
                >
                  <Clock size={12} />
                  <span>{t('Overtime {0}', formatDuration(overtimeMs))}</span>
                </div>
              ) : remainingMs < 300_000 ? (
                <div
                  className="flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-amber-700 dark:text-amber-400"
                  title={t('Whether to force-submit at the deadline was your choice before starting')}
                >
                  <Clock size={12} />
                  <span>{t('{0} left', formatDuration(remainingMs))}</span>
                </div>
              ) : (
                <div
                  className="flex items-center gap-1.5 rounded-md border border-line bg-paper/70 px-2.5 py-0.5 text-[11.5px] font-medium tabular-nums text-ink-strong"
                  title={t('Whether to force-submit at the deadline was your choice before starting')}
                >
                  <Clock size={12} className="text-seal" />
                  <span>{t('{0} left', formatDuration(remainingMs))}</span>
                </div>
              )
            ) : (
              <div
                className="flex items-center gap-1.5 rounded-md border border-line bg-paper/70 px-2.5 py-0.5 text-[11.5px] font-medium tabular-nums text-ink-strong"
                title={t('This exam has no time limit')}
              >
                <Clock size={12} className="text-seal" />
                <span>{t('Elapsed {0}', formatDuration(now - (startedAt ?? now)))}</span>
              </div>
            )}
          </div>
        )}

        {/* Right: answer progress and submit action */}
        <div className="flex shrink-0 items-center gap-1.5">
          {running && (
            <>
              {!openBook && (
                <>
                  <button
                    type="button"
                    onClick={() => sheetsRef.current?.scrollIntoView({ behavior: 'smooth' })}
                    className={
                      'flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] transition cursor-pointer ' +
                      (handwrittenImages.length > 0
                        ? 'border-seal/40 bg-seal/10 text-seal-deep font-semibold'
                        : 'border-dashed border-line text-ink-soft hover:border-line-strong hover:text-ink')
                    }
                    title={t('Upload handwritten answer photos')}
                  >
                    <Camera size={12} className={handwrittenImages.length > 0 ? 'text-seal' : ''} />
                    <span>{t('Handwritten answers')}</span>
                    {handwrittenImages.length > 0 && (
                      <span className="rounded-full bg-seal px-1.5 py-px text-[10px] text-white font-bold tabular-nums">
                        {handwrittenImages.length}
                      </span>
                    )}
                  </button>
                  <LanButton onOpen={() => openLanQrModal()} />
                </>
              )}
              {openBook && (
                <div
                  className="hidden max-w-[280px] items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10.5px] leading-tight text-amber-800 dark:text-amber-300 sm:flex"
                  title={t('Click a blank first, then click highlighted text in the main window; double-click a blank to type')}
                >
                  <span className="truncate">{match.notice ?? t('Open book: click a blank → click highlighted text')}</span>
                </div>
              )}
              <div className="flex items-center gap-1 rounded border border-line bg-paper/60 px-2 py-0.5 text-[11px] tabular-nums text-ink-soft">
                <span>{t('Answered {0}/{1}', answeredCount, questions.length)}</span>
                <span className="text-[10px] text-ink-faint">({answeredPercent}%)</span>
              </div>
              <button
                type="button"
                onClick={() => setConfirm('abandon')}
                className="rounded px-2 py-1 text-[11px] text-ink-soft transition hover:bg-line/60 hover:text-ink"
              >
                {t('Abandon exam')}
              </button>
              <button
                type="button"
                onClick={(e) => { spawnInkRipple(e); handleRequestSubmit(); }}
                className="flex items-center gap-1 rounded bg-seal px-3 py-1 text-[11.5px] font-semibold text-paper shadow-2xs hover:bg-seal-deep transition moji-press cursor-pointer"
              >
                <Flag size={11} />
                <span>{t('Submit')}</span>
              </button>
            </>
          )}
        </div>

        {/* Top smooth micro progress line */}
        {running && (
          <div className="absolute inset-x-0 bottom-0 h-[1.5px] bg-line/40 overflow-hidden">
            <div
              className="h-full bg-seal transition-all duration-300 ease-out"
              style={{ width: `${answeredPercent}%` }}
            />
          </div>
        )}
      </header>

      {/* Intro screen */}
      {phase === 'intro' && (
        <IntroScreen
          state={state}
          forceSubmit={forceSubmit}
          onForceSubmit={setForceSubmit}
          onStart={start}
          onQuit={quitWithoutStart}
        />
      )}

      {/* Settlement summary page */}
      {phase === 'settled' && (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 p-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-seal/10 text-seal">
            <Check size={22} strokeWidth={2.5} />
          </div>
          <p className="text-[14px] font-semibold text-ink-strong">{state.notice}</p>
          <p className="text-[11.5px] text-ink-faint">{t('This window will close soon; this attempt shows in the exam list.')}</p>
        </div>
      )}

      {/* Single-column question stream and floating answer dock during the exam */}
      {running && (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
            style={{ padding: `${PAD_TOP}px ${PAD_X}px ${PAD_BOTTOM}px` }}
          >
            <div className="mx-auto flex w-full flex-col gap-4" style={{ maxWidth: PAPER_MAX_W }}>
              {!openBook && (
                <UnifiedHandwrittenSheetsCard
                  ref={sheetsRef}
                  images={handwrittenImages}
                  onAddImage={addHandwrittenImage}
                  onUpdateImage={updateHandwrittenImage}
                  onRemoveImage={removeHandwrittenImage}
                  onPreviewImage={setPreviewImage}
                  onOpenLan={() => openLanQrModal()}
                />
              )}
              {questions.map((q, i) =>
                openBook ? (
                  <OpenBookQuestionCard
                    key={q.id}
                    index={i + 1}
                    question={q}
                    draft={answers[q.id] ?? emptyDraft}
                    active={match.activeId === q.id}
                    current={q.id === lastAnswered}
                    error={match.errorFor(q.id)}
                    revealed={match.revealedFor(q.id)}
                    manual={match.manualFor(q.id)}
                    register={(el) => {
                      if (el) itemRefs.current.set(q.id, el)
                      else itemRefs.current.delete(q.id)
                    }}
                    onActivate={() => match.activate(q.id)}
                    onManualMode={() => match.manualMode(q.id)}
                    onManualCommit={(value) => match.commitManual(q.id, value)}
                  />
                ) : (
                  <QuestionBlock
                    key={q.id}
                    index={i + 1}
                    question={q}
                    draft={answers[q.id] ?? emptyDraft}
                    current={q.id === lastAnswered}
                    register={(el) => {
                      if (el) itemRefs.current.set(q.id, el)
                      else itemRefs.current.delete(q.id)
                    }}
                    onChange={(next, advance) => setAnswer(q, next, advance)}
                  />
                ),
              )}
            </div>
          </div>

          {/* Fixed bottom answer dock */}
          <footer className="shrink-0 border-t border-line bg-card/95 backdrop-blur z-20">
            {stripOpen && (
              <div className="border-b border-line/50 p-2.5 max-h-[140px] overflow-y-auto">
                <div className="mx-auto flex max-w-[min(94vw,900px)] flex-wrap items-center justify-center gap-1.5">
                  {questions.map((q, i) => {
                    const done = !isBlank(q, answers[q.id])
                    const current = q.id === lastAnswered
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => gotoQuestion(q.id)}
                        title={
                          t('{0} · {1} points · {2}', t(QUESTION_TYPE_LABEL[q.type]), q.points,
                            (done ? t('Answered') : t('Not answered')) + (current ? ' · ' + t('just answered this one') : ''))
                        }
                        className={
                          'flex h-6 min-w-6 items-center justify-center rounded border px-1 text-[11px] tabular-nums transition cursor-pointer ' +
                          (done
                            ? 'border-seal/50 bg-seal/15 font-semibold text-seal-deep'
                            : 'border-dashed border-line-strong bg-paper/30 text-ink-faint hover:border-line hover:text-ink') +
                          (current ? ' ring-1.5 ring-seal/50 font-bold' : '')
                        }
                      >
                        {i + 1}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
            <div className="mx-auto flex h-11 max-w-[min(96vw,900px)] items-center justify-between px-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={gotoPrev}
                  disabled={activeIdx <= 0}
                  title={t('Previous question')}
                  className="flex items-center gap-1 rounded border border-line bg-paper/60 px-2 py-1 text-[11.5px] font-medium text-ink-soft transition hover:bg-line/50 hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent cursor-pointer"
                >
                  <ChevronLeft size={12} />
                  <span>{t('Previous question')}</span>
                </button>
                <button
                  type="button"
                  onClick={gotoNext}
                  disabled={activeIdx >= questions.length - 1}
                  title={t('Next question')}
                  className="flex items-center gap-1 rounded border border-line bg-paper/60 px-2 py-1 text-[11.5px] font-medium text-ink-soft transition hover:bg-line/50 hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent cursor-pointer"
                >
                  <span>{t('Next question')}</span>
                  <ChevronRight size={12} />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setStripOpen((v) => !v)}
                title={stripOpen ? t('Collapse the question strip') : t('Expand the question strip')}
                className="flex items-center gap-1.5 rounded-full border border-line-strong/80 bg-paper/70 px-3 py-1 text-[11.5px] font-medium text-ink-strong shadow-2xs backdrop-blur transition hover:bg-paper hover:border-line cursor-pointer"
              >
                <span>{t('Answer sheet')}</span>
                <span className="text-[11px] text-ink-faint tabular-nums">({answeredCount}/{questions.length})</span>
                <ChevronDown
                  size={11}
                  className={'transition-transform duration-200 ' + (stripOpen ? 'rotate-180' : '')}
                />
              </button>

              <div className="text-[11px] tabular-nums text-ink-faint">
                <span>{t('{0}% completed', answeredPercent)}</span>
              </div>
            </div>
          </footer>
        </div>
      )}

      {/* Confirm dialog */}

      {/* LAN QR-code direct-connect dialog */}
      {lanOpen && <LanConnectDialog open={lanOpen} onClose={() => setLanOpen(false)} />}

      <ImageLightboxModal
        src={previewImage}
        title={t('Handwritten answer photo preview')}
        onClose={() => setPreviewImage(null)}
      />

      {confirm && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/45 backdrop-blur-[2px]">
          <div className="moji-dialog-in w-[380px] rounded-xl border border-line-strong bg-card p-4 shadow-xl">
            <div className="flex items-center gap-2">
              <div
                className={
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded ' +
                  (confirm === 'submit' ? 'bg-seal/10 text-seal' : 'bg-red-500/10 text-red-600')
                }
              >
                {confirm === 'submit' ? <Flag size={14} /> : <AlertTriangle size={14} />}
              </div>
              <h3 className="text-[14px] font-bold text-ink-strong">
                {confirm === 'submit' ? t('Submit now?') : t('Abandon this exam?')}
              </h3>
            </div>

            <div className="mt-2.5 text-[12px] leading-relaxed text-ink-soft">
              {confirm === 'submit' ? (
                <>
                  <p>{t('After submitting, the tutor grades it and writes explanations for mistakes.')}</p>
                  {handwrittenImages.length > 0 ? (
                    <div className="mt-2 flex items-start gap-1.5 rounded border border-seal/30 bg-seal/10 p-2 text-seal-deep text-[11.5px]">
                      <Camera size={13} className="mt-0.5 shrink-0 text-seal" />
                      <span>
                        {t(
                          'Uploaded {0} handwritten answer photos. The tutor will review, grade, and crop them onto questions; check that your answers are complete.',
                          handwrittenImages.length,
                        )}
                      </span>
                    </div>
                  ) : answeredCount < questions.length ? (
                    <div className="mt-2 flex items-start gap-1.5 rounded border border-amber-500/30 bg-amber-500/10 p-2 text-amber-800 dark:text-amber-300 text-[11.5px]">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                      <span>{t('{0} question(s) are unanswered and will be scored 0.', questions.length - answeredCount)}</span>
                    </div>
                  ) : (
                    <div className="mt-2 flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 p-2 text-emerald-800 dark:text-emerald-300 text-[11.5px]">
                      <Check size={13} className="shrink-0" />
                      <span>{t('All questions have been answered.')}</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded border border-red-500/30 bg-red-500/10 p-2.5 text-red-800 dark:text-red-300 text-[11.5px]">
                  <p>{t('Abandoning records a **straight 0**; the tutor will not grade it or write explanations. You can retake this exam later.')}</p>
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirm(null)}
                className="rounded border border-line bg-paper/60 px-3 py-1.5 text-[11.5px] font-medium text-ink-soft transition hover:bg-line/60 hover:text-ink"
              >
                {t('Keep answering')}
              </button>
              <button
                type="button"
                onClick={(e) => { spawnInkRipple(e); submit(confirm); }}
                className={
                  'rounded px-3.5 py-1.5 text-[11.5px] font-semibold text-paper shadow-2xs transition moji-press ' +
                  (confirm === 'submit' ? 'bg-seal hover:bg-seal-deep' : 'bg-red-600 hover:bg-red-700')
                }
              >
                {confirm === 'submit' ? t('Confirm Submit') : t('Abandon and score 0')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
