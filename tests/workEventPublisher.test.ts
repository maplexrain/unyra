import type { Dispatch, SetStateAction } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../src/agent/types'
import { createWorkEventPublisher, type WorkRunSlot } from '../src/learn/useAgent/workEventPublisher'

function harness() {
  let slots: WorkRunSlot[] = []
  let writes = 0
  const setWorkRuns: Dispatch<SetStateAction<WorkRunSlot[]>> = (update) => {
    writes++
    slots = typeof update === 'function' ? update(slots) : update
  }
  return {
    setWorkRuns,
    get slots() {
      return slots
    },
    get writes() {
      return writes
    },
  }
}

afterEach(() => vi.useRealTimers())

describe('Work event publisher', () => {
  it('coalesces text deltas and preserves their order', () => {
    vi.useFakeTimers()
    const state = harness()
    const publisher = createWorkEventPublisher(state.setWorkRuns, 32)

    publisher.onEvent('conversation', 'work', 'run', { type: 'text', delta: 'A' })
    publisher.onEvent('conversation', 'work', 'run', { type: 'text', delta: 'B' })
    expect(state.writes).toBe(0)
    vi.advanceTimersByTime(32)

    expect(state.writes).toBe(1)
    expect(state.slots[0].parts).toEqual([{ type: 'text', text: 'AB' }])
  })

  it('publishes buffered text with the next milestone and cancels its timer', () => {
    vi.useFakeTimers()
    const state = harness()
    const publisher = createWorkEventPublisher(state.setWorkRuns, 32)

    publisher.onEvent('conversation', 'work', 'run', { type: 'text', delta: 'before' })
    publisher.onEvent('conversation', 'work', 'run', {
      type: 'tool-call',
      id: 'tool-1',
      name: 'execute',
      args: '{}',
    })

    expect(state.writes).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(state.slots[0].parts.map((part) => part.type)).toEqual(['text', 'tool'])
    vi.advanceTimersByTime(32)
    expect(state.writes).toBe(1)
  })

  it('skips usage, pace, and done events because they do not change the Work view', () => {
    vi.useFakeTimers()
    const state = harness()
    const publisher = createWorkEventPublisher(state.setWorkRuns, 32)
    const ignored: AgentEvent[] = [
      { type: 'usage', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
      { type: 'pace', tps: 1 },
      { type: 'done' },
    ]

    for (const event of ignored) publisher.onEvent('conversation', 'work', 'run', event)

    expect(state.writes).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('discards transient pending text and removes the slot when the run ends', () => {
    vi.useFakeTimers()
    const state = harness()
    const publisher = createWorkEventPublisher(state.setWorkRuns, 32)

    publisher.onEvent('conversation', 'work', 'run', { type: 'text', delta: 'pending' })
    publisher.finishRun('run')

    expect(state.slots).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
})
