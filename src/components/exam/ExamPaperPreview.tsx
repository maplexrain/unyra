/**
 * Read-only exam paper preview.
 *
 * A paper tab shows the questions exactly as they will be presented, but never exposes answer
 * inputs or the reference answers (the paper itself is the source of truth for the exam window).
 * The sticky top bar carries the only action in tab mode: "开考", which opens the standalone exam
 * window. In embedded mode (delivery bubble preview) the top bar is omitted because the bubble
 * already has its own header.
 */
import { useMemo, useState } from 'react'
import { Clock, FileQuestion, Play } from 'lucide-react'
import type { Exam, ExamQuestion } from '../../learn/exam'
import { EXAM_KIND_LABEL, EXAM_LEVEL_LABEL, QUESTION_TYPE_LABEL, examTotalPoints, optionLetterOf } from '../../learn/exam'
import { renderInline } from '../../lib/markdown'
import { t, useLocale } from '../../i18n'

const TYPE_THEMES: Record<string, string> = {
  single: 'text-ink-soft',
  multiple: 'text-ink-soft',
  truefalse: 'text-ink-soft',
  fill: 'text-ink-soft',
  short: 'text-ink-soft',
}

function ExamQuestionPreview({
  index,
  question,
  openBook = false,
}: {
  index: number
  question: ExamQuestion
  openBook?: boolean
}) {
  const stemHtml = useMemo(() => renderInline(question.stem), [question.stem])
  const isJudgement = question.type === 'truefalse'
  const options = isJudgement
    ? [
        { id: 'true', text: t('True') },
        { id: 'false', text: t('False') },
      ]
    : (question.options ?? [])
  const theme = TYPE_THEMES[question.type] ?? 'text-ink-soft'

  return (
    <section
      data-exam-preview-question={question.id}
      className="p-4"
    >
      <div className="flex items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-bold tabular-nums text-ink-faint">
            {index}
          </span>
          <span className={'px-1.5 py-px text-[10.5px] font-medium ' + theme}>
            {t(QUESTION_TYPE_LABEL[question.type])}
          </span>
          <span className="text-[10.5px] tabular-nums text-ink-faint">{t('({0} points)', question.points)}</span>
        </div>
      </div>

      <div
        className="mt-2.5 text-[13px] leading-[1.75] text-ink-strong"
        dangerouslySetInnerHTML={{ __html: stemHtml }}
      />
      {question.tags?.length ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1" data-question-tags>
          {question.tags.map((tag) => (
            <span key={tag} className="rounded bg-line/40 px-1.5 py-0.5 text-[10px] text-ink-soft">
              #{tag}
            </span>
          ))}
        </div>
      ) : null}

      {question.image && (
        <div
          className="moji-exam-figure my-2.5 flex justify-center py-2"
          dangerouslySetInnerHTML={{ __html: question.image }}
        />
      )}

      {openBook && question.type === 'fill' ? (
        <div className="mt-3 flex items-center gap-2 text-[12px] text-ink-soft">
          <span className="inline-flex min-w-[96px] items-center justify-center border-0 border-b border-ink-faint/60 px-1 py-1 text-[11.5px] text-ink-faint">
            {t('Click here to choose this blank')}
          </span>
          <span className="text-[11px] text-ink-faint">{t('After starting, click the highlighted text in the material')}</span>
        </div>
      ) : question.type === 'fill' || question.type === 'short' ? (
        <div className="mt-3 text-[12px] text-ink-faint">
          {t('Answer in the exam window after starting')}
        </div>
      ) : isJudgement ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {options.map((o) => (
            <div
              key={o.id}
              className="flex select-none items-center justify-center gap-2 px-3 py-1.5 text-[13px] text-ink"
            >
              <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-line-strong/70 bg-card" aria-hidden="true" />
              <span>{o.text}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-1.5">
          {options.map((o, idx) => (
            <div key={idx} className="flex select-none items-start gap-2.5 px-1 py-1.5 text-[13px] text-ink">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[11px] font-bold text-ink-faint">
                {optionLetterOf(idx)}
              </span>
              <div
                className="min-w-0 flex-1 leading-snug"
                dangerouslySetInnerHTML={{ __html: renderInline(o.text) }}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export interface ExamPaperPreviewProps {
  exam: Exam | null
  /** Opens the standalone exam window (tab mode). Also switches the top bar's "开考" action on. */
  onStart?: () => void | Promise<void>
  /** Tab mode draws the sticky top bar with the "开考" button; embedded mode reuses the host's header. */
  showStart?: boolean
  /** Open-book paper: show the pick-a-blank affordance and the material-highlight explanation. */
  openBook?: boolean
}

export function ExamPaperPreview({ exam, onStart, showStart = true, openBook = false }: ExamPaperPreviewProps) {
  useLocale()
  const [starting, setStarting] = useState(false)

  if (!exam) {
    return (
      <div
        data-exam-preview="1"
        className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-[12.5px] text-ink-faint"
      >
        {t('This exam no longer exists')}
      </div>
    )
  }

  const total = examTotalPoints(exam)
  const empty = exam.questions.length === 0
  const limit = exam.minutes > 0 ? t('{0} min', exam.minutes) : t('No time limit')
  const canStart = !!onStart && !empty && !starting
  const triggerStart = () => {
    if (!onStart || starting) return
    setStarting(true)
    try {
      Promise.resolve(onStart()).finally(() => setStarting(false))
    } catch {
      setStarting(false)
    }
  }

  const paper = (
    <div className="mx-auto w-full max-w-[820px] px-5 py-6 sm:px-8">
      <div className="px-5 py-5 sm:px-6">
        <div className="border-b border-line/60 pb-3">
          <h1 className="text-center text-[17px] font-bold leading-snug text-ink-strong">{exam.title}</h1>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11.5px] text-ink-soft">
            <span>{t(EXAM_KIND_LABEL[exam.kind])}</span>
            <span>{t(EXAM_LEVEL_LABEL[exam.level])}</span>
            <span>{t('{0} questions in total', exam.questions.length)}</span>
            <span>{t('Full score')} {total} {t('pts')}</span>
            <span className="inline-flex items-center gap-1">
              <Clock size={12} aria-hidden="true" />
              {limit}
            </span>
          </div>
          {showStart && (
            <p className="mt-2 text-center text-[11px] text-ink-faint">
              {openBook
                ? t('Open-book exam: after starting, matching text in the main window breathes with a highlight; click a blank first, then click the highlighted text.')
                : t('Read-only preview. Click "Start" at the top right to answer in the exam window.')}
            </p>
          )}
        </div>

        {empty ? (
          <div className="flex min-h-[220px] items-center justify-center text-[12.5px] text-ink-faint">
            {t('This exam has no questions yet')}
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-3">
            {exam.questions.map((q, i) => (
              <ExamQuestionPreview key={q.id} index={i + 1} question={q} openBook={openBook} />
            ))}
          </div>
        )}
      </div>
    </div>
  )

  if (!showStart) {
    return (
      <div data-exam-preview="1" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-paper/40">
        {paper}
      </div>
    )
  }

  return (
    <div data-exam-preview="1" className="flex min-h-0 min-w-0 flex-1 flex-col bg-paper/40">
      <div
        data-exam-preview-bar="1"
        className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line/70 bg-card/95 px-4 py-2.5 backdrop-blur sm:px-5"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-seal/10 text-seal">
            <FileQuestion size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13.5px] font-semibold leading-tight text-ink-strong" title={exam.title}>
              {exam.title}
            </div>
            <div className="mt-0.5 truncate text-[10.5px] text-ink-faint">
              {t(EXAM_KIND_LABEL[exam.kind])} · {t(EXAM_LEVEL_LABEL[exam.level])} · {t('{0} questions in total', exam.questions.length)} ·{' '}
              {t('Full score')} {total} {t('pts')} · {limit}
            </div>
          </div>
        </div>
        <button
          type="button"
          data-exam-start="1"
          disabled={!canStart}
          onClick={triggerStart}
          title={empty ? t('This exam has no questions yet') : t('Start exam')}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-seal px-4 py-1.5 text-[12px] font-semibold text-paper shadow-2xs transition hover:bg-seal-deep active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Play size={12} fill="currentColor" aria-hidden="true" />
          <span>{t('Start exam')}</span>
        </button>
      </div>

      <div data-exam-preview-scroll="1" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {paper}
      </div>
    </div>
  )
}