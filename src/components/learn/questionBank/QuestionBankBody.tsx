/**
 * Shared question presentation used by both the bank card and the whiteboard's pinned
 * question panel: verdict icon, responsive single-choice options, choice answer highlights
 * (background only, no boxes), and fill / short reference answers.
 */
import { useEffect, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import type { QuestionBankItem } from '../../../learn/types/questionBank'
import { optionLetterOf } from '../../../learn/exam'
import { renderNote } from '../../../lib/markdown'
import MarkdownView from '../../MarkdownView'
import { t } from '../../../i18n'
import {
  chooseSingleChoiceLayout,
  correctOptionIndexes,
  singleChoiceGridColumns,
  trueFalseVerdict,
  type SingleChoiceLayout,
} from './questionBankLayout'

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const next = Math.round(el.getBoundingClientRect().width || el.clientWidth || 0)
      setWidth((prev) => (prev === next ? prev : next))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

function ChoiceOption({
  index,
  option,
  correct,
}: {
  index: number
  option: string
  correct: boolean
}) {
  return (
    <li
      data-question-bank-option={index}
      data-question-bank-option-correct={correct ? 'true' : undefined}
      className={
        'flex items-baseline gap-1.5 px-2 py-1.5 text-[12px] transition-colors ' +
        (correct ? 'bg-seal/15 font-medium text-seal-deep' : 'text-ink-soft')
      }
    >
      <span
        className={
          'shrink-0 text-[11px] font-semibold ' +
          (correct ? 'text-seal-deep' : 'text-ink-faint')
        }
      >
        {optionLetterOf(index)}
      </span>
      <MarkdownView
        html={renderNote(option)}
        className={
          'moji-agent-md min-w-0 flex-1 text-[12px] leading-snug ' +
          (correct ? 'text-seal-deep' : 'text-ink-soft')
        }
      />
    </li>
  )
}

function SingleChoiceOptions({
  item,
  correct,
}: {
  item: QuestionBankItem
  correct: Set<number>
}) {
  const [ref, width] = useElementWidth<HTMLUListElement>()
  const layout: SingleChoiceLayout = chooseSingleChoiceLayout(item.options, width)
  return (
    <ul
      ref={ref}
      data-question-bank-options
      data-bank-layout={layout}
      style={{ gridTemplateColumns: singleChoiceGridColumns(layout, item.options.length) }}
      className="mt-2.5 grid gap-1.5"
    >
      {item.options.map((option, index) => (
        <ChoiceOption
          key={index}
          index={index}
          option={option}
          correct={correct.has(index)}
        />
      ))}
    </ul>
  )
}

export interface QuestionBankBodyProps {
  item: QuestionBankItem
}

export default function QuestionBankBody({ item }: QuestionBankBodyProps) {
  const choiceType = item.type === 'single' || item.type === 'multiple'
  const hasOptions = choiceType && item.options.length > 0
  const isJudgement = item.type === 'truefalse'
  const verdict = isJudgement ? trueFalseVerdict(item.answer) : null
  const correct = hasOptions ? correctOptionIndexes(item) : new Set<number>()
  const showReference =
    (!choiceType && !isJudgement) || (choiceType && !hasOptions) || (isJudgement && verdict === null)

  return (
    <>
      <div className="mt-2.5 flex items-start gap-2">
        <MarkdownView
          html={renderNote(item.title)}
          className="moji-agent-md min-w-0 flex-1 text-[13px] leading-relaxed text-ink-strong"
        />
        {isJudgement && verdict ? (
          <span
            data-question-bank-verdict={verdict}
            aria-label={verdict === 'true' ? t('True') : t('False')}
            className={
              'mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ' +
              (verdict === 'true'
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-rose-500/15 text-rose-500')
            }
          >
            {verdict === 'true' ? (
              <Check size={13} strokeWidth={2.6} />
            ) : (
              <X size={13} strokeWidth={2.6} />
            )}
          </span>
        ) : null}
      </div>
      {hasOptions && item.type === 'single' && <SingleChoiceOptions item={item} correct={correct} />}
      {hasOptions && item.type === 'multiple' && (
        <ul
          className="mt-2.5 flex flex-col gap-1.5"
          data-question-bank-options
          data-bank-layout="stack"
        >
          {item.options.map((option, index) => (
            <ChoiceOption key={index} index={index} option={option} correct={correct.has(index)} />
          ))}
        </ul>
      )}
      {showReference && (
        <div data-question-bank-reference className="mt-3 border-t border-line/55 pt-2.5">
          <div className="text-[9.5px] font-medium uppercase tracking-wide text-ink-faint">
            {t('Reference answer')}
          </div>
          {item.answer ? (
            <MarkdownView
              html={renderNote(item.answer)}
              className="moji-agent-md mt-1 text-[12px] leading-relaxed text-ink-soft"
            />
          ) : (
            <p className="mt-1 text-[11.5px] text-ink-faint">{t('No reference answer')}</p>
          )}
        </div>
      )}
    </>
  )
}
