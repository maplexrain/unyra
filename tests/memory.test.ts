/**
 * 记忆的单元用例（见 learn/memory）。
 *
 * 钉的是这次重构的几条规矩：
 * 1. 三条作用域：public 所有 agent 共享；long 属于单个 agent、跨目标；work 属于单个 agent、单目标；
 * 2. 个人记忆按 agentId 隔离，role 与 work 各有自己的记忆，不串味；
 * 3. 公共 / 长期记忆不能随手删（api 层要 { confirm: true }），工作记忆可以；
 * 4. 一条记忆的身份是 uuid，update 只改给了的字段；
 * 5. 旧数据（{ long, work } 与 minds）能折进新形状，一条都不丢。
 */
import { describe, expect, it } from 'vitest'

import { emptyLearnStore } from '../src/learn/store/empty'
import {
  DEFAULT_MEMORY_AGENT,
  MEMORY_CONTENT_MAX,
  MEMORY_KEYS_MAX,
  MEMORY_TITLE_MAX,
  MEMORY_WORK_MAX,
  clearWorkMemories,
  createMemory,
  createMemoryOps,
  deleteMemory,
  findMemory,
  longMemories,
  memoriesOf,
  normalizeKeys,
  normalizeMemoryStore,
  normalizeTitle,
  publicMemories,
  updateMemory,
  workMemories,
} from '../src/learn/memory'
import type { LearnStore } from '../src/learn/types'

const store = (): LearnStore => emptyLearnStore()

const withWork = (content = '本轮进度：讲完夹逼定理', goalId = 'g1', agentId = DEFAULT_MEMORY_AGENT): LearnStore =>
  createMemory(store(), { type: 'work', agentId, goalId, title: '进度', content })

const withLong = (content = '用户习惯凌晨学习', title = '作息', agentId = DEFAULT_MEMORY_AGENT): LearnStore =>
  createMemory(store(), { type: 'long', agentId, title, content })

const withPublic = (content = '用户在准备考研数学'): LearnStore =>
  createMemory(store(), { type: 'public', content })

describe('新建', () => {
  it('工作记忆落在 agent + 目标下，长期记忆落在 agent 的 long；字段齐全', () => {
    const s1 = withWork()
    expect(workMemories(s1, 'g1')).toHaveLength(1)
    expect(workMemories(s1, 'g2')).toHaveLength(0)
    expect(workMemories(s1, 'g1', 'researcher')).toHaveLength(0)
    const work = workMemories(s1, 'g1')[0]
    expect(work.type).toBe('work')
    expect(work.uuid).toBeTruthy()
    expect(work.keys).toEqual([])
    expect(work.title).toBe('进度')
    expect(work.createAt).toBe(work.updateAt)

    const s2 = withLong()
    expect(longMemories(s2)).toHaveLength(1)
    expect(longMemories(s2, 'researcher')).toHaveLength(0)
    expect(longMemories(s2)[0].type).toBe('long')
  })

  it('公共记忆不归任何 agent，所有 agent 都读得到', () => {
    const s = withPublic()
    expect(publicMemories(s)).toHaveLength(1)
    expect(publicMemories(s)[0].type).toBe('public')
    expect(longMemories(s, 'researcher')).toHaveLength(0)
  })

  it('正文为空不写；个人记忆没有 agent 也不写；工作记忆没有目标不写', () => {
    const base = store()
    expect(createMemory(base, { type: 'work', agentId: 'tutor', goalId: 'g1', content: '   ' })).toBe(base)
    expect(createMemory(base, { type: 'long', agentId: '', content: '有内容' })).toBe(base)
    expect(createMemory(base, { type: 'work', agentId: 'tutor', goalId: null, content: '有内容' })).toBe(base)
  })

  it('标题缺省取正文首行；关键词去空去重并限量', () => {
    const s = createMemory(store(), { type: 'long', agentId: 'tutor', content: '第一行标题\n第二行细节' })
    expect(longMemories(s)[0].title).toBe('第一行标题')

    const keys = normalizeKeys('a, b，a、 、c')
    expect(keys).toEqual(['a', 'b', 'c'])
    const many = normalizeKeys(Array.from({ length: MEMORY_KEYS_MAX + 5 }, (_, i) => 'k' + i))
    expect(many).toHaveLength(MEMORY_KEYS_MAX)
  })

  it('正文与标题按上限截断', () => {
    const long = 'x'.repeat(MEMORY_CONTENT_MAX + 100)
    const s = createMemory(store(), { type: 'long', agentId: 'tutor', content: long })
    expect(longMemories(s)[0].content).toHaveLength(MEMORY_CONTENT_MAX)
    expect(normalizeTitle('y'.repeat(500), '正文')).toHaveLength(MEMORY_TITLE_MAX)
  })

  it('一个 agent 在一个目标的工作记忆超过上限时挤掉最旧的', () => {
    let s = store()
    for (let i = 0; i < MEMORY_WORK_MAX + 3; i++) {
      s = createMemory(s, { type: 'work', agentId: 'tutor', goalId: 'g1', content: '第 ' + i + ' 条' })
    }
    expect(workMemories(s, 'g1')).toHaveLength(MEMORY_WORK_MAX)
    expect(workMemories(s, 'g1')[0].content).toBe('第 ' + (MEMORY_WORK_MAX + 2) + ' 条')
  })
})

