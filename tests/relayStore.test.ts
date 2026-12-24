import { describe, expect, it } from 'vitest'
import {
  RELAY_DATA_MAX_CHARS,
  RELAY_LOG_LIMIT,
  RELAY_RECORD_LIMIT,
  RELAY_SNAPSHOT_MAX_CHARS,
  RelayBookVars,
  RelayError,
  mergeRelayStores,
  normalizeRelayBook,
  normalizeRelayStore,
  pruneRelayToGoals,
  relayBookOf,
  relayTagsOf,
  withRelayBook,
} from '../src/lib/relayStore'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { RelayBook, RelayStore } from '../src/learn/types'

const codeOf = (fn: () => unknown): string => {
  try {
    fn()
    return 'NO_THROW'
  } catch (err) {
    return err instanceof RelayError ? err.code : 'NOT_RELAY_ERROR'
  }
}

function makeBook(opts?: { book?: RelayBook; now?: () => number; actor?: { kind: 'role' | 'work' | 'host' | 'user'; id: string } }) {
  let t = 1_000
  const writes: RelayBook[] = []
  const book = new RelayBookVars({
    goalId: 'g1',
    records: opts?.book,
    actor: opts?.actor ?? { kind: 'work', id: 'w1', name: '做题' },
    now: opts?.now ?? (() => (t += 1_000)),
    newId: (() => {
      let n = 0
      return () => `log-${++n}`
    })(),
    onChange: (next) => writes.push(next),
  })
  return { book, writes }
}

