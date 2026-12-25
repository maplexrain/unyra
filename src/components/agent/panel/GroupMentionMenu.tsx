/**
 * The @ picker and selected-member chips above the group composer.
 *
 * Pure presentational pieces extracted from GroupChatPanel: the panel owns caret / query /
 * keyboard selection; this component only highlights by pickIndex and calls back, to keep the
 * main file from growing further (file size gate).
 *
 * The picker itself is **portaled to `document.body` and `fixed`**, the same shape the private
 * chat's overlays use (ModelPicker / StrategyPicker / PlusMenu): the composer column carries
 * `.chat-composer-clip { overflow: hidden }`, so an absolutely positioned panel growing upward
 * gets clipped there. It anchors on the composer box passed in via `anchor`.
 */
import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { RefObject } from 'react'
import { MessageSquare, Search } from 'lucide-react'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'
import { t } from '../../../i18n'
import type { AgentTeamMode } from '../../learn/agent-team/conversationList'
import type { AgentProfileId } from '../../../agent/agentProfile'

export interface MentionAgent {
  id: AgentProfileId
  name: string
  running?: boolean
  avatarId?: string
}

/** Gap kept between the panel and the composer / viewport edges */
const EDGE = 8
/** Panel width used when no anchor could be measured (isolated embeds, tests) */
const FALLBACK_WIDTH = 360

/** @ candidate list: a floating layer above the composer; ↑↓ pickIndex is driven by the panel */
export function MentionPicker({
  agents,
  mentionedIds,
  pickIndex,
  onPick,
  anchor,
}: {
  agents: MentionAgent[]
  mentionedIds: string[]
  pickIndex: number
  onPick: (agent: MentionAgent) => void
  /** The composer box to hang above; without it the panel falls back to a fixed corner */
  anchor?: RefObject<HTMLElement | null>
}) {
  const [box, setBox] = useState<{ left: number; bottom: number; width: number } | null>(null)

  // Measure before paint so the panel does not flash at the fallback spot then jump
  useLayoutEffect(() => {
    const measure = (): void => {
      const el = anchor?.current
      if (!el || typeof window === 'undefined') {
        setBox(null)
        return
      }
      const rect = el.getBoundingClientRect()
      const maxWidth = Math.max(120, window.innerWidth - EDGE * 2)
      setBox({
        left: Math.min(Math.max(EDGE, rect.left), EDGE + maxWidth - Math.min(rect.width, maxWidth)),
        bottom: Math.max(EDGE, window.innerHeight - rect.top + EDGE),
        width: Math.max(120, Math.min(rect.width, maxWidth)),
      })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [anchor])

  return createPortal(
    <div
      role="listbox"
      aria-label={t('Mention an agent')}
      // Keep the panel's own mousedown from reaching outside-click listeners on the document
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: box?.left ?? EDGE,
        bottom: box?.bottom ?? 96,
        width: box?.width ?? FALLBACK_WIDTH,
        zIndex: 90,
      }}
      className="moji-bloom-up-in max-h-[240px] overflow-y-auto rounded-2xl border border-line-strong bg-card/95 p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.18)] backdrop-blur-xl"
    >
      {agents.length ? (
        agents.map((agent, i) => {
          const meta = AGENT_ROSTER_META[agent.id as AgentTeamMode]
          const active = mentionedIds.includes(agent.id)
          return (
            <button
              key={agent.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(agent)}
              className={
                'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ' +
                (i === pickIndex ? 'bg-seal/10' : active ? 'bg-line/20' : 'hover:bg-line/25')
              }
            >
              <span className="flex h-6 w-6 items-center justify-center overflow-hidden rounded-full border border-line/60">
                <AgentAvatarGlyph
                  avatarId={agent.avatarId}
                  fallback={meta?.fallbackIcon ?? MessageSquare}
                  size={13}
                  imgSize={24}
                  imgClassName="h-6 w-6 rounded-full"
                />
              </span>
              <span className={'text-[12px] font-medium ' + (meta?.nameClass ?? 'text-ink')}>{agent.name}</span>
              {agent.running ? <span className="ml-auto text-[10px] text-amber-600">{t('Running')}</span> : null}
            </button>
          )
        })
      ) : (
        <div className="flex flex-col items-center gap-1 px-2 py-3 text-center text-[11.5px] text-ink-faint">
          <Search size={13} />
          {t('No matching agent')}
        </div>
      )}
    </div>,
    document.body,
  )
}

/** Members already @-mentioned in the composer: small chips, not taking body space */
export function MentionedAgentChips({ agents }: { agents: MentionAgent[] }) {
  if (!agents.length) return null
  return (
    <div className="flex flex-wrap items-center gap-1 px-3 pt-2">
      {agents.map((agent) => {
        const meta = AGENT_ROSTER_META[agent.id]
        return (
          <span
            key={agent.id}
            className={
              'inline-flex items-center gap-0.5 rounded-full bg-line/35 px-1.5 py-0.5 text-[10.5px] font-medium ' +
              (meta?.nameClass ?? 'text-ink')
            }
          >
            @{agent.name}
          </span>
        )
      })}
    </div>
  )
}