describe('更新', () => {
  it('只改给了的字段，身份与创建时间不动，更新时间前进', () => {
    const s = withWork()
    const before = workMemories(s, 'g1')[0]
    const after = workMemories(updateMemory(s, before.uuid, { content: '改过的正文' }), 'g1')[0]
    expect(after.uuid).toBe(before.uuid)
    expect(after.createAt).toBe(before.createAt)
    expect(after.content).toBe('改过的正文')
    expect(after.title).toBe('进度')
    expect(after.updateAt).toBeGreaterThanOrEqual(before.updateAt)
  })

  it('改 type 等于搬家：工作 → 长期之后原目标里就没有它了', () => {
    const s = withWork()
    const uuid = workMemories(s, 'g1')[0].uuid
    const moved = updateMemory(s, uuid, { type: 'long' })
    expect(workMemories(moved, 'g1')).toHaveLength(0)
    expect(longMemories(moved).map((m) => m.uuid)).toEqual([uuid])
  })

  it('个人记忆可以指定搬到另一个 agent，不会留在原 agent 名下', () => {
    const s = withLong('交给研究员')
    const uuid = longMemories(s)[0].uuid
    const moved = updateMemory(s, uuid, { agentId: 'researcher' })
    expect(longMemories(moved, 'tutor')).toHaveLength(0)
    expect(longMemories(moved, 'researcher').map((m) => m.uuid)).toEqual([uuid])
  })

  it('正文改成空串不接受（保留原样）', () => {
    const s = withWork()
    const uuid = workMemories(s, 'g1')[0].uuid
    expect(updateMemory(s, uuid, { content: '  ' })).toBe(s)
  })

  it('uuid 对不上时原样返回', () => {
    const s = withWork()
    expect(updateMemory(s, 'nope', { content: 'x' })).toBe(s)
  })
})

