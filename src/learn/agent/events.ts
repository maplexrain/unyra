/**
 * Accumulates the event stream emitted by the Agent runtime into parts (applyEvent); stream
 * chunks (thinking / text) are merged here into the bubble body.
 *
 * Extracted from learn/useAgent (see docs/refactor-plan.md 3.8).
 */

import type { AgentEvent, AgentPart } from '../../agent/types'

/**
 * Accumulate a runtime event into parts.
 *
 * Only slots in the passed array are added / removed / replaced; existing part objects are not
 * mutated in place: callers often hand React's state updater a shallow copy of the previous
 * state, and StrictMode replays the updater; an in-place += would stack the same delta twice (the
 * root cause of duplicated words like "参考参考、说明说明" in live work thinking lines).
 */
export function applyEvent(parts: AgentPart[], e: AgentEvent): void {
  switch (e.type) {
    case 'thinking': {
      const last = parts[parts.length - 1]
      /*
       * Do not mutate last.text in place: callers often shallow-copy parts before passing them
       * in (stream slots / live work slots), so the part object is shared with the previous
       * state. StrictMode calls the state updater twice; on the second pass it still starts from
       * the same prev, and an in-place += stacks the same delta twice — duplicated text like
       * "参考参考、说明说明" appears in the UI thinking/body. Replace with a new object so the
       * updater stays a replayable pure function.
       */
      if (last && last.type === 'thinking') {
        parts[parts.length - 1] = { type: 'thinking', text: last.text + e.delta }
      } else parts.push({ type: 'thinking', text: e.delta })
      break
    }
    case 'text': {
      const last = parts[parts.length - 1]
      if (last && last.type === 'text') {
        parts[parts.length - 1] = { type: 'text', text: last.text + e.delta }
      } else parts.push({ type: 'text', text: e.delta })
      break
    }
    case 'tool-call':
      parts.push({ type: 'tool', id: e.id, name: e.name, args: e.args, result: '', ok: true, status: 'running' })
      break
    case 'tool-result': {
      const at = parts.findIndex((x) => x.type === 'tool' && x.id === e.id)
      if (at >= 0) {
        const p = parts[at] as Extract<AgentPart, { type: 'tool' }>
        /*
         * Three tiers, not two: only "this code cannot run at all" counts as failure; "it ran,
         * but some API calls in it had no effect" is a call-level failure — the code layer has
         * been delivered, status stays done, only a yellow marker shows in the UI (see ToolCard).
         */
        parts[at] = {
          ...p,
          result: e.result,
          ok: e.ok,
          soft: e.soft,
          status: e.ok || e.soft ? 'done' : 'error',
          ...(e.images?.length ? { images: e.images } : {}),
        }
      }
      break
    }
    case 'web-tool-start': {
      const at = parts.findIndex((x) => x.type === 'web' && x.id === e.call.id)
      const next = { type: 'web' as const, id: e.call.id, step: e.step, call: e.call }
      if (at >= 0) parts[at] = next
      else parts.push(next)
      break
    }
    case 'web-tool-end': {
      const at = parts.findIndex((x) => x.type === 'web' && x.id === e.call.id)
      if (at >= 0) {
        const p = parts[at] as Extract<AgentPart, { type: 'web' }>
        parts[at] = { ...p, call: e.call }
      } else {
        parts.push({ type: 'web', id: e.call.id, step: e.step, call: e.call })
      }
      break
    }
    /**
     * Full list at round end: fills in signatures and each step's original thinking; also
     * catches calls missed by stream events (the server only guarantees the final chunk has the
     * complete list). Parts already on screen with the same id are replaced in place; the whole
     * round's search results are not moved to the end of the answer.
     */
    case 'web-tools-final': {
      for (const step of e.steps) {
        for (const call of step.calls) {
          const at = parts.findIndex((x) => x.type === 'web' && x.id === call.id)
          if (at >= 0) {
            parts[at] = {
              type: 'web',
              id: call.id,
              step: step.index,
              ...(step.reasoningContent !== undefined ? { reasoning: step.reasoningContent } : {}),
              call,
            }
          } else {
            parts.push({
              type: 'web',
              id: call.id,
              step: step.index,
              ...(step.reasoningContent !== undefined ? { reasoning: step.reasoningContent } : {}),
              call,
            })
          }
        }
      }
      break
    }
    case 'notice':
      parts.push({ type: 'notice', level: e.level, text: e.message })
      break
    /**
     * Request failed and will be resent: withdraw the body / thinking emitted this trip
     * (together with the previous trip's "retrying" notice) — a resend regenerates from the
     * start, so keeping them would stack two segments against the new answer.
     *
     * Only unwind from the **tail**: the failed trip could only leave things at the end of this
     * message (tool cards and earlier body belong to earlier, already-completed hops and must
     * not be touched).
     */
    case 'retry': {
      while (parts.length) {
        const last = parts[parts.length - 1]
        if (last.type !== 'text' && last.type !== 'thinking' && last.type !== 'notice' && last.type !== 'web') break
        parts.pop()
      }
      break
    }
    // Hop boundary: only one marker is recorded (see the hop note in agent/types); toChatHistory restores segments by it
    case 'hop':
      parts.push({ type: 'hop' })
      break
    // Usage and live pace do not enter parts (those are body segments rendered by the UI); the caller accumulates/displays them separately
    case 'usage':
      break
    case 'pace':
      break
    case 'error':
      // The icon is drawn by NoticeBlock itself (svg warning triangle); no ⚠️ emoji is concatenated into the text — two icons would overlap
      parts.push({ type: 'notice', level: 'warn', text: e.message })
      break
    case 'done':
      break
  }
}

/** Apply a buffered event burst, joining adjacent stream chunks before extending a part. */
export function applyEventBatch(parts: AgentPart[], events: readonly AgentEvent[]): void {
  let deltaType: 'thinking' | 'text' | null = null
  let delta = ''
  const flushDelta = () => {
    if (deltaType === null) return
    applyEvent(parts, { type: deltaType, delta })
    deltaType = null
    delta = ''
  }

  for (const event of events) {
    if (event.type === 'thinking' || event.type === 'text') {
      if (deltaType !== event.type) {
        flushDelta()
        deltaType = event.type
      }
      delta += event.delta
      continue
    }
    flushDelta()
    applyEvent(parts, event)
  }
  flushDelta()
}
