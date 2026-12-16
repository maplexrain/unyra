/**
 * Host implementation for the learning-process op group: context compaction.
 *
 * Split out of learn/agentOps (see docs/refactor-plan.md 3.5): these are pure store logic for
 * "read facts / write the ledger", decoupled from the document and resource groups, so
 * they were gathered in one place.
 */

import type { CompactOps } from '../../agent/tools'
import type { AgentOpsDeps } from './deps'
import { buildSummary } from '../compact'

/** Time given back to the model: the first 16 chars of ISO are enough to read, and it need not parse milliseconds */
const stampOf = (ts: number): string => new Date(ts).toISOString().slice(0, 16).replace('T', ' ')

/** compact.*: write a summary (see learn/compact); boundaries are documented inside the function. */
export function createCompactOps(deps: AgentOpsDeps): CompactOps {
  return {
    write: (input) => {
      const store = deps.getLatest()
      const conv = store.conversations.find((c) => c.goalId === deps.goalId())
      if (!conv) return { error: 'This conversation is not persisted yet (no session to compact)' }
      const out = buildSummary(input)
      if (!out.ok) return { error: out.error }
      const next = { ...conv, summary: out.summary, updatedAt: Date.now() }
      deps.set({ ...store, conversations: store.conversations.map((c) => (c.id === conv.id ? next : c)) })
      return {
        ok: true,
        at: stampOf(out.summary.at),
        tasks: out.summary.tasks.length,
        chars: out.summary.text.length,
        note:
          'Summary recorded. It takes effect **after this round ends**: at that point earlier messages in this conversation become inactive, ' +
          'and only this summary (plus new messages after it) continues into context. Do not call compact again, and do not repeat the summary to the user.',
      }
    },
  }
}