describe('删除与清空', () => {
  it('按 uuid 删除；清空只清工作记忆，且默认清所有 agent', () => {
    let s = withLong()
    s = createMemory(s, { type: 'work', agentId: 'tutor', goalId: 'g1', content: '导师的工作' })
    s = createMemory(s, { type: 'work', agentId: 'researcher', goalId: 'g1', content: '研究员的工作' })
    const uuid = workMemories(s, 'g1', 'tutor')[0].uuid
    s = deleteMemory(s, uuid)
    expect(workMemories(s, 'g1', 'tutor')).toHaveLength(0)
    expect(workMemories(s, 'g1', 'researcher')).toHaveLength(1)
    expect(longMemories(s)).toHaveLength(1)

    s = clearWorkMemories(s, 'g1')
    expect(workMemories(s, 'g1', 'tutor')).toHaveLength(0)
    expect(workMemories(s, 'g1', 'researcher')).toHaveLength(0)
    expect(longMemories(s)).toHaveLength(1)
  })

  it('给 agentId 的清空只清那一个 agent 的工作记忆', () => {
    let s = createMemory(store(), { type: 'work', agentId: 'tutor', goalId: 'g1', content: '导师的' })
    s = createMemory(s, { type: 'work', agentId: 'researcher', goalId: 'g1', content: '研究员的' })
    s = clearWorkMemories(s, 'g1', 'tutor')
    expect(workMemories(s, 'g1', 'tutor')).toHaveLength(0)
    expect(workMemories(s, 'g1', 'researcher')).toHaveLength(1)
  })

  it('findMemory 能认出记忆属于哪个 agent 与目标', () => {
    const s = withWork(undefined, 'g1', 'researcher')
    const uuid = workMemories(s, 'g1', 'researcher')[0].uuid
    expect(findMemory(s, uuid)).toMatchObject({ agentId: 'researcher', goalId: 'g1' })

    const shared = withPublic()
    expect(findMemory(shared, publicMemories(shared)[0].uuid)).toMatchObject({ agentId: null, goalId: null })

    const personalLong = withLong()
    expect(findMemory(personalLong, longMemories(personalLong)[0].uuid)).toMatchObject({
      agentId: 'tutor',
      goalId: null,
    })
  })
})