describe('数据中转站（relay）存储层', () => {
  it('put 建立对象结构：name / description / tags / data / logs', () => {
    const { book } = makeBook()
    const { record, created, chars } = book.put({
      name: 'search.limits',
      description: '极限章节的检索结果',
      tags: ['research', 'limits'],
      data: [{ title: 'a' }],
    })
    expect(created).toBe(true)
    expect(chars).toBe(JSON.stringify([{ title: 'a' }]).length)
    expect(record).toMatchObject({
      name: 'search.limits',
      description: '极限章节的检索结果',
      tags: ['research', 'limits'],
      revision: 1,
    })
    expect(record.data).toEqual([{ title: 'a' }])
    expect(record.logs).toHaveLength(1)
    expect(record.logs[0]).toMatchObject({ op: 'create', fields: ['data', 'description', 'tags'], actor: { kind: 'work', id: 'w1' } })
    // 写入那条日志带快照，快照里能看出写了什么
    expect(record.logs[0].snapshot?.values).toMatchObject({ data: [{ title: 'a' }], description: '极限章节的检索结果' })
  })

  it('put 覆盖时省略 description / tags 会沿用旧值，revision 递增，日志记 update', () => {
    const { book } = makeBook()
    book.put({ name: 'k', description: '旧描述', tags: ['a'], data: 1 })
    const { record, created } = book.put({ name: 'k', data: 2 })
    expect(created).toBe(false)
    expect(record.description).toBe('旧描述')
    expect(record.tags).toEqual(['a'])
    expect(record.revision).toBe(2)
    expect(record.logs.map((l) => l.op)).toEqual(['create', 'update'])
  })

  it('update 只写真的变了的字段；无变化不落盘、不记日志', () => {
    const { book, writes } = makeBook()
    book.put({ name: 'k', description: 'd', tags: ['a'], data: { v: 1 } })
    const before = writes.length
    const noop = book.update({ name: 'k', description: 'd', tags: ['a'], data: { v: 1 } })
    expect(noop.changed).toEqual([])
    expect(writes.length).toBe(before)
    const patch = book.update({ name: 'k', description: 'd2' })
    expect(patch.changed).toEqual(['description'])
    expect(patch.record.data).toEqual({ v: 1 })
    expect(patch.record.revision).toBe(2)
    expect(patch.record.logs.at(-1)?.fields).toEqual(['description'])
  })

  it('update 不存在的条目给 RELAY_NOT_FOUND（要新建请用 put）', () => {
    const { book } = makeBook()
    expect(codeOf(() => book.update({ name: 'ghost', data: 1 }))).toBe('RELAY_NOT_FOUND')
  })

  it('读也记日志，但同一操作者短时间内重复读同一批字段只合并计数', () => {
    const { book, writes } = makeBook()
    book.put({ name: 'k', data: 'x' })
    const afterPut = writes.length
    book.get('k')
    expect(writes.length).toBe(afterPut + 1)
    expect(book.peek('k')?.logs.at(-1)?.op).toBe('read')
    book.get('k')
    expect(writes.length).toBe(afterPut + 1)
    expect(book.peek('k')?.logs.filter((l) => l.op === 'read')).toHaveLength(1)
    // 只看不读（peek）不记日志
    const beforePeek = book.peek('k')?.logs.length
    book.peek('k')
    expect(book.peek('k')?.logs.length).toBe(beforePeek)
  })

  it('换一个操作者读同一字段会新增一条读日志', () => {
    let latest: RelayBook = {}
    const a = new RelayBookVars({
      goalId: 'g1',
      records: {},
      actor: { kind: 'role', id: 'tutor' },
      now: () => 10_000,
      onChange: (next) => {
        latest = next
      },
    })
    a.put({ name: 'k', data: 'x' })
    a.get('k')
    const b = new RelayBookVars({ goalId: 'g1', records: latest, actor: { kind: 'work', id: 'w9' }, now: () => 11_000 })
    b.get('k')
    expect(b.peek('k')?.logs.filter((l) => l.op === 'read')).toHaveLength(2)
  })

  it('大 payload 的快照只留长度，不复制整份数据', () => {
    const { book } = makeBook()
    const big = 'x'.repeat(RELAY_SNAPSHOT_MAX_CHARS + 10)
    const { record } = book.put({ name: 'big', data: big })
    expect(record.logs.at(-1)?.snapshot).toMatchObject({ truncated: true })
    expect(record.logs.at(-1)?.snapshot?.values).toEqual({})
    expect(record.logs.at(-1)?.snapshot?.chars).toBeGreaterThan(RELAY_SNAPSHOT_MAX_CHARS)
  })

  it('上限：data 太大 / description 太长 / tags 太多 / name 空或含换行都按错误码驳回', () => {
    const { book } = makeBook()
    expect(codeOf(() => book.put({ name: 'k', data: 'x'.repeat(RELAY_DATA_MAX_CHARS + 1) }))).toBe('RELAY_DATA_TOO_LARGE')
    expect(codeOf(() => book.put({ name: 'k', data: 1, description: 'x'.repeat(2_001) }))).toBe('RELAY_DESCRIPTION_TOO_LONG')
    expect(codeOf(() => book.put({ name: 'k', data: 1, tags: Array.from({ length: 9 }, (_, i) => `t${i}`) }))).toBe('RELAY_TAGS_TOO_MANY')
    expect(codeOf(() => book.put({ name: '', data: 1 }))).toBe('RELAY_NAME_REQUIRED')
    expect(codeOf(() => book.put({ name: 'a\nb', data: 1 }))).toBe('RELAY_NAME_INVALID')
    expect(codeOf(() => book.put({ name: 'k', data: () => 1 }))).toBe('RELAY_DATA_NOT_SERIALIZABLE')
    expect(book.names()).toEqual([])
  })

  it('单目标条目上限：满了要报 RELAY_FULL，覆盖已有条目不受影响', () => {
    const { book } = makeBook()
    for (let i = 0; i < RELAY_RECORD_LIMIT; i += 1) book.put({ name: `k${i}`, data: i })
    expect(codeOf(() => book.put({ name: 'overflow', data: 1 }))).toBe('RELAY_FULL')
    expect(() => book.put({ name: 'k0', data: 999 })).not.toThrow()
  })

  it('日志是环形：超过上限只留最新 30 条', () => {
    const { book } = makeBook()
    book.put({ name: 'k', data: 0 })
    for (let i = 1; i <= RELAY_LOG_LIMIT + 5; i += 1) book.update({ name: 'k', data: i })
    const logs = book.peek('k')!.logs
    expect(logs).toHaveLength(RELAY_LOG_LIMIT)
    expect(logs.at(-1)?.fields).toEqual(['data'])
    expect(book.logs('k', 5)).toHaveLength(5)
    expect(book.logs('ghost')).toBeUndefined()
  })

  it('list 只回元数据、支持 tag / q 过滤、limit 封顶；data 不回来', () => {
    const { book } = makeBook()
    book.put({ name: 'a.limits', description: '极限', tags: ['research'], data: { big: 'x'.repeat(50) } })
    book.put({ name: 'b.integral', description: '积分', tags: ['outline'], data: 'y' })
    const items = book.list()
    expect(items).toHaveLength(2)
    expect(items[0]).not.toHaveProperty('data')
    expect(book.list({ tag: 'research' }).map((i) => i.name)).toEqual(['a.limits'])
    expect(book.list({ q: '积分' }).map((i) => i.name)).toEqual(['b.integral'])
    expect(book.list({ limit: 1 })).toHaveLength(1)
    expect(book.list({ limit: 999 })).toHaveLength(2)
  })

  it('remove 删除条目，重复删除返回 false', () => {
    const { book } = makeBook()
    book.put({ name: 'k', data: 1 })
    expect(book.remove('k')).toBe(true)
    expect(book.has('k')).toBe(false)
    expect(book.remove('k')).toBe(false)
  })
})

describe('数据中转站：目标级隔离与持久化回环', () => {
  it('读写按目标分开：一个目标的 book 不会串到另一个目标', () => {
    let store = emptyLearnStore()
    store = withRelayBook(store, 'g1', { k: { name: 'k', description: '', tags: [], data: 'one', createdAt: 1, updatedAt: 1, revision: 1, logs: [] } })
    store = withRelayBook(store, 'g2', { k: { name: 'k', description: '', tags: [], data: 'two', createdAt: 2, updatedAt: 2, revision: 1, logs: [] } })
    expect(relayBookOf(store, 'g1').k.data).toBe('one')
    expect(relayBookOf(store, 'g2').k.data).toBe('two')
    expect(relayBookOf(store, 'g3')).toEqual({})
    // 写空表把目标键删掉，store 不留下空壳
    store = withRelayBook(store, 'g1', {})
    expect(store.relay?.g1).toBeUndefined()
  })

  it('剪枝只保留现存目标的表', () => {
    const relay: RelayStore = {
      g1: { k: { name: 'k', description: '', tags: [], data: 1, createdAt: 1, updatedAt: 1, revision: 1, logs: [] } },
      gone: { k: { name: 'k', description: '', tags: [], data: 2, createdAt: 1, updatedAt: 1, revision: 1, logs: [] } },
    }
    expect(Object.keys(pruneRelayToGoals(relay, new Set(['g1'])))).toEqual(['g1'])
  })

  it('合并导入：同目标同 name 以导入包为准', () => {
    const mk = (data: number): RelayBook => ({
      k: { name: 'k', description: '', tags: [], data, createdAt: 1, updatedAt: 1, revision: 1, logs: [] },
    })
    const merged = mergeRelayStores({ g1: mk(1) }, { g1: mk(2), g2: mk(3) }, new Set(['g1']))
    expect(Object.keys(merged)).toEqual(['g1'])
    expect(merged.g1.k.data).toBe(2)
  })

  it('磁盘回环：坏记录整条丢弃，好记录保留且日志截到上限', () => {
    const logs = Array.from({ length: RELAY_LOG_LIMIT + 5 }, (_, i) => ({
      id: `l${i}`,
      at: i,
      op: 'update' as const,
      actor: { kind: 'work' as const, id: 'w1' },
      fields: ['data' as const],
    }))
    const book = normalizeRelayBook({
      good: { name: 'good', description: 'd', tags: ['a', 7], data: { ok: 1 }, createdAt: 1, updatedAt: 2, revision: 3, logs },
      bad: 'not an object',
      '  ': { name: 'x', data: 1 },
    })
    expect(Object.keys(book)).toEqual(['good'])
    expect(book.good.tags).toEqual(['a'])
    expect(book.good.revision).toBe(3)
    expect(book.good.logs).toHaveLength(RELAY_LOG_LIMIT)
    // 非法 revision 归零而不是 NaN
    const zero = normalizeRelayBook({ k: { data: 1, revision: 'x', logs: [] } })
    expect(zero.k.revision).toBe(0)
    expect(normalizeRelayStore({ g1: book, empty: {} })).toEqual({ g1: book })
  })

  it('relayTagsOf 按出现次数排序', () => {
    const tags = relayTagsOf({
      a: { name: 'a', description: '', tags: ['x', 'y'], data: 1, createdAt: 1, updatedAt: 1, revision: 1, logs: [] },
      b: { name: 'b', description: '', tags: ['y'], data: 1, createdAt: 1, updatedAt: 1, revision: 1, logs: [] },
    })
    expect(tags).toEqual(['y', 'x'])
  })
})