/*
 * This file owns the exam window's question cards (QuestionBlock): layout and answer
 * controls for a single question (fill-in / short answer / true-false / single choice /
 * multiple choice). Pure presentational component: props per item + inline callbacks, holds
 * no answer state itself; answer changes are thrown up to the host through onChange
 * (ExamWindow.tsx facade).
 *
 * Moved verbatim from ExamWindow.tsx (comments carried along). Note: option rendering shares
 * the same implementation as AskFormCard in the agent panel (see its comment there).
 */
import { useMemo } from 'react'
import { Check, X } from 'lucide-react'
import type { ExamOption, ExamQuestion } from '../../learn/exam'
import {
  QUESTION_TYPE_LABEL,
  normalizeContentText,
  optionLetterOf,
  optionStoredValue,
  optionTokenToContent,
} from '../../learn/exam'
import { renderInline } from '../../lib/markdown'
import { t } from '../../i18n'
import { isBlank } from './examDraft'
import type { Draft } from './examDraft'

const TYPE_THEMES: Record<string, { cls: string }> = {
  single: { cls: 'text-ink-soft' },
  multiple: { cls: 'text-ink-soft' },
  truefalse: { cls: 'text-ink-soft' },
  fill: { cls: 'text-ink-soft' },
  short: { cls: 'text-ink-soft' },
}

/** Compact question card: comfortable layout, no bloated card */
export function QuestionBlock({
  index,
  question,
  draft,
  current,
  onChange,
  register,
}: {
  index: number
  question: ExamQuestion
  draft: Draft
  current: boolean
  onChange: (next: Draft, advance?: boolean) => void
  register: (el: HTMLDivElement | null) => void
}) {
  const stemHtml = useMemo(() => renderInline(question.stem), [question.stem])
  const isJudgement = question.type === 'truefalse'
  const options = isJudgement
    ? [
        { id: 'true', text: t('True') },
        { id: 'false', text: t('False') },
      ]
    : (question.options ?? [])

  const toggle = (option: ExamOption): void => {
    const value = optionStoredValue(question.type, option)
    if (question.type === 'single' || question.type === 'truefalse') {
      onChange({ ...draft, value: [value], text: '' }, true)
      return
    }
    const current = draft.value.map((v) => optionTokenToContent(v, question))
    const has = current.some((v) => normalizeContentText(v) === normalizeContentText(value))
    const next = has
      ? current.filter((v) => normalizeContentText(v) !== normalizeContentText(value))
      : [...current, value].filter((v, i, list) => list.findIndex((x) => normalizeContentText(x) === normalizeContentText(v)) === i)
    onChange({ ...draft, value: next, text: '' }, false)
  }
  const isSelected = (option: ExamOption): boolean => {
    const value = normalizeContentText(optionStoredValue(question.type, option))
    return draft.value.some((v) => normalizeContentText(optionTokenToContent(v, question)) === value)
  }

  const isDone = !isBlank(question, draft)
  const typeTheme = TYPE_THEMES[question.type] ?? { cls: 'text-ink-soft' }

  return (
    <div
      ref={register}
      aria-current={current ? 'true' : undefined}
      className="relative p-4"
    >
      {/* Header bar: question number, type, score, answer status */}
      <div className="flex items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-bold tabular-nums text-ink-faint">
            {index}
          </span>
          <span className={'px-1.5 py-px text-[10.5px] font-medium ' + typeTheme.cls}>
            {t(QUESTION_TYPE_LABEL[question.type])}
          </span>
          <span className="text-[10.5px] tabular-nums text-ink-faint">
            {t('({0} points)', question.points)}
          </span>
        </div>
        <div>
          {isDone ? (
            <span className="flex items-center gap-1 text-[10.5px] font-medium text-ink-soft">
              <Check size={10} strokeWidth={2.5} />
              {t('Answered')}
            </span>
          ) : (
            <span className="text-[10.5px] text-ink-faint">
              {t('Unanswered')}
            </span>
          )}
        </div>
      </div>

      {/* Stem */}
      {question.tags?.length ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1" data-question-tags>
          {question.tags.map((tag) => (
            <span key={tag} className="rounded bg-line/40 px-1.5 py-0.5 text-[10px] text-ink-soft">
              #{tag}
            </span>
          ))}
        </div>
      ) : null}
      <div className="mt-2.5 text-[13px] leading-[1.75] text-ink-strong" dangerouslySetInnerHTML={{ __html: stemHtml }} />

      {question.image && (
        <div className="my-2.5 flex justify-center py-2 moji-exam-figure" dangerouslySetInnerHTML={{ __html: question.image }} />
      )}

      {/* Answer area */}
      {question.type === 'fill' ? (
        <div className="mt-3">
          <input
            value={draft.text}
            onChange={(e) => onChange({ ...draft, value: [], text: e.target.value })}
            placeholder={t('Enter your answer here (handwritten answers can be photographed at the top)')}
            spellCheck={false}
            className="w-full border-0 border-b border-line bg-transparent px-0 py-1.5 text-[13px] text-ink outline-none transition placeholder:text-ink-faint focus:border-seal"
          />
        </div>
      ) : question.type === 'short' ? (
        <div className="mt-3">
          <textarea
            value={draft.text}
            onChange={(e) => onChange({ ...draft, value: [], text: e.target.value })}
            rows={3}
            placeholder={t('Answer here (handwritten answers can be photographed at the top)')}
            spellCheck={false}
            className="w-full resize-y border-0 border-b border-line bg-transparent px-0 py-1.5 text-[13px] leading-relaxed text-ink outline-none transition placeholder:text-ink-faint focus:border-seal"
          />
        </div>
      ) : isJudgement ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {options.map((o) => {
            const on = isSelected(o)
            const isTrue = o.id === 'true'
            return (
              <label
                key={o.id}
                className={
                  'flex cursor-pointer items-center justify-center gap-2 py-1.5 px-3 transition-colors select-none text-[13px] ' +
                  (on ? 'font-semibold text-seal' : 'text-ink hover:text-ink-strong')
                }
              >
                <input
                  type="radio"
                  name={'exam-q-' + question.id}
                  checked={on}
                  onChange={() => toggle(o)}
                  className="sr-only"
                />
                {isTrue ? <Check size={14} strokeWidth={2.5} /> : <X size={14} strokeWidth={2.5} />}
                <span>{o.text}</span>
              </label>
            )
          })}
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-1.5">
          {options.map((o, idx) => {
            const on = isSelected(o)
            return (
              <label
                key={idx}
                className={
                  'group flex items-start gap-2.5 px-1 py-1.5 cursor-pointer transition-colors select-none text-[13px] ' +
                  (on
                    ? 'text-seal font-medium'
                    : 'text-ink hover:text-ink-strong')
                }
              >
                <span
                  className={
                    'flex h-5 w-5 shrink-0 items-center justify-center text-[11px] font-bold transition-colors ' +
                    (on ? 'text-seal' : 'text-ink-faint group-hover:text-ink-soft')
                  }
                >
                  {optionLetterOf(idx)}
                </span>
                <div
                  className="min-w-0 flex-1 leading-snug"
                  dangerouslySetInnerHTML={{ __html: renderInline(o.text) }}
                />
                <input
                  type={question.type === 'multiple' ? 'checkbox' : 'radio'}
                  name={'exam-q-' + question.id}
                  checked={on}
                  onChange={() => toggle(o)}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-seal"
                />
              </label>
            )
          })}
        </div>
      )}
    </div>
  )
}