describe('沙箱那一组（api.memory）', () => {
  const opsOf = (initial: LearnStore, goalId = 'g1', agentId = DEFAULT_MEMORY_AGENT) => {
    let s = initial
    const ops = createMemoryOps({
      getLatest: () => s,
      set: (n) => {
        s = n
      },
      goalId: () => goalId,
      agentId: () => agentId,
    })
    return { ops, get: () => s }
  }

  it('list 只回公共 + 本 agent 的长期 + 本 agent 当前目标的工作记忆', () => {
    let s = withPublic()
    s = createMemory(s, { type: 'work', agentId: 'tutor', goalId: 'g1', content: '本目标' })
    s = createMemory(s, { type: 'work', agentId: 'tutor', goalId: 'g2', content: '别的目标' })
    s = createMemory(s, { type: 'work', agentId: 'researcher', goalId: 'g1', content: '别的 agent' })
    s = createMemory(s, { type: 'long', agentId: 'researcher', content: '别人的长期' })
    const { ops } = opsOf(s)
    const out = ops.list() as {
      count: number
      public: number
      long: number
      work: number
      agentId: string
      items: Array<{ title: string }>
    }
    expect(out.count).toBe(2)
    expect(out.public).toBe(1)
    expect(out.long).toBe(0)
    expect(out.work).toBe(1)
    expect(out.agentId).toBe('tutor')
    expect(out.items.map((x) => x.title)).not.toContain('别的目标')
    expect(out.items.map((x) => x.title)).not.toContain('别的 agent')
    expect(out.items.map((x) => x.title)).not.toContain('别人的长期')
  })

  it('get：别的 agent / 别的目标的工作记忆按「没有」处理；公共与本 agent 长期可读', () => {
    let s = createMemory(store(), { type: 'work', agentId: 'researcher', goalId: 'g1', content: '别人的' })
    s = createMemory(s, { type: 'long', agentId: 'tutor', content: '自己的', title: '自己' })
    s = createMemory(s, { type: 'public', content: '共同的' })
    const { ops } = opsOf(s, 'g1', 'tutor')
    const other = workMemories(s, 'g1', 'researcher')[0]
    expect(ops.get(other.uuid)).toMatchObject({ error: expect.stringContaining('没有这条记忆') })
    const shared = longMemories(s, 'tutor')[0]
    expect(ops.get(shared.uuid)).toMatchObject({ uuid: shared.uuid, content: '自己的' })
    const pub = publicMemories(s)[0]
    expect(ops.get(pub.uuid)).toMatchObject({ uuid: pub.uuid, content: '共同的' })
  })

  it('create 省略 type 按 work；工作记忆记在当前 agent + 当前目标下', () => {
    const { ops, get } = opsOf(store(), 'g9', 'researcher')
    expect(ops.create({ title: '进度', content: '讲到第三课' })).toMatchObject({
      ok: true,
      type: 'work',
      agentId: 'researcher',
    })
    expect(workMemories(get(), 'g9', 'researcher')).toHaveLength(1)
    expect(workMemories(get(), 'g9', 'tutor')).toHaveLength(0)
  })

  it('create 可以显式写公共记忆与个人长期记忆', () => {
    const { ops, get } = opsOf(store(), 'g1', 'researcher')
    expect(ops.create({ type: 'public', content: '公共事实' })).toMatchObject({ ok: true, type: 'public' })
    expect(ops.create({ type: 'long', content: '研究员自己的长期' })).toMatchObject({
      ok: true,
      type: 'long',
      agentId: 'researcher',
    })
    expect(publicMemories(get())).toHaveLength(1)
    expect(longMemories(get(), 'researcher')).toHaveLength(1)
    expect(longMemories(get(), 'tutor')).toHaveLength(0)
  })

  it('公共 / 长期记忆不能随手删：没有 confirm 就回说明，给了才真删', () => {
    const s = withPublic()
    const pub = publicMemories(s)[0]
    const { ops, get } = opsOf(s)
    const first = ops.remove(pub.uuid) as { error?: string }
    expect(first.error).toContain('confirm: true')
    expect(publicMemories(get())).toHaveLength(1)
    expect(ops.remove(pub.uuid, { confirm: true })).toMatchObject({ ok: true, type: 'public' })
    expect(publicMemories(get())).toHaveLength(0)
  })

  it('长期记忆也走二次确认；工作记忆可以直接删', () => {
    const { ops, get } = opsOf(withLong())
    const uuid = longMemories(get())[0].uuid
    expect((ops.remove(uuid) as { error?: string }).error).toContain('confirm: true')
    expect(ops.remove(uuid, { confirm: true })).toMatchObject({ ok: true, type: 'long' })

    let s = withWork()
    s = createMemory(s, { type: 'work', agentId: 'tutor', goalId: 'g1', content: '工作一条' })
    const workOps = opsOf(s)
    const workUuid = workMemories(s, 'g1')[0].uuid
    expect(workOps.ops.remove(workUuid)).toMatchObject({ ok: true, type: 'work' })
    // 删的是新建的那一条，前面 withWork() 留下的还在
    expect(workMemories(workOps.get(), 'g1')).toHaveLength(1)
    expect(workMemories(workOps.get(), 'g1')[0].uuid).not.toBe(workUuid)
  })

  it('update / remove 改不到别的 agent 或别的目标的条目', () => {
    let s = createMemory(store(), { type: 'work', agentId: 'researcher', goalId: 'g2', content: '别人的' })
    const other = workMemories(s, 'g2', 'researcher')[0].uuid
    const { ops, get } = opsOf(s, 'g1', 'tutor')
    expect(ops.update(other, { content: '篡改' })).toMatchObject({ error: expect.any(String) })
    expect(workMemories(get(), 'g2', 'researcher')[0].content).toBe('别人的')
    expect(ops.remove(other)).toMatchObject({ error: expect.any(String) })
    expect(workMemories(get(), 'g2', 'researcher')[0].content).toBe('别人的')
  })
})

