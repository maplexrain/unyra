import { useEffect, useState } from 'react'
import { t, useLocale } from '../../../i18n'
import { GroupAvatarStack, type GroupAvatarAgent } from '../../learn/agent-team/GroupAvatarStack'
import {
  GROUP_CHAT_EMPTY_LINE_KEYS,
  GROUP_CHAT_HOLD_MS,
  GROUP_CHAT_TYPE_INTERVAL_MS,
} from './groupChatEmptyLines'

/** Prompt template in the empty state; `[]` is the placeholder for the user to replace. */
const PROMPT_TEMPLATE_KEYS = [
  'I want to learn [], help me plan a learning path',
  'I want a quick overview of []',
  'Import study materials into the topology; sources: []',
] as const

/**
 * The one-line hint for the group empty state, typed line by line in a loop:
 * after a line finishes typing, pause 1s, clear, and type the next line from its start. Each
 * line stays on its own line (no wrapping), so a long sentence is not split into two squeezed
 * lines.
 *
 * Three prompt templates hang below the typing hint: one click fills the template into the
 * composer and selects the `[]` inside it — the user keeps typing to replace the placeholder
 * without first deleting the brackets.
 */
export function GroupChatEmptyState({
  onPickPrompt,
  agents = [],
  avatar,
  memberIds,
}: {
  onPickPrompt: (text: string) => void
  /** Group members used for the stacked group avatar when no custom avatar is uploaded. */
  agents?: readonly GroupAvatarAgent[]
  /** Uploaded group avatar path; takes priority over the member stack. */
  avatar?: string
  /** Current member ids; limits the stacked avatar to actual group members. */
  memberIds?: readonly string[] | null
}) {
  // Re-render on language switch; the copy array can be recomputed every render, only the current line string enters the typing timer.
  useLocale()
  const avatarAgents = memberIds ? agents.filter((agent) => memberIds.includes(agent.id)) : agents
  const lines = GROUP_CHAT_EMPTY_LINE_KEYS.map((key) => t(key))
  const templates = PROMPT_TEMPLATE_KEYS.map((key) => t(key))
  const [lineIndex, setLineIndex] = useState(0)
  const [charCount, setCharCount] = useState(0)
  const [holding, setHolding] = useState(false)

  const line = lines[lineIndex] ?? lines[0] ?? ''
  const chars = Array.from(line)

  useEffect(() => {
    if (!lines.length) return
    if (holding) {
      const timer = window.setTimeout(() => {
        setHolding(false)
        setCharCount(0)
        setLineIndex((index) => (index + 1) % lines.length)
      }, GROUP_CHAT_HOLD_MS)
      return () => window.clearTimeout(timer)
    }
    const timer = window.setTimeout(
      () => {
        if (charCount >= chars.length) {
          setHolding(true)
          return
        }
        const next = charCount + 1
        setCharCount(next)
        if (next >= chars.length) setHolding(true)
      },
      charCount >= chars.length ? 0 : GROUP_CHAT_TYPE_INTERVAL_MS,
    )
    return () => window.clearTimeout(timer)
  }, [holding, charCount, chars.length, lines.length])

  const visible = chars.slice(0, charCount).join('')

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-ink-faint">
      <div data-empty-channel-avatar="group" className="flex h-16 w-16 items-center justify-center">
        <GroupAvatarStack agents={avatarAgents} size={64} avatar={avatar} />
      </div>
      <div className="text-[15px] font-medium text-ink-soft">{t('No group messages yet')}</div>
      <div className="flex min-h-8 w-full max-w-[680px] items-center justify-center overflow-hidden">
        {/* The invisible row holds the width: while typing the row width stays constant, text does not jump left/right from centering */}
        <span className="relative inline-block max-w-full text-[14px] leading-7">
          <span aria-hidden="true" className="invisible whitespace-nowrap">
            {line}
          </span>
          <span
            data-empty-typewriter
            aria-hidden="true"
            className="absolute inset-y-0 left-0 flex items-center whitespace-nowrap"
          >
            {visible}
            <span className="moji-type-caret ml-0.5 inline-block h-[1.05em] w-[2px] rounded-full bg-seal/80" />
          </span>
        </span>
      </div>
      <div className="mt-1 flex w-full max-w-[680px] flex-col items-center gap-2">
        <div className="text-[11px] text-ink-faint/80">{t('Try a prompt template')}</div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {templates.map((template) => (
            <button
              key={template}
              type="button"
              data-prompt-template
              onClick={() => onPickPrompt(template)}
              className="max-w-full rounded-full border border-line/70 bg-card/65 px-3 py-1.5 text-[11.5px] leading-5 text-ink-soft shadow-sm transition hover:-translate-y-px hover:border-seal/40 hover:bg-seal/6 hover:text-ink"
            >
              {template}
            </button>
          ))}
        </div>
      </div>
      <p className="sr-only">{lines.join(' ')}</p>
    </div>
  )
}
