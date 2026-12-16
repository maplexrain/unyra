/**
 * Dedicated tests for performance optimization and monitoring (VFS batching, cache capacity
 * cap, resident-tab release, and metric aggregation).
 */
import { describe, expect, it } from 'vitest'
import {
  registerStoreSyncListener,
  flushVfsStoreSync,
  getVfsSyncStats,
  queueVfsStoreEvent,
} from '../src/vfs/storeSync'
import { vfsBus } from '../src/vfs/bus'
import { clearResidentTabs, getResidentStats, touchRecent } from '../src/learn/resident'
import type { LearnStore } from '../src/learn/types'
import { emptyLearnStore } from '../src/learn/store'

describe('VFS 密集文件写入微批处理调度器', () => {
  it('多个并发文件事件在批处理刷新前聚合，只触发一次 Store 派发更新', () => {
    let dispatchCount = 0
    let lastStore: LearnStore = emptyLearnStore()

    const unregister = registerStoreSyncListener((updater) => {
      dispatchCount++
      lastStore = updater(lastStore)
    })

    // Simulate the AI densely creating 5 superdoc files
    for (let i = 0; i < 5; i++) {
      const p = `docs/test-goal/node-1/superdocs/test-${i}.html`
      queueVfsStoreEvent({
        path: p,
        relativePath: p,
        source: 'agent',
        action: 'write',
        content: `<h1>实验 ${i}</h1>`,
      })
    }

    // Before the sync flush triggers, nothing has dispatched
    expect(dispatchCount).toBe(0)

    // Simulate an expired rAF frame or a sync flush
    flushVfsStoreSync()

    // The 5 events should be coalesced into just one dispatchStoreUpdate!
    expect(dispatchCount).toBe(1)

    // The stats should record the 5 events and the coalescing count
    const stats = getVfsSyncStats()
    expect(stats.totalEvents).toBeGreaterThanOrEqual(5)
    expect(stats.coalescedCount).toBeGreaterThanOrEqual(4)

    unregister()
  })
})

describe('VFS 缓存有界性与 LRU 封顶机制', () => {
  it('大量文件连续写入时，rawCache 不超过容量上限并自动淘汰旧数据', async () => {
    // Write 350 distinct files (above MAX_CACHE_ENTRIES 300)
    for (let i = 0; i < 350; i++) {
      await vfsBus.write(`test-overflow/file-${i}.txt`, `内容 ${i}`)
    }

    const stats = vfsBus.getCacheStats()
    expect(stats.rawCount).toBeLessThanOrEqual(stats.maxEntries)
    expect(stats.maxEntries).toBe(300)

    // Clear the cache capacity
    vfsBus.clearAllCache()
    expect(vfsBus.getCacheStats().rawCount).toBe(0)
    expect(vfsBus.getCacheStats().dataCount).toBe(0)
  })
})

describe('常驻页签 DOM 释放与急救回收机制', () => {
  it('clearResidentTabs 能够立即回收非激活页签的常驻名额', () => {
    touchRecent('tab-1')
    touchRecent('tab-2')
    touchRecent('tab-3')
    touchRecent('tab-4')

    expect(getResidentStats().count).toBe(4)

    // Release in one shot, keeping only the currently reading tab-4
    clearResidentTabs('tab-4')
    expect(getResidentStats().count).toBe(1)
    expect(getResidentStats().ids).toEqual(['tab-4'])

    // Release everything
    clearResidentTabs()
    expect(getResidentStats().count).toBe(0)
  })
})