describe('归一化（读盘 / 迁移）', () => {
  it('上一版的 minds 折成导师的个人工作记忆：key → 关键词，text → 正文', () => {
    const m = normalizeMemoryStore(
      undefined,
      {
        g1: [{ id: 'old-1', key: '学习偏好', text: '喜欢先看例子再看定义', createdAt: 1, updatedAt: 2 }],
      },
      new Set(['g1']),
    )
    expect(m.personal.tutor?.work.g1).toHaveLength(1)
    expect(m.personal.tutor?.work.g1[0]).toMatchObject({
      uuid: 'old-1',
      type: 'work',
      title: '学习偏好',
      keys: ['学习偏好'],
      content: '喜欢先看例子再看定义',
      createAt: 1,
      updateAt: 2,
    })
    expect(m.public).toEqual([])
    expect(m.personal.tutor?.long).toEqual([])
  })

  it('旧的全局 long 归到公共记忆；旧的 work 归到导师个人工作记忆', () => {
    const m = normalizeMemoryStore(
      {
        long: [{ uuid: 'l1', type: 'long', content: '全局长期', updateAt: 10 }],
        work: { g1: [{ uuid: 'w1', type: 'work', content: '目标工作' }] },
      },
      undefined,
      new Set(['g1']),
    )
    expect(m.public.map((x) => x.uuid)).toEqual(['l1'])
    expect(m.personal.tutor?.work.g1.map((x) => x.uuid)).toEqual(['w1'])
    expect(m.personal.tutor?.long).toEqual([])
  })

  it('目标没了的工作记忆跟着丢（与 resources / methods 同一条纪律）', () => {
    const m = normalizeMemoryStore(
      { work: { gone: [{ uuid: 'a', content: 'x' }] } },
      undefined,
      new Set(['g1']),
    )
    expect(m.personal.tutor?.work ?? {}).toEqual({})
  })

  it('新形状保留多个 agent 的长期与工作记忆，重复 uuid 只留第一条', () => {
    const m = normalizeMemoryStore(
      {
        public: [{ uuid: 'p', content: '公共' }],
        personal: {
          tutor: {
            long: [
              { uuid: 'x', type: 'long', content: '第一条', updateAt: 10 },
              { uuid: 'x', type: 'long', content: '重复', updateAt: 20 },
            ],
            work: { g1: [{ uuid: 'w', type: 'work', content: '工作' }] },
          },
          researcher: { long: [{ uuid: 'r', type: 'long', content: '研究员的' }] },
        },
      },
      undefined,
      new Set(['g1']),
    )
    expect(m.public).toHaveLength(1)
    expect(m.personal.tutor?.long).toHaveLength(1)
    expect(m.personal.tutor?.long[0].content).toBe('第一条')
    expect(m.personal.tutor?.work.g1).toHaveLength(1)
    expect(m.personal.researcher?.long[0].content).toBe('研究员的')
  })

  it('没有正文 / 没有 uuid 的条目丢掉；type 认不出时按所在清单兜底', () => {
    const m = normalizeMemoryStore(
      { public: [{ uuid: 'a', content: '' }, { content: '没 uuid' }, { uuid: 'b', content: '好的' }] },
      undefined,
      new Set(),
    )
    expect(m.public.map((x) => x.uuid)).toEqual(['b'])
    expect(m.public[0].type).toBe('public')
  })
})

describe('可见范围（列表页用）', () => {
  it('memoriesOf 按类型取：work 必须给目标，public 不挑 agent', () => {
    let s = withPublic()
    s = createMemory(s, { type: 'long', agentId: 'tutor', content: '导师长期' })
    s = createMemory(s, { type: 'work', agentId: 'tutor', goalId: 'g1', content: '本目标' })
    expect(memoriesOf(s, 'public')).toHaveLength(1)
    expect(memoriesOf(s, 'long')).toHaveLength(1)
    expect(memoriesOf(s, 'long', null, 'researcher')).toHaveLength(0)
    expect(memoriesOf(s, 'work', 'g1')).toHaveLength(1)
    expect(memoriesOf(s, 'work', null)).toEqual([])
  })
})
