import { describe, expect, it } from 'vitest'
import type { WorkSession } from '../src/agent/types'
import { executeTitleOf, workContextTokens } from '../src/agent/work/context'
import { abnormalReportText, stopWithStatementReportText } from '../src/agent/work/reports'
import { createWorkHostApi } from '../src/agent/work/hostApi'

const workOf = (patch: Partial<WorkSession> = {}): WorkSession =>
  ({
    id: 'w1',
    name: 'Test work',
    status: 'running',
    systemPrompt: '',
    messages: [],
    ...patch,
  }) as WorkSession

describe('work context helpers', () => {
  it('prefers live usage, then latest message usage, then estimates tokens', () => {
    const live = workOf({
      runUsage: { contextTokens: 42 } as WorkSession['runUsage'],
      messages: [{ usage: { contextTokens: 10 } }] as unknown as WorkSession['messages'],
    })
    expect(workContextTokens(live)).toBe(42)

    const persisted = workOf({
      messages: [
        { parts: [], usage: { contextTokens: 10 } },
        { parts: [], usage: { contextTokens: 20 } },
      ] as unknown as WorkSession['messages'],
    })
    expect(workContextTokens(persisted)).toBe(20)

    const estimated = workOf({
      systemPrompt: 'system prompt',
      messages: [{ parts: [{ type: 'text', text: 'hello world' }] }] as unknown as WorkSession['messages'],
    })
    expect(workContextTokens(estimated)).toBeGreaterThan(0)
  })

  it('parses execute titles defensively', () => {
    expect(executeTitleOf('{"description":" read files "}')).toBe('read files')
    expect(executeTitleOf('{"description":""}')).toBe('execute')
    expect(executeTitleOf('not json')).toBe('execute')
  })
})

describe('work system reports', () => {
  it('distinguishes incomplete and failed terminations', () => {
    expect(abnormalReportText('W', 'boom', 'error')).toContain('No normal delivery this round.')
    expect(abnormalReportText('W', 'cut', 'incomplete')).toContain('may be incomplete')
    expect(abnormalReportText('W', 'off', 'unavailable')).toContain('could not start')
  })

  it('describes whether a loop was running when stopped', () => {
    expect(stopWithStatementReportText('W', 'stop now', true)).toContain('current loop has been closed')
    expect(stopWithStatementReportText('W', 'stop now', false)).toContain('no loop was running')
  })
})

describe('work host API facade', () => {
  it('rejects missing works, empty sends, and incomplete handoffs', () => {
    const deps = {
      getWork: () => undefined,
      markDelivered: () => {},
      patch: () => {},
      deliverToRole: () => {},
    }
    const api = createWorkHostApi('missing', deps)
    expect(api.send({ text: 'hi' })).toMatchObject({ ok: false, code: 'WORK_NOT_FOUND' })

    let current = workOf()
    const live = createWorkHostApi('w1', {
      ...deps,
      getWork: () => current,
      patch: (_id, fn) => {
        current = fn(current)
      },
    })
    expect(live.send({ text: '   ' })).toMatchObject({ ok: false, code: 'WORK_SEND_EMPTY' })
    expect(live.send({ text: 'need help', kind: 'handoff' })).toMatchObject({ ok: false, code: 'WORK_SEND_EMPTY' })
  })

  it('delivers only delivery replies and marks the run delivered', () => {
    let current = workOf()
    let delivered = 0
    const sent: Array<{ text: string; kind?: string }> = []
    const api = createWorkHostApi('w1', {
      getWork: () => current,
      markDelivered: () => {
        delivered += 1
      },
      patch: (_id, fn) => {
        current = fn(current)
      },
      deliverToRole: (_work, text, meta) => {
        sent.push({ text, kind: meta.kind })
      },
    })

    expect(api.send({ text: 'progress', kind: 'discuss' })).toMatchObject({ ok: true, delivered: false })
    expect(delivered).toBe(0)
    expect(current.lastDelivery).toBeUndefined()

    expect(api.send({ text: 'final answer' })).toMatchObject({ ok: true, delivered: true })
    expect(delivered).toBe(1)
    expect(current.lastDelivery).toBe('final answer')
    expect(sent).toHaveLength(2)
  })
})