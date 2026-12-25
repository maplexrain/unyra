/**
 * Concept index below the body: lists the `unyra:learn` entries in this document in order
 * of appearance.
 *
 * It only displays and forwards clicks — 'locate if it exists, otherwise create then
 * locate' still belongs to useConceptActions's openConcept (see
 * workspace/useConceptActions). When links are scattered through a long text, users do not
 * have to look back; the index order is also the learning order the AI arranged when
 * writing this outline.
 *
 * The icon is a crosshair, not an arrow: clicking it **does not switch tabs** — it only
 * aims the node-universe camera at this card (see openConcept's note); an arrow would
 * imply navigation away.
 */
import { Crosshair, ListTree } from 'lucide-react'
import type { LearnLinkEntry } from '../../../lib/nodeLink'
import { normalizeKey } from '../../../learn/v4/view'
import {
  TOPO_LEARN_HEAD,
  TOPO_LEARN_MT,
  TOPO_LEARN_PAD_B,
  TOPO_LEARN_PAD_T,
  TOPO_LEARN_ROW,
} from '../../../learn/v4/canvasMetrics'
import { t } from '../../../i18n'

interface Props {
  entries: LearnLinkEntry[]
  /** Key set of nodes already existing in the current goal; same detection convention as body links */
  knownConceptKeys?: Set<string>
  onOpen: (entry: LearnLinkEntry) => void
  /** doc = the full index below the body; topo = the compact list in the topology card */
  variant?: 'doc' | 'topo'
}

function isKnown(term: string, keys?: Set<string>): boolean {
  if (!keys?.size) return false
  return keys.has(normalizeKey(term)) || keys.has(term.trim().toLowerCase())
}

export function LearnConceptIndex({ entries, knownConceptKeys, onOpen, variant = 'doc' }: Props) {
  if (!entries.length) return null

  if (variant === 'topo') {
    return (
      <section
        className="moji-learn-index moji-learn-index--topo border-t border-line/60 px-3"
        aria-label={t('Concept index')}
        style={{ marginTop: TOPO_LEARN_MT, paddingTop: TOPO_LEARN_PAD_T, paddingBottom: TOPO_LEARN_PAD_B }}
      >
        <div
          className="flex items-center gap-1 leading-none text-ink-faint"
          style={{ height: TOPO_LEARN_HEAD }}
        >
          <ListTree size={10} className="shrink-0 text-seal" />
          <span className="text-[9px] font-semibold tracking-[0.06em]">{t('Concept')}</span>
          <span className="rounded-full bg-seal/10 px-1 text-[8.5px] font-medium tabular-nums text-seal">
            {entries.length}
          </span>
        </div>
        <ol>
          {entries.map((entry, index) => {
            const known = isKnown(entry.term, knownConceptKeys)
            return (
              <li key={`${entry.term}\u0000${entry.at}\u0000${index}`} style={{ height: TOPO_LEARN_ROW }}>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onOpen(entry)}
                  title={entry.hint ? `${entry.term}：${entry.hint}` : entry.term}
                  className="group flex h-full w-full cursor-pointer items-center gap-1.5 rounded px-0.5 text-left transition hover:bg-seal/[0.06]"
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${known ? 'bg-emerald-500' : 'bg-seal/45'}`}
                  />
                  <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-ink-soft group-hover:text-seal-deep">
                    {entry.term}
                  </span>
                  {entry.count > 1 && (
                    <span className="shrink-0 text-[8.5px] tabular-nums text-ink-faint">×{entry.count}</span>
                  )}
                  <Crosshair
                    size={9}
                    className="shrink-0 text-transparent transition group-hover:text-seal"
                  />
                </button>
              </li>
            )
          })}
        </ol>
      </section>
    )
  }

  return (
    <section className="moji-learn-index mt-7 border-t border-line/70 pt-4" aria-label={t('Concept index')}>
      <div className="mb-2.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <ListTree size={14} className="text-seal" />
        <span className="text-[11px] font-semibold tracking-[0.08em] text-ink-soft">{t('Concept index')}</span>
        <span className="rounded-full bg-seal/10 px-1.5 py-0.5 text-[10px] font-medium text-seal">
          {entries.length}
        </span>
        <span className="ml-auto text-[10.5px] text-ink-faint">{t('Click to locate or create in the node universe')}</span>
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
                  {known ? t('Created') : t('To create')}
                </span>
                <Crosshair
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
