/**
 * Flat-laying rules for the part sequence in one reply (pure functions: MessageBubble's
 * Parts does the speaking, the rules live here).
 *
 * Thinking, tool calls, dynamic prompt modules and the prompt injection at round start are
 * all 'process parts', but they are no longer merged into one collapsible big group: like
 * the body, they sit directly in the message stream, each managing its own expand/collapse.
 * This way the user sees 'what this round actually did', instead of opening a group shell
 * first and finding another string of collapsed items inside.
 */
import type { AgentPart } from '../../../agent/types'

/**
 * How one prompt injection appears in the message stream (persona / document format /
 * skill library / prompt module).
 *
 * It is a render part synthesized by the host from a hidden message: it is not persisted
 * and does not enter AgentPart; those messages themselves are part of the context (role:
 * user), they just should not occupy their own row in the conversation stream — like
 * thinking and tool calls, they are 'why it answered this way this round' (see
 * agent/messageKind).
 */
export interface InjectItem {
  type: 'inject'
  /** Id of the original hidden message: React key for the list */
  id: string
  /** That title row ('Mentor persona · ADHD mentor'), i.e. the hidden message's mark */
  label: string
  /** Full injected text: expanded to read */
  text: string
}

/** One flattened item: an ordinary AgentPart, or a host-synthesized prompt injection */
export type PartItem = AgentPart | InjectItem

/** Whether it is a process part (thinking / tool / web tool / dynamic prompt module / channel message) */
export function isProcessPart(p: AgentPart): p is Extract<
  AgentPart,
  { type: 'thinking' } | { type: 'tool' } | { type: 'web' } | { type: 'prompt-module' } | { type: 'channel-message' }
> {
  return p.type === 'thinking' || p.type === 'tool' || p.type === 'web' || p.type === 'prompt-module' || p.type === 'channel-message'
}

/**
 * Flatten one message's part sequence: the round-start injection goes first; hop is a hop
 * boundary marker and does not show on screen; other parts return in original order.
 * History messages and the currently streaming segment use the same function, so order
 * matches naturally.
 *
 * No grouping here: process parts are not merged into a 'Thinking, tools and prompts · N
 * steps' container; each item takes its own row directly (thinking bubble, tool card,
 * prompt block each collapse on their own).
 */
export function flattenParts(parts: AgentPart[], injects?: InjectItem[]): PartItem[] {
  const out: PartItem[] = []
  if (injects?.length) out.push(...injects)
  for (const p of parts) {
    if (p.type === 'hop') continue
    out.push(p)
  }
  return out
}
