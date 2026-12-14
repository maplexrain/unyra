/**
 * 正文下方的概念索引：把本文里的 `unyra:learn` 入口按出现顺序列出来。
 *
 * 它只负责展示与转发点击——「已有就跳、没有就建」仍归 useConceptActions 的
 * openConcept（见 workspace/useConceptActions）。链接散落在长文里时，用户不必
 * 回头找；索引给出的顺序也就是 AI 写这份路线时安排的学习顺序。
 */
import { ArrowUpRight, ListTree } from 'lucide-react'
import type { LearnLinkEntry } from '../../../lib/nodeLink'
import { normalizeKey } from '../../../learn/v4/view'
import { t } from '../../../i18n'

interface Props {
  entries: LearnLinkEntry[]
  /** 当前目标内已存在节点的 key 集合；判定口径与正文链接一致 */
  knownConceptKeys?: Set<string>
  onOpen: (entry: LearnLinkEntry) => void
}

function isKnown(term: string, keys?: Set<string>): boolean {
  if (!keys?.size) return false
  return keys.has(normalizeKey(term)) || keys.has(term.trim().toLowerCase())
}

export function LearnConceptIndex({ entries, knownConceptKeys, onOpen }: Props) {
  if (!entries.length) return null
  return (
    <section className="moji-learn-index mt-7 border-t border-line/70 pt-4" aria-label={t('概念索引')}>
      <div className="mb-2.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <ListTree size={14} className="text-seal" />
        <span className="text-[11px] font-semibold tracking-[0.08em] text-ink-soft">{t('概念索引')}</span>
        <span className="rounded-full bg-seal/10 px-1.5 py-0.5 text-[10px] font-medium text-seal">
          {entries.length}
        </span>
        <span className="ml-auto text-[10.5px] text-ink-faint">{t('点击即跳转或创建下级节点')}</span>
      </div>
      <ol className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
        {entries.map((entry, index) => {
          const known = isKnown(entry.term, knownConceptKeys)
          return (
            <li key={`${entry.term}\u0000${entry.at}\u0000${index}`}>
              <button
                type="button"
                onClick={() => onOpen(entry)}
                title={entry.hint || entry.term}
                className="group flex w-full cursor-pointer items-start gap-2 rounded-lg border border-line/60 bg-paper/50 px-2.5 py-2 text-left transition hover:border-seal/40 hover:bg-seal/[0.04]"
              >
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-seal/10 text-[10px] font-semibold tabular-nums text-seal">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-medium text-ink group-hover:text-seal-deep">
                      {entry.term}
                    </span>
                    {entry.count > 1 && (
                      <span className="shrink-0 text-[9.5px] tabular-nums text-ink-faint">×{entry.count}</span>
                    )}
                  </span>
                  {entry.hint && (
                    <span className="mt-0.5 line-clamp-2 text-[10.5px] leading-relaxed text-ink-faint">
                      {entry.hint}
                    </span>
                  )}
                </span>
                <span
                  className={
                    known
                      ? 'mt-0.5 shrink-0 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-700'
                      : 'mt-0.5 shrink-0 rounded-full bg-seal/10 px-1.5 py-0.5 text-[9.5px] font-medium text-seal'
                  }
                >
                  {known ? t('已创建') : t('待创建')}
                </span>
                <ArrowUpRight
                  size={12}
                  className="mt-1 shrink-0 text-ink-faint transition group-hover:text-seal"
                />
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
