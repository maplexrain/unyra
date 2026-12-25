/**
 * Agent message system-level push: body formatting, payload building, and click-target routing.
 *
 * System notifications have no CSS line clamp, so the preview is flattened to a single line and
 * clipped to roughly two lines of toast width (CJK counts as two columns) with an ellipsis.
 * Sending goes through the native bridge (`window.notify`); Electron uses a Windows tray balloon
 * or the system Notification API, while the Web build falls back to the browser Notification API.
 */
import type { AgentUnreadTarget } from '../components/agent/panel/agentUnread'
import { t } from '../i18n'
import { native } from './native'

/**
 * Approximate character columns for two lines in a system toast body.
 * An ASCII character counts as 1 column, a full-width CJK character as 2.
 */
export const AGENT_PUSH_MAX_COLUMNS = 84

const FULL_WIDTH_RE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/

/** Collapse a raw agent message into a compact, two-line toast preview. */
export function agentPushPreview(raw: string): string {
  let text = String(raw ?? '').replace(/\r\n?/g, '\n')
  // Agent messages may carry a short report before a standalone --- divider; the chat layer shows the short part by default.
  const divider = text.search(/\n\s*---\s*\n/)
  if (divider >= 0) text = text.slice(0, divider)
  text = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return t('Sent a new message')
  let columns = 0
  let out = ''
  for (const ch of text) {
    const width = FULL_WIDTH_RE.test(ch) ? 2 : 1
    if (columns + width > AGENT_PUSH_MAX_COLUMNS) return `${out.trimEnd()}…`
    columns += width
    out += ch
  }
  return out
}

export interface AgentPushPayload {
  title: string
  body: string
  tag: string
}

/** Encode the target into the notification tag so a click can jump back to the message. */
export function encodeAgentPushTag(target: AgentUnreadTarget): string {
  return `agent:${JSON.stringify(target)}`
}

/** Parse and validate a notification click tag; returns null for foreign / malformed tags. */
export function decodeAgentPushTag(tag: string | undefined): AgentUnreadTarget | null {
  if (!tag || !tag.startsWith('agent:')) return null
  try {
    const raw = JSON.parse(tag.slice('agent:'.length)) as Partial<AgentUnreadTarget> & Record<string, unknown>
    if (raw.kind === 'group' && typeof raw.goalId === 'string' && typeof raw.messageId === 'string') {
      return { kind: 'group', goalId: raw.goalId, messageId: raw.messageId }
    }
    if (raw.kind === 'conversation' && typeof raw.goalId === 'string' && typeof raw.conversationId === 'string') {
      return { kind: 'conversation', goalId: raw.goalId, conversationId: raw.conversationId }
    }
  } catch {
    // Malformed tag: ignore instead of opening an arbitrary target
  }
  return null
}

export function buildAgentPushPayload({
  name,
  text,
  target,
}: {
  name: string
  text: string
  target?: AgentUnreadTarget
}): AgentPushPayload {
  const speaker = name.trim() || t('An agent')
  const title =
    target?.kind === 'group' ? t('{0} mentioned you in group chat', speaker) : t('{0} sent a new message', speaker)
  return {
    title,
    body: agentPushPreview(text),
    tag: target ? encodeAgentPushTag(target) : '',
  }
}

/** Push once through the OS notification channel. Never throws into message-render effects. */
export async function sendAgentPush(args: {
  name: string
  text: string
  target?: AgentUnreadTarget
}): Promise<boolean> {
  try {
    const payload = buildAgentPushPayload(args)
    const result = await native().window.notify({
      title: payload.title,
      body: payload.body,
      silent: true,
      tag: payload.tag || undefined,
    })
    return !!result?.ok
  } catch {
    return false
  }
}

/** Only push when the agent page is not in the foreground OR the whole app is not in the foreground. */
export function shouldPushAgentMessage({
  agentPageActive,
  hasFocus,
  hidden,
}: {
  agentPageActive: boolean
  hasFocus: boolean
  hidden: boolean
}): boolean {
  const pageInForeground = agentPageActive && hasFocus && !hidden
  return !pageInForeground
}