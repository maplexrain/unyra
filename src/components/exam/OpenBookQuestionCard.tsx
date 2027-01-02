/**
 * One open-book question card.
 *
 * Closed-book fill questions use a plain text input. Open-book questions are different: the blank
 * lives **inside the stem**, the learner first activates it, then clicks a highlighted snippet in a
 * material preview (or double-clicks the blank to type). This component owns only that surface;
 * matching, counting wrong picks and revealing the answer after the limit live in the exam session.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Check, PenLine } from 'lucide-react'
import type { ExamQuestion } from '../../learn/exam'
import { QUESTION_TYPE_LABEL } from '../../learn/exam'
import { renderInline } from '../../lib/markdown'
import { t } from '../../i18n'
import { isBlank } from './examDraft'
import type { Draft } from './examDraft'

const BLANK_RE = /_{3,}/

export interface OpenBookQuestionCardProps {
  index: number
  question: ExamQuestion
  draft: Draft
  /** The blank currently selected for filling */
  active: boolean
  /** Last answer settled on this question (used for the card outline only) */
  current: boolean
  /** Transient mismatch message, already cleared by the session after a timeout */
  error?: string
  /** The mistake limit was exceeded: show the reference answer */
  revealed: boolean
  /** Manual typing mode for this blank */
  manual: boolean
  register: (el: HTMLDivElement | null) => void
  onActivate: () => void
  onManualMode: () => void
  onManualCommit: (value: string) => void
}

export function OpenBookQuestionCard({
  index,
  question,
  draft,
  active,
  current,
  error,
  revealed,
  manual,
  register,
  onActivate,
  onManualMode,
  onManualCommit,
}: OpenBookQuestionCardProps) {
  const parts = useMemo(() => question.stem.split(BLANK_RE), [question.stem])
  const [typed, setTyped] = useState(draft.text)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const done = !isBlank(question, draft)
  const answers = question.answer ?? []

  useEffect(() => {
    if (manual) setTyped(draft.text)
  }, [manual, draft.text])

  useEffect(() => {
    if (manual) inputRef.current?.focus()
  }, [manual])

  const commit = () => {
    const value = typed.trim()
    if (!value) return
    onManualCommit(value)
  }

  const blank = (
    <button
      type="button"
      data-openbook-blank={question.id}
      onClick={onActivate}
      onDoubleClick={(e) => {
        e.preventDefault()
        onManualMode()
      }}
      title={t('Click to select this blank, then click highlighted text in the material; double-click to type')}
      className={
        'mx-1 inline-flex min-w-[96px] max-w-full items-center justify-center border-0 border-b bg-transparent px-1 py-0 align-baseline text-[12.5px] transition ' +
        (error
          ? 'border-red-500 text-red-600 dark:text-red-400'
          : active
            ? 'border-b-2 border-seal text-ink-faint'
            : done
              ? 'border-seal/70 text-ink'
              : 'border-ink-faint/60 text-ink-faint hover:border-seal/70 hover:text-ink')
      }
    >
      {draft.text.trim() || t('Click to fill')}
    </button>
  )

  return (
    <div
      ref={register}
      data-openbook-question={question.id}
      aria-current={current ? 'true' : undefined}
      className="relative p-4"
    >
      <div className="flex items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-bold tabular-nums text-ink-faint">
            {index}
          </span>
          <span className="px-1.5 py-px text-[10.5px] font-medium text-ink-soft">
            {t(QUESTION_TYPE_LABEL.fill)}
          </span>
          <span className="text-[10.5px] tabular-nums text-ink-faint">{t('({0} points)', question.points)}</span>
        </div>
        {done ? (
          <span className="flex items-center gap-1 text-[10.5px] font-medium text-ink-soft">
            <Check size={10} strokeWidth={2.5} />
            {t('Filled')}
          </span>
        ) : (
          <span className="text-[10.5px] text-ink-faint">{t('Empty')}</span>
        )}
      </div>

      {question.tags?.length ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1" data-question-tags>
          {question.tags.map((tag) => (
            <span key={tag} className="rounded bg-line/40 px-1.5 py-0.5 text-[10px] text-ink-soft">
              #{tag}
            </span>
          ))}
        </div>
      ) : null}

      <div className="mt-2.5 text-[13px] leading-[2] text-ink-strong">
        {parts.map((part, i) => (
          <Fragment key={i}>
            <span dangerouslySetInnerHTML={{ __html: renderInline(part) }} />
            {i < parts.length - 1 ? blank : null}
          </Fragment>
        ))}
      </div>

      {question.image && (
        <div
          className="moji-exam-figure my-2.5 flex justify-center py-2"
          dangerouslySetInnerHTML={{ __html: question.image }}
        />
      )}

      {manual && (
        <div className="mt-2.5 flex items-center gap-1.5">
          <input
            ref={inputRef}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                commit()
              }
            }}
            placeholder={t('Type the exact text from the material, press Enter to check')}
            spellCheck={false}
            className="min-w-0 flex-1 border-0 border-b border-line bg-transparent px-0 py-1 text-[12.5px] text-ink outline-none transition placeholder:text-ink-faint focus:border-seal"
          />
          <button
            type="button"
            onClick={commit}
            className="shrink-0 px-2 py-1 text-[11.5px] font-semibold text-seal underline decoration-seal/40 underline-offset-2 transition hover:text-seal-deep"
          >
            {t('Check')}
          </button>
        </div>
      )}

      {error ? (
        <p className="mt-2 text-[11.5px] leading-relaxed text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}

      {revealed ? (
        <p className="mt-2 text-[11.5px] leading-relaxed text-ink-soft">
          {t('More than 3 misses on this blank; reference answer: ')}
          <strong>{answers.join(' / ')}</strong>
        </p>
      ) : null}

      <p className="mt-2 flex items-center gap-1 text-[10.5px] text-ink-faint">
        <PenLine size={10} aria-hidden="true" />
        {t('Click the blank, then click the highlighted text in the material; double-click the blank to type if you cannot find it.')}
      </p>
    </div>
  )
}