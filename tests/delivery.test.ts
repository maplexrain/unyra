/**
 * Delivery record normalization and merging (agent/delivery).
 *
 * This data persists across sessions and directly drives UI rendering, so two things must be pinned down:
 * fall back to undefined on a bad shape (rather than stuffing a half object into components), and merge/dedupe multiple registrations in the same round.
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_DELIVERY_FILES,
  deliveryDiff,
  emptyDelivery,
  hasDelivery,
  mergeDelivery,
  normalizeDelivery,
} from '../src/agent/delivery'

describe('normalizeDelivery', () => {
  it('空值 / 非对象 / 两项都为空 → undefined', () => {
    expect(normalizeDelivery(null)).toBeUndefined()
    expect(normalizeDelivery('x')).toBeUndefined()
    expect(normalizeDelivery({})).toBeUndefined()
    expect(normalizeDelivery({ files: [], sources: [] })).toBeUndefined()
    expect(normalizeDelivery({ files: [{ path: '   ' }] })).toBeUndefined()
  })

  it('文件按路径去重，认不出的 action 落到 updated', () => {
    const d = normalizeDelivery({
      files: [
        { path: ' 微积分/极限 ', action: 'created', note: '新建' },
        { path: '微积分/极限', action: 'deleted' },
        { path: '大纲/函数', action: '乱写' },
      ],
    })
    expect(d?.files).toEqual([
      { path: '微积分/极限', action: 'created', note: '新建' },
      { path: '大纲/函数', action: 'updated' },
    ])
  })

  it('来源只收 http(s)，按 URL 去重，标题缺省用 URL', () => {
    const d = normalizeDelivery({
      sources: [
        { title: '规范', url: 'https://example.com/spec' },
        { title: '重复', url: 'https://example.com/spec' },
        { title: '不合法', url: 'file:///c:/x' },
        { title: '  ', url: 'http://example.com/a' },
      ],
    })
    expect(d?.sources).toEqual([
      { title: '规范', url: 'https://example.com/spec' },
      { title: 'http://example.com/a', url: 'http://example.com/a' },
    ])
  })

  it('超量截断（组件一行一条，不能无限长）', () => {
    const files = Array.from({ length: MAX_DELIVERY_FILES + 5 }, (_, i) => ({ path: 'f' + i }))
    expect(normalizeDelivery({ files })?.files).toHaveLength(MAX_DELIVERY_FILES)
  })

  it('保留 goalId 与 nodeId 避免同名指针混淆', () => {
    const d = normalizeDelivery({
      files: [{ path: 'HTTP', goalId: 'goal-1', nodeId: 'node-101' }],
    })
    expect(d?.files).toEqual([
      { path: 'HTTP', action: 'updated', goalId: 'goal-1', nodeId: 'node-101' },
    ])
  })
})

describe('mergeDelivery', () => {
  it('同一轮多次登记合并去重，后到的 note 不覆盖先到的', () => {
    const acc = emptyDelivery()
    mergeDelivery(acc, normalizeDelivery({ files: [{ path: 'a', note: '第一次' }] })!)
    mergeDelivery(
      acc,
      normalizeDelivery({
        files: [{ path: 'a', note: '第二次' }, { path: 'b', action: 'deleted' }],
        sources: [{ title: 'S', url: 'https://example.com/s' }],
      })!,
    )
    expect(acc.files).toEqual([
      { path: 'a', action: 'updated', note: '第一次' },
      { path: 'b', action: 'deleted' },
    ])
    expect(acc.sources).toHaveLength(1)
    expect(hasDelivery(acc)).toBe(true)
  })

  it('mergeDelivery 合并时可补充先前缺失的 goalId 与 nodeId', () => {
    const acc = emptyDelivery()
    mergeDelivery(acc, normalizeDelivery({ files: [{ path: 'HTTP' }] })!)
    mergeDelivery(acc, normalizeDelivery({ files: [{ path: 'HTTP', goalId: 'g1', nodeId: 'n1' }] })!)
    expect(acc.files).toEqual([
      { path: 'HTTP', action: 'updated', goalId: 'g1', nodeId: 'n1' },
    ])
  })

  it('空记录不算交付（组件不渲染）', () => {
    expect(hasDelivery(emptyDelivery())).toBe(false)
    expect(hasDelivery(undefined)).toBe(false)
  })
})

describe('deliveryDiff', () => {
  it('只返回新增路径与新增来源，不重放历史项', () => {
    const first = normalizeDelivery({
      files: [{ path: '高等数学', action: 'created' }],
      sources: [{ title: 'A', url: 'https://example.com/a' }],
    })!
    const merged = mergeDelivery(
      { files: [...first.files], sources: [...first.sources] },
      normalizeDelivery({
        files: [
          { path: '高等数学', action: 'created' },
          { path: '高等数学/函数', action: 'created' },
        ],
        sources: [
          { title: 'A', url: 'https://example.com/a' },
          { title: 'B', url: 'https://example.com/b' },
        ],
      })!,
    )

    expect(deliveryDiff(first, merged)).toEqual({
      files: [{ path: '高等数学/函数', action: 'created' }],
      sources: [{ title: 'B', url: 'https://example.com/b' }],
    })
  })

  it('同一路径的字段变化算 diff，完全没变则为空', () => {
    const before = normalizeDelivery({ files: [{ path: 'a' }] })!
    const same = mergeDelivery({ files: [...before.files], sources: [] }, normalizeDelivery({ files: [{ path: 'a' }] })!)
    expect(hasDelivery(deliveryDiff(before, same))).toBe(false)

    const enriched = mergeDelivery(
      { files: [...before.files], sources: [] },
      normalizeDelivery({ files: [{ path: 'a', nodeId: 'n1' }] })!,
    )
    expect(deliveryDiff(before, enriched).files).toEqual([{ path: 'a', action: 'updated', nodeId: 'n1' }])
  })
})
