/**
 * Pure work-context accounting helpers (no manager state): keep token estimation and the
 * small history formatting helpers out of the lifecycle closure in manager.ts.
 */
import { countTokens } from '../../ai/types'
import type { AgentPart, WorkSession } from '../types'

/**
 * Reusable context cap (tokens) for a work. Once reached, no more dispatch; `send` recycles
 * old into new when safe. The work layer has no compaction: a full context can only be retired; a summary cannot be stuffed back into the same work.
 */
export const WORK_CONTEXT_LIMIT = 100_000

/** Read context usage from work history: prefer live runUsage, then the latest assistant message with usage */
export function workContextTokens(w: WorkSession): number {
  const live = w.runUsage?.contextTokens
  if (typeof live === 'number' && live > 0) return live
  for (let i = w.messages.length - 1; i >= 0; i--) {
    const used = w.messages[i]?.usage?.contextTokens
    if (typeof used === 'number' && used > 0) return used
  }
  // With no server usage at all (local fake stream / some proxies), estimate roughly by characters; err high, to avoid reusing a full context by mistake.
  const body = w.messages.map((m) => m.parts.map(partTextOf).join('\n')).join('\n')
  return countTokens(w.systemPrompt) + countTokens(body)
}

function partTextOf(part: AgentPart): string {
  switch (part.type) {
    case 'text':
    case 'thinking':
    case 'notice':
    case 'prompt-module':
    case 'channel-message':
      return part.text
    case 'tool':
      return part.args + '\n' + part.result
    case 'web':
      return JSON.stringify(part.call)
    default:
      return ''
  }
}

export function executeTitleOf(args: string): string {
  try {
    const parsed = JSON.parse(args) as { description?: unknown }
    const title = typeof parsed.description === 'string' ? parsed.description.trim() : ''
    return title || 'execute'
  } catch {
    return 'execute'
  }
}