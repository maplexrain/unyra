/**
 * Message quote chip: shown above the referenced message when `chat.send` carries a
 * `messageId`.
 *
 * The chip itself is clickable: first scroll the target message into view, then flash it, so
 * the user knows 'which line was quoted'. If the target is outside the loaded window, a
 * placeholder still renders; the click is handed to the host's locate logic.
 */
import { CornerDownRight, Quote } from 'lucide-react'
import { t } from '../../../i18n'
import { workflowDispatchOf } from './workflowDispatch'

export interface ChannelQuoteInfo {
  fromName: string
  text: string
}

export function quoteInfoOf(m: {
  text: string
  from: { name: string }
  ask?: unknown
  setting?: unknown
  attachments?: { images?: unknown[]; files?: unknown[] }
}): ChannelQuoteInfo {
  const dispatch = workflowDispatchOf(m.text)
  if (dispatch) {
    return {
      fromName: m.from.name,
      text: dispatch.label ? t('Workflow "{0}" started', dispatch.label) : t('Workflow started'),
    }
  }
  const compact = m.text.replace(/\s+/g, ' ').trim()
  const short = compact.length > 88 ? compact.slice(0, 88) + '…' : compact
  const fallback = m.setting
    ? t('[Settings]')
    : m.ask
    ? t('[Form]')
    : m.attachments?.images?.length
      ? t('[Image attachment]')
      : m.attachments?.files?.length
        ? t('[File]')
        : t('(empty message)')
  return { fromName: m.from.name, text: short || fallback }
}

/**
 * Internal channels (agent / group / work) append a `【引用 …】` (quote) block to the message
 * body for the recipient to read; the UI already has a quote chip, so that block must be
 * stripped from the bubble body, otherwise two quotes appear like in the screenshot.
 * Only the trailing block is cut; a sentence that happens to contain the marker characters
 * '引用' in the middle of the body is left alone.
 */
export function stripChannelQuoteBlock(text: string): string {
  // Internal channels append the quote block with the English marker (`【Quote …】`); older
  // messages used the Chinese `【引用 …】` label — strip either form.
  const match = text.match(/(?:\n\n|^)【Quote [^\n]*】\n[\s\S]*$/)
  return match ? text.slice(0, match.index ?? 0).trimEnd() : text
}

export function ChannelQuoteChip({
  quoteId,
  info,
  onJump,
}: {
  quoteId: string
  info?: ChannelQuoteInfo
  onJump?: (id: string) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onJump?.(quoteId)}
      title={info ? `${info.fromName}：${info.text}` : t('Original message is not in the current list; trying to locate')}
      data-quote-message-id={quoteId}
      className="group mb-1.5 flex w-full max-w-full items-center gap-1.5 rounded-none border-l-2 border-seal/45 bg-line/25 px-2 py-1 text-left text-[11px] text-ink-soft transition hover:bg-line/40 hover:text-ink"
    >
      <Quote size={11} className="shrink-0 text-seal/70" aria-hidden="true" />
      <span className="shrink-0 font-medium text-ink-soft">{info?.fromName ?? t('Original')}</span>
      <span className="min-w-0 flex-1 truncate text-ink-faint group-hover:text-ink-soft">
        {info?.text ?? t('Not in the current list; click to locate')}
      </span>
      <CornerDownRight size={11} className="shrink-0 text-ink-faint opacity-0 transition group-hover:opacity-100" aria-hidden="true" />
    </button>
  )
}
