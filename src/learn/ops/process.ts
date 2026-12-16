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
      if (!conv) return { error: '这一段对话还没落盘（没有会话可压）' }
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
          '摘要已记下。**本轮结束后**才生效：到那时这段对话里之前的消息全部失活，' +
          '只有这份摘要（与之后的新消息）继续进上下文。不要重复调用 compact，也不要把摘要复述给用户。',
      }
    },
  }
}

