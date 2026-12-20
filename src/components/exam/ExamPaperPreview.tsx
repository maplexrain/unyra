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
import { EXAM_KIND_LABEL, EXAM_LEVEL_LABEL, QUESTION_TYPE_LABEL, examTotalPoints } from '../../learn/exam'
import { renderInline } from '../../lib/markdown'
import { t, useLocale } from '../../i18n'

const TYPE_THEMES: Record<string, string> = {
  single: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  multiple: 'border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300',
  truefalse: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  fill: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  short: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
}

function ExamQuestionPreview({ index, question }: { index: number; question: ExamQuestion }) {
  const stemHtml = useMemo(() => renderInline(question.stem), [question.stem])
  const isJudgement = question.type === 'truefalse'
  const options = isJudgement
    ? [
        { id: 'true', text: t('对') },
        { id: 'false', text: t('错') },
      ]
    : (question.options ?? [])
  const theme = TYPE_THEMES[question.type] ?? 'border-line bg-line/50 text-ink-soft'

  return (
    <section
      data-exam-preview-question={question.id}
      className="rounded-lg border border-line/70 bg-card p-4 transition-colors duration-150 hover:border-line-strong"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line/40 pb-2">
        <div className="flex items-center gap-1.5">
          <span className="flex h-5 w-5 items-center justify-center rounded bg-line/60 text-[11px] font-bold tabular-nums text-ink-soft">
            {index}
          </span>
          <span className={'rounded border px-1.5 py-px text-[10.5px] font-medium ' + theme}>
            {t(QUESTION_TYPE_LABEL[question.type])}
          </span>
          <span className="text-[10.5px] tabular-nums text-ink-faint">{t('（{0} 分）', question.points)}</span>
        </div>
      </div>

      <div
        className="mt-2.5 text-[13px] leading-[1.75] text-ink-strong"
        dangerouslySetInnerHTML={{ __html: stemHtml }}
      />

      {question.image && (
        <div
          className="moji-exam-figure my-2.5 flex justify-center rounded border border-line/60 bg-paper/30 p-2.5"
          dangerouslySetInnerHTML={{ __html: question.image }}
        />
      )}

      {question.type === 'fill' || question.type === 'short' ? (
        <div className="mt-3 rounded border border-dashed border-line bg-paper/30 px-3 py-2 text-[12px] text-ink-faint">
          {t('开考后在考试窗口中作答')}
        </div>
      ) : isJudgement ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {options.map((o) => (
            <div
              key={o.id}
              className="flex select-none items-center justify-center gap-2 rounded border border-line/70 bg-paper/30 px-3 py-1.5 text-[13px] text-ink"
            >
              <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-line-strong/70 bg-card" aria-hidden="true" />
              <span>{o.text}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-1.5">
          {options.map((o) => (
            <div key={o.id} className="flex select-none items-start gap-2.5 rounded px-2.5 py-1.5 text-[13px] text-ink">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-line/60 text-[11px] font-bold text-ink-soft">
                {o.id}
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
}

export function ExamPaperPreview({ exam, onStart, showStart = true }: ExamPaperPreviewProps) {
  useLocale()
  const [starting, setStarting] = useState(false)

  if (!exam) {
    return (
      <div
        data-exam-preview="1"
        className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-[12.5px] text-ink-faint"
      >
        {t('这场试卷已经不在了')}
      </div>
    )
  }

  const total = examTotalPoints(exam)
  const empty = exam.questions.length === 0
  const limit = exam.minutes > 0 ? t('{0} 分钟', exam.minutes) : t('不限时')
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
      <div className="rounded-xl border border-line/70 bg-card px-5 py-5 shadow-2xs sm:px-6">
        <div className="border-b border-line/60 pb-3">
          <h1 className="text-center text-[17px] font-bold leading-snug text-ink-strong">{exam.title}</h1>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11.5px] text-ink-soft">
            <span>{t(EXAM_KIND_LABEL[exam.kind])}</span>
            <span>{t(EXAM_LEVEL_LABEL[exam.level])}</span>
            <span>{t('共 {0} 题', exam.questions.length)}</span>
            <span>{t('满分')} {total} {t('分')}</span>
            <span className="inline-flex items-center gap-1">
              <Clock size={12} aria-hidden="true" />
              {limit}
            </span>
          </div>
          {showStart && (
            <p className="mt-2 text-center text-[11px] text-ink-faint">
              {t('本页为只读预览，点击右上角「开考」进入考试窗口作答')}
            </p>
          )}
        </div>

        {empty ? (
          <div className="flex min-h-[220px] items-center justify-center text-[12.5px] text-ink-faint">
            {t('这份试卷还没有题目')}
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-3">
            {exam.questions.map((q, i) => (
              <ExamQuestionPreview key={q.id} index={i + 1} question={q} />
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
              {t(EXAM_KIND_LABEL[exam.kind])} · {t(EXAM_LEVEL_LABEL[exam.level])} · {t('共 {0} 题', exam.questions.length)} ·{' '}
              {t('满分')} {total} {t('分')} · {limit}
            </div>
          </div>
        </div>
        <button
          type="button"
          data-exam-start="1"
          disabled={!canStart}
          onClick={triggerStart}
          title={empty ? t('这份试卷还没有题目') : t('开考')}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-seal px-4 py-1.5 text-[12px] font-semibold text-paper shadow-2xs transition hover:bg-seal-deep active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Play size={12} fill="currentColor" aria-hidden="true" />
          <span>{t('开考')}</span>
        </button>
      </div>

      <div data-exam-preview-scroll="1" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {paper}
      </div>
    </div>
  )
}