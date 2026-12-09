import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  binaryDirtySnapshot,
  isBinaryDocDirty,
  markBinaryDocDirty,
  registerBinaryDoc,
  saveBinaryDoc,
  subscribeBinaryDirty,
  unregisterBinaryDoc,
} from '../src/learn/binaryDocs'

const TABS = ['t1', 't2', 't3']

describe('binaryDocs', () => {
  beforeEach(() => {
    for (const id of TABS) unregisterBinaryDoc(id)
  })

  it('标记脏后快照包含页签，且引用稳定', () => {
    expect(binaryDirtySnapshot()).toEqual([])
    markBinaryDocDirty('t1', true)
    const first = binaryDirtySnapshot()
    expect(first).toEqual(['t1'])
    expect(isBinaryDocDirty('t1')).toBe(true)
    expect(binaryDirtySnapshot()).toBe(first)
  })

  it('重复标记同一个页签不会重复通知', () => {
    const listener = vi.fn()
    subscribeBinaryDirty(listener)
    markBinaryDocDirty('t1', true)
    markBinaryDocDirty('t1', true)
    expect(listener).toHaveBeenCalledTimes(1)
    markBinaryDocDirty('t1', false)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('注销会同时清掉保存函数和脏标记', async () => {
    const save = vi.fn(async () => true)
    registerBinaryDoc('t1', save)
    markBinaryDocDirty('t1', true)
    expect(await saveBinaryDoc('t1')).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)

    unregisterBinaryDoc('t1')
    expect(isBinaryDocDirty('t1')).toBe(false)
    expect(await saveBinaryDoc('t1')).toBe(false)
  })

  it('没有登记保存函数或保存抛错时返回 false', async () => {
    expect(await saveBinaryDoc('t2')).toBe(false)
    registerBinaryDoc('t2', async () => {
      throw new Error('boom')
    })
    expect(await saveBinaryDoc('t2')).toBe(false)
  })

  it('保存函数返回 false 会原样传给关闭流程', async () => {
    registerBinaryDoc('t3', async () => false)
    expect(await saveBinaryDoc('t3')).toBe(false)
  })
})
