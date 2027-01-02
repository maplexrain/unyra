/**
 * Question bank window body: a flat, loose mosaic of individual questions under one goal.
 * Cards show the bank entry shape: id / tags / title / type / options / answer. Content
 * presentation (options layout, answer highlights, verdicts, references) lives in
 * QuestionBankBody and is shared with the whiteboard detail page.
 */
import { useMemo, useState } from 'react'
import { Database, Search, X } from 'lucide-react'
import type { QuestionBankItem } from '../../../learn/types/questionBank'
import { t } from '../../../i18n'
import QuestionBankBody from './QuestionBankBody'
import { questionTypeLabel } from './questionBankType'

export interface QuestionBankWindowProps {
  questions: readonly QuestionBankItem[]
  onSelectQuestion?: (id: string) => void
}

export default function QuestionBankWindow({ questions, onSelectQuestion }: QuestionBankWindowProps) {
  const [search, setSearch] = useState('')
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return questions
    return questions.filter((item) =>
      [item.id, item.title, item.type, item.answer, ...item.options, ...item.tags].join('\n').toLowerCase().includes(q),
    )
  }, [questions, search])

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-paper/30" data-question-bank-window>
      <header className="flex shrink-0 items-center gap-3 border-b border-line/80 bg-card/55 px-4 py-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-seal/15 bg-seal/10 text-seal-deep">
          <Database size={15} />
        </span>
        <div className="min-w-0 shrink-0">
          <div className="flex items-baseline gap-2">
            <h1 className="text-[13px] font-semibold text-ink-strong">{t('Question bank')}</h1>
            <span className="text-[10px] text-ink-faint">
              {search.trim() ? `${filtered.length}/${questions.length}` : t('{0} questions', questions.length)}
            </span>
          </div>
        </div>
        <label className="ml-auto flex h-8 min-w-[180px] max-w-[360px] flex-1 items-center gap-1.5 rounded-md border border-line/80 bg-paper/50 px-2 text-ink-faint transition-colors focus-within:border-seal/45 focus-within:bg-card">
          <Search size={12} className="shrink-0" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('Search questions...')}
            className="min-w-0 flex-1 bg-transparent text-[11.5px] text-ink outline-none placeholder:text-ink-faint/75"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label={t('Clear search')}
              className="shrink-0 rounded p-0.5 text-ink-faint transition-colors hover:bg-paper hover:text-ink"
            >
              <X size={11} />
            </button>
          )}
        </label>
      </header>

      {filtered.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-card/70 text-ink-faint">
            <Database size={20} />
          </span>
          <p className="mt-3 text-[13px] font-medium text-ink-strong">
            {search.trim() ? t('No matching questions') : t('No questions in this question bank yet')}
          </p>
          <p className="mt-1 max-w-sm text-[11px] leading-relaxed text-ink-faint">
            {search.trim()
              ? t('Try another keyword or clear the search.')
              : t('Questions from generated exam papers are collected here automatically.')}
          </p>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="columns-1 gap-3 sm:columns-2 lg:columns-3 2xl:columns-4">
            {filtered.map((item) => (
              <article
                key={item.id}
                role={onSelectQuestion ? 'button' : undefined}
                tabIndex={onSelectQuestion ? 0 : undefined}
                onClick={onSelectQuestion ? () => onSelectQuestion(item.id) : undefined}
                onKeyDown={
                  onSelectQuestion
                    ? (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          onSelectQuestion(item.id)
                        }
                      }
                    : undefined
                }
                data-question-bank-item={item.id}
                className={
                  'mb-3 break-inside-avoid rounded-xl border border-line/70 bg-card/85 p-3.5 shadow-[0_1px_3px_rgba(31,27,23,0.05)]' +
                  (onSelectQuestion
                    ? ' cursor-pointer transition-colors hover:border-seal/40 hover:bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-seal/70'
                    : '')
                }
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-seal/10 px-1.5 py-0.5 text-[10px] font-medium text-seal-deep">
                    {questionTypeLabel(item.type)}
                  </span>
                  {item.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded bg-line/45 px-1.5 py-0.5 text-[10px] text-ink-soft"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
                <QuestionBankBody item={item} />
                <footer className="mt-3 truncate font-mono text-[9.5px] text-ink-faint/80" title={item.id}>
                  {item.id}
                </footer>
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
