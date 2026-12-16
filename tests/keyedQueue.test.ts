import { describe, expect, it } from 'vitest'
import { createKeyedQueue } from '../shared/keyedQueue'

/** Regression: read-modify-write on the same KV must be serialized, otherwise the temp file gets renamed away by the previous run. */
describe('createKeyedQueue', () => {
  it('同一个 key 串行，前一次失败不堵后一次', async () => {
    const run = createKeyedQueue()
    const log: string[] = []
    const first = run('kv:p1', async () => {
      log.push('first:start')
      await new Promise((r) => setTimeout(r, 10))
      log.push('first:end')
      throw new Error('boom')
    })
    const second = run('kv:p1', async () => {
      log.push('second:start')
      log.push('second:end')
      return 2
    })
    await expect(first).rejects.toThrow('boom')
    await expect(second).resolves.toBe(2)
    expect(log).toEqual(['first:start', 'first:end', 'second:start', 'second:end'])
  })

  it('不同 key 可以并行', async () => {
    const run = createKeyedQueue()
    let active = 0
    let peak = 0
    const job = () =>
      run('kv:p1', async () => {
        active++
        peak = Math.max(peak, active)
        await new Promise((r) => setTimeout(r, 15))
        active--
      })
    await Promise.all([job(), run('kv:p2', async () => {
      active++
      peak = Math.max(peak, active)
      await new Promise((r) => setTimeout(r, 15))
      active--
    })])
    expect(peak).toBe(2)
  })
})
