/**
 * Inline system line inside the group message list for one automatic delegation.
 *
 * Collapsed (default): one centered, muted line styled like the chat timestamp separator —
 * "消息派发给 [avatar] xxx · N ktokens" (token usage of the dispatcher round).
 * Clicking the line toggles the expanded state, revealing the dispatcher's reason underneath.
 */
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { formatPercent } from '../../../lib/usage'
import { t } from '../../../i18n'
import type { ChannelMessage } from '../../../agent/types'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'

type NoticeAgent = { id: string; name: string; avatarId?: string }

/** Token count in ktokens, one decimal place (e.g. 777 → "0.8", 32000 → "32.0"). */
export function formatKiloTokens(tokens: number): string {
  const safe = Number.isFinite(tokens) ? Math.max(0, tokens) : 0
  return (safe / 1000).toFixed(1)
}

/** Transient line under a no-@ user message while the semantic dispatcher is choosing a member. */
export function GroupDispatchingNotice({ messageId }: { messageId: string }) {
  return (
    <div
      data-dispatching-notice={messageId}
      className="flex items-center justify-center gap-1.5 py-0.5 text-[10.5px] leading-[16px] text-ink-faint"
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-seal" />
      {t('Assigning the best member…')}
    </div>
  )
}

export function GroupDelegationNotice({
  message,
  agents,
}: {
  message: ChannelMessage
  agents: NoticeAgent[]
}) {
  const [expanded, setExpanded] = useState(false)
  const d = message.delegation
  if (!d) return null

  const agent = agents.find((a) => a.id === d.agentId)
  const agentName = agent?.name || d.agentName || d.agentId
  const meta = AGENT_ROSTER_META[agent?.id as keyof typeof AGENT_ROSTER_META]
  const tokens = formatKiloTokens(d.contextTokens)
  /**
   * Cache hit rate of the dispatcher request itself, counted the same way the context panel counts
   * it (cacheRead / input). Shown only when the server actually reported usage: an estimate would
   * print a made-up rate, and 'no data' is not 'zero hits'.
   */
  const cacheRate =
    typeof d.cacheReadTokens === 'number' && typeof d.inputTokens === 'number' && d.inputTokens > 0
      ? d.cacheReadTokens / d.inputTokens
      : null

  return (
    <div
      data-delegation-notice={message.id}
      data-delegation-expanded={expanded ? 'true' : 'false'}
      className="flex flex-col items-center gap-1 py-0.5"
    >
      <button
        type="button"
        data-delegation-toggle
        data-delegation-agent={d.agentId}
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="inline-flex max-w-full items-center justify-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] leading-[16px] text-ink-faint transition-colors hover:bg-line/20 hover:text-ink-soft"
      >
        <span className="shrink-0">{t('Delegated to')}</span>
        <span
          className={
            'flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full border ' +
            (meta?.avatarClass ?? 'border-line/70 bg-line/45 text-ink-soft')
          }
        >
          <AgentAvatarGlyph
            avatarId={agent?.avatarId}
            fallback={meta?.fallbackIcon ?? ChevronDown}
            size={9}
            imgSize={16}
            imgClassName="h-4 w-4 rounded-full"
          />
        </span>
        <span className="truncate font-medium text-ink-soft">{agentName}</span>
        <span data-delegation-usage className="shrink-0 tabular-nums">
          · {tokens} ktokens
        </span>
        {cacheRate !== null ? (
          <span
            data-delegation-cache={formatPercent(cacheRate)}
            title={t('Dispatcher prompt cache hit rate')}
            className="shrink-0 tabular-nums text-ink-faint/85"
          >
            · {t('cache {0}', formatPercent(cacheRate))}
          </span>
        ) : null}
        <ChevronDown
          size={11}
          aria-hidden="true"
          className={'shrink-0 transition-transform duration-200 ' + (expanded ? 'rotate-180' : '')}
        />
      </button>

      {expanded ? (
        <div
          data-delegation-reply
          title={d.reply}
          className="max-w-[460px] whitespace-pre-wrap break-words text-center text-[11px] leading-relaxed text-ink-faint"
        >
          {t('Reason: {0}', d.reply)}
        </div>
      ) : null}
    </div>
  )
}