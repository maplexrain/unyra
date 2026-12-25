/**
 * Divider for context compaction (with an expandable summary).
 *
 * Its own file: it sits at the top of the message list, but it marks something entirely
 * different — 'what is above the line no longer enters the context' — so the reader must
 * see at a glance that this line is not an ordinary message.
 */

import { Archive } from 'lucide-react'
import type { ContextSummary } from '../../../agent/types'
import { compactLabel } from '../../../learn/compact'
import MarkdownView from '../../MarkdownView'
import { renderNote } from '../../../lib/markdown'
import { t } from '../../../i18n'

/**
 * Divider for context compaction.
 *
 * It sits between the summary and the original messages: messages above the line no longer
 * enter the context (shown fainter), messages below are sent as-is. The summary itself is
 * collapsed by default — it is for the model; taking up space only blocks the conversation;
 * expand it when checking what it actually remembered.
 */
export function CompactionDivider({
  summary,
  open,
  onToggle,
}: {
  summary: ContextSummary
  open: boolean
  onToggle: () => void
}) {
  return (
    <div className="mb-3">
      <div className="flex items-center gap-2 rounded-lg border border-dashed border-line-strong/70 bg-paper/50 px-2.5 py-1.5">
        <Archive size={12} className="shrink-0 text-ink-faint" />
        <span className="min-w-0 flex-1 text-[11.5px] leading-snug text-ink-faint">
          {t(compactLabel(summary))}
        </span>
        <button
          type="button"
          onClick={onToggle}
          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-ink-soft transition hover:bg-line/60 hover:text-ink"
        >
          {open ? t('Hide summary') : t('View summary')}
        </button>
      </div>
      {open && (
        <div className="moji-in-soft mt-1.5 max-h-[42vh] overflow-y-auto rounded-lg border border-line bg-card px-3 py-2.5">
          <MarkdownView html={renderNote(summary.text)} className="moji-agent-md" />
        </div>
      )}
    </div>
  )
}
