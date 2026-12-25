/**
 * Silent 'who to dispatch to' tip bar in the group chat when no @ is given.
 *
 * The message already landed in the group (it does not block sending or open a dialog);
 * only a light hint floats above the composer: pick someone and press Enter to send to
 * them; ignore it and after the countdown it is handed to the group message dispatch agent
 * automatically. Split out of GroupChatPanel into its own component to keep the main file
 * from growing (file size gate).
 */
import { useEffect, useState } from 'react'
import { CornerDownLeft, MessageSquare, Sparkles } from 'lucide-react'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'
import type { AgentTeamMode } from '../../learn/agent-team/conversationList'
import { t } from '../../../i18n'
import type { GroupChatAgent } from './GroupChatPanel'

export function GroupDispatchTip({
  agents,
  pickIndex,
  waitMs,
  onPick,
  onAuto,
}: {
  agents: GroupChatAgent[]
  /** Keyboard-highlighted row (panel controls ↑↓) */
  pickIndex: number
  /** Total countdown: when it elapses, dispatch automatically */
  waitMs: number
  onPick: (agent: GroupChatAgent) => void
  /** User hands control back to the AI: skip the remaining wait */
  onAuto: () => void
}) {
  const [left, setLeft] = useState(() => Math.ceil(waitMs / 1000))
  // Only decrement once per second: on a new pending message the parent remounts via key, so the countdown starts over naturally.
  useEffect(() => {
    const id = window.setInterval(() => {
      setLeft((n) => (n > 1 ? n - 1 : n))
    }, 1000)
    return () => window.clearInterval(id)
  }, [])

  return (
    <div
      data-group-dispatch-ask
      className="moji-bloom-up-in absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-2xl border border-line-strong bg-card/95 shadow-[0_16px_48px_rgba(0,0,0,0.18)] backdrop-blur-xl"
    >
      <div className="flex items-center gap-1.5 border-b border-line/50 px-3 py-1.5">
        <Sparkles size={12} className="shrink-0 text-seal" />
        <span className="text-[11.5px] font-medium text-ink">{t('Who should receive this message?')}</span>
        <span data-dispatch-countdown className="ml-auto shrink-0 tabular-nums text-[10px] text-ink-faint">
          {t('Hand to dispatcher in {0}s', left)}
        </span>
      </div>
      <div className="max-h-[188px] overflow-y-auto p-1">
        {agents.map((agent, i) => {
          const meta = AGENT_ROSTER_META[agent.id as AgentTeamMode]
          return (
            <button
              key={agent.id}
              type="button"
              data-dispatch-agent={agent.id}
              // Keep the composer focused: picking a row must not blur first and dismiss the tip
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(agent)}
              className={
                'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ' +
                (i === pickIndex ? 'bg-seal/10' : 'hover:bg-line/25')
              }
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line/60">
                <AgentAvatarGlyph
                  avatarId={agent.avatarId}
                  fallback={meta?.fallbackIcon ?? MessageSquare}
                  size={13}
                  imgSize={24}
                  imgClassName="h-6 w-6 rounded-full"
                />
              </span>
              <span className="min-w-0 flex-1">
                <span className={'block truncate text-[12px] font-medium ' + (meta?.nameClass ?? 'text-ink')}>
                  {agent.name}
                </span>
                {agent.duty?.trim() ? (
                  <span className="block truncate text-[10px] text-ink-faint">{agent.duty}</span>
                ) : null}
              </span>
              {agent.running ? (
                <span className="shrink-0 text-[10px] text-amber-600">{t('Running')}</span>
              ) : null}
              {i === pickIndex ? (
                <CornerDownLeft size={12} className="shrink-0 text-ink-faint" aria-hidden="true" />
              ) : null}
            </button>
          )
        })}
      </div>
      <div className="flex items-center gap-1.5 border-t border-line/50 px-3 py-1">
        <span className="text-[10px] text-ink-faint">{t('↑↓ select · Enter confirm · Esc hand to dispatcher')}</span>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onAuto}
          className="ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-[10px] text-ink-faint transition hover:bg-line/30 hover:text-ink"
        >
          {t('Hand to dispatcher')}
        </button>
      </div>
    </div>
  )
}
