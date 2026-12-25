/**
 * Pure-logic helpers for the agent team view:
 * - Agent mode classification (chat only | mentor)
 * - Conversation timestamp parsing and descending sort by conversation time
 * - History sidebar title, message count and time formatting
 */

import type { Conversation } from '../../../agent/types'
import type { AgentProfileId } from '../../../agent/agentProfile'
import { t } from '../../../i18n'

/** Voice id of the agent team left column (same shape as agent/agentProfile's AgentProfileId) */
export type AgentTeamMode = AgentProfileId

/**
 * Parse a conversation's 'latest activity time' (ms timestamp):
 * combines updatedAt, createdAt and the last message's ts; compatible with legacy
 * data missing updatedAt.
 */
export function conversationTimeOf(conv: Conversation): number {
  let latestMsgTs = 0
  for (const m of conv.messages) {
    if (typeof m.ts === 'number' && Number.isFinite(m.ts) && m.ts > latestMsgTs) {
      latestMsgTs = m.ts
    }
  }
  const updated = typeof conv.updatedAt === 'number' && Number.isFinite(conv.updatedAt) ? conv.updatedAt : 0
  const created = typeof conv.createdAt === 'number' && Number.isFinite(conv.createdAt) ? conv.createdAt : 0
  return Math.max(updated, created, latestMsgTs)
}

/** Sort descending by conversation time (most recently active / created first); ties broken stably by creation time and id */
export function sortConversationsByTimeDesc(list: readonly Conversation[]): Conversation[] {
  return [...list].sort((a, b) => {
    const dt = conversationTimeOf(b) - conversationTimeOf(a)
    if (dt !== 0) return dt
    const dc = (b.createdAt || 0) - (a.createdAt || 0)
    if (dc !== 0) return dc
    return b.id.localeCompare(a.id)
  })
}

/**
 * Compress a message text into a **plain-text summary**: rendered content such as HTML
 * / SVG / fenced code must not land in the chat list as-is — whole `<svg>` blocks common
 * in image captions and explanations, HTML fragments in classrooms and super
 * documents, code fences, become a string of raw tags once in the preview and title.
 * Order: fenced code → whole `<svg>` → Markdown image → link keeps text → HTML comments
 * and other tags → common entities → whitespace collapse.
 * Tag stripping only recognizes the shape '`<` immediately followed by a letter':
 * comparison text like `a < b > c` is unaffected.
 */
export function plainPreview(text: string): string {
  let s = text
  // Fenced code blocks: split on ```; odd segments are code (an unclosed tail counts as code too)
  s = s
    .split(/```/)
    .map((seg, i) => (i % 2 === 1 ? ` ${t('[Code]')} ` : seg))
    .join(' ')
  s = s.replace(/<svg[\s\S]*?<\/svg\s*>/gi, ` ${t('[Image]')} `)
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ` ${t('[Image]')} `)
  s = s.replace(/\[([^\]]*)\]\(([^)]*)\)/g, '$1')
  s = s.replace(/<!--[\s\S]*?-->/g, ' ')
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
  s = s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
  // Stripping tags leaves dangling spaces before Chinese punctuation (e.g. 'word ？'); glue them back
  return s
    .replace(/ ([，。？；：！、）】」』])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Parse the sidebar display title: named title > first visible user message > latest workflow marker > new conversation */
export function displayConversationTitle(conv: Conversation): string {
  const named = conv.title?.trim()
  if (named) return named

  for (const m of conv.messages) {
    if (m.role !== 'user' || m.hidden) continue
    const text = plainPreview(
      m.parts
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join(' '),
    )
    if (text) return text.length > 36 ? `${text.slice(0, 36)}…` : text
  }

  for (let i = conv.messages.length - 1; i >= 0; i--) {
    const mark = conv.messages[i]?.mark?.trim()
    if (mark) return t(mark)
  }

  return t('New conversation')
}

/** Extract the latest visible message summary for the contact card subtitle */
export function lastMessagePreview(conv: Conversation | undefined | null): string {
  if (!conv) return ''
  for (let i = conv.messages.length - 1; i >= 0; i--) {
    const m = conv.messages[i]
    if (!m || (m.hidden && !m.mark)) continue
    const text = plainPreview(
      m.parts
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join(' '),
    )
    if (text) return text.length > 32 ? `${text.slice(0, 32)}…` : text
    if (m.mark?.trim()) return t(m.mark.trim())
  }
  return ''
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** Format the conversation timestamp into a concise, readable local-time label */
export function formatConversationTime(ts: number, now = Date.now()): string {
  if (!Number.isFinite(ts) || ts <= 0) return ''
  const diff = now - ts
  if (diff >= 0 && diff < 60_000) return t('Just now')

  const d = new Date(ts)
  const cur = new Date(now)
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`

  const sameYear = d.getFullYear() === cur.getFullYear()
  const sameDay = sameYear && d.getMonth() === cur.getMonth() && d.getDate() === cur.getDate()
  if (sameDay) return hhmm

  const yesterday = new Date(cur)
  yesterday.setDate(cur.getDate() - 1)
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  if (isYesterday) return `${t('Yesterday')} ${hhmm}`

  if (sameYear) return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${hhmm}`
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`
}
