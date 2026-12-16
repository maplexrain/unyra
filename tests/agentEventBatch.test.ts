import { describe, expect, it } from 'vitest'
import type { AgentEvent, AgentPart } from '../src/agent/types'
import { applyEvent, applyEventBatch } from '../src/learn/agent/events'

describe('Agent event batching', () => {
  it('matches sequential event application across stream and milestone boundaries', () => {
    const initial: AgentPart[] = [{ type: 'text', text: 'before ' }]
    const events: AgentEvent[] = [
      { type: 'text', delta: 'one' },
      { type: 'text', delta: ' two' },
      { type: 'thinking', delta: 'reason' },
      { type: 'thinking', delta: 'ing' },
      { type: 'tool-call', id: 'tool-1', name: 'execute', args: '{}' },
      { type: 'text', delta: 'discard this' },
      { type: 'retry', attempt: 1, max: 5, message: 'retry' },
    ]
    const sequential = [...initial]
    const batched = [...initial]

    for (const event of events) applyEvent(sequential, event)
    applyEventBatch(batched, events)

    expect(batched).toEqual(sequential)
    expect(initial).toEqual([{ type: 'text', text: 'before ' }])
  })
})
