/**
 * PDF OCR progress store: per-page state, elapsed time, and summary basis.
 * Every number shown in the sidebar comes from summarizeOcrProgress; here "processed" is locked to
 * exclude queued items.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  disposeOcrProgress,
  getOcrProgress,
  getOcrProgressVersion,
  initOcrProgress,
  setPageOcrState,
  summarizeOcrProgress,
} from '../src/lib/ocr/ocrProgress'

const PATH = 'E:/docs/demo.pdf'

describe('ocrProgress', () => {
  beforeEach(() => {
    disposeOcrProgress(PATH)
    vi.useRealTimers()
  })

  it('初始化后所有页都是 idle', () => {
    initOcrProgress(PATH, 4)
    const doc = getOcrProgress(PATH)
    expect(doc?.pages.size).toBe(4)
    expect(summarizeOcrProgress(doc).idle).toBe(4)
    expect(summarizeOcrProgress(doc).settled).toBe(0)
  })

  it('排队 → 识别中 → 已挂贴，并记录耗时', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-07T10:00:00Z'))
    initOcrProgress(PATH, 2)

    setPageOcrState(PATH, 1, 'queued')
    vi.advanceTimersByTime(1500)
    setPageOcrState(PATH, 1, 'running')
    vi.advanceTimersByTime(800)
    setPageOcrState(PATH, 1, 'done')

    const doc = getOcrProgress(PATH)
    const page = doc?.pages.get(1)
    expect(page?.phase).toBe('done')
    expect(page?.ms).toBe(800)
    const summary = summarizeOcrProgress(doc)
    expect(summary.done).toBe(1)
    expect(summary.ready).toBe(1)
    expect(summary.settled).toBe(1)
    expect(summary.active).toBe(0)
  })

  it('纯文本无坐标与失败都算已处理，但不算可复制', () => {
    initOcrProgress(PATH, 3)
    setPageOcrState(PATH, 1, 'textOnly')
    setPageOcrState(PATH, 2, 'error', '服务断开')
    setPageOcrState(PATH, 3, 'vector')

    const summary = summarizeOcrProgress(getOcrProgress(PATH))
    expect(summary.textOnly).toBe(1)
    expect(summary.error).toBe(1)
    expect(summary.vector).toBe(1)
    expect(summary.ready).toBe(1)
    expect(summary.settled).toBe(3)
  })

  it('每次写入 bump 版本；页数不变重复初始化不重置', () => {
    initOcrProgress(PATH, 2)
    const v1 = getOcrProgressVersion(PATH)
    initOcrProgress(PATH, 2)
    expect(getOcrProgressVersion(PATH)).toBe(v1)

    setPageOcrState(PATH, 1, 'queued')
    expect(getOcrProgressVersion(PATH)).toBe(v1 + 1)
  })

  it('文档卸载后写入被丢弃，不复活旧文档', () => {
    initOcrProgress(PATH, 2)
    disposeOcrProgress(PATH)
    setPageOcrState(PATH, 1, 'done')
    expect(getOcrProgress(PATH)).toBeUndefined()
  })
})
