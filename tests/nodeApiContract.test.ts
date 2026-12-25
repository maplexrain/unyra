import { describe, expect, it } from 'vitest'
import { buildApi } from '../src/agent/sandbox/api'
import { emptyLearnStore } from '../src/learn/store/empty'
import { createV4NodeHost } from '../src/learn/v4/nodeHost'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import type { LearnStore } from '../src/learn/types'

function goalStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    activeGoalId: 'g1',
    goals: [{ id: 'g1', title: '微积分', question: '微积分', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
  }
}

function makeApi(initial: LearnStore) {
  let store = initial
  const host = createV4NodeHost({
    getLatest: () => store,
    set: (next) => {
      store = next
    },
    goalId: () => 'g1',
  })
  const { api } = buildApi({ nodes: host } as unknown as SandboxOptions, [])
  return { node: api.node as any, store: () => store }
}

describe('node 通道契约', () => {
  it('list 回目标信息与 doc 正文摘要；显式错 goalId 回错误而不是空数组', () => {
    const { node } = makeApi(goalStore())
    const created = node.create({ kind: 'doc', title: '极限', data: { teaching: 'ε-δ 语言' } })
    expect(created.ok).toBe(true)
    expect(created).toMatchObject({ placement: 'goal-top-level', parentIds: [], detached: true })

    const list = node.list()
    expect(list).toMatchObject({
      ok: true,
      goalId: 'g1',
      goalTitle: '微积分',
      rootNodeId: null,
      rootPolicy: expect.stringContaining('no auto root'),
      count: 1,
    })
    expect(list.nodes[0]).toMatchObject({ teachingLength: 6, hasTeaching: true })

    const empty = node.create({ kind: 'doc', title: '空文档' })
    expect(empty.ok).toBe(true)
    const second = node.list().nodes.find((n: any) => n.id === empty.id)
    expect(second).toMatchObject({ teachingLength: 0, hasTeaching: false })

    const wrong = node.list({ goalId: 'nope' })
    expect(wrong.ok).toBe(false)
    expect(wrong.error).toContain('Goal nope does not exist')
  })

  it('get 回扁平对象、path 标题数组，正文在 data.teaching', () => {
    const { node } = makeApi(goalStore())
    const parent = node.create({ kind: 'doc', title: '第一章' })
    const child = node.create({ kind: 'doc', title: '极限', parentId: parent.id, data: { teaching: '正文' } })

    const view = node.get(child.id)
    expect(view.ok).toBe(true)
    expect(view.data.teaching).toBe('正文')
    expect(view.node).toBeUndefined()
    expect(view.isGoalRoot).toBe(false)
    expect(view.path).toEqual(['微积分', '第一章', '极限'])
    expect(view.parents[0]).toMatchObject({ id: parent.id, title: '第一章' })
  })

  it('create 会把裸组件 / 公式定界符提醒放进 warnings 与 diagnostics，但不阻断', () => {
    const { node } = makeApi(goalStore())
    const created = node.create({
      kind: 'doc',
      title: '提示',
      data: { teaching: '<Notice type="warn">裸标签</Notice>\n\n公式 \\(x\\)' },
    })
    expect(created.ok).toBe(true)
    expect(created.warnings.join('\n')).toContain('is not wrapped in a ```component fence')
    expect(created.diagnostics).toEqual(created.warnings)
  })

  it('update 同样会给正文体检提醒', () => {
    const { node } = makeApi(goalStore())
    const created = node.create({ kind: 'doc', title: '提示' })
    const updated = node.update(created.id, { data: { teaching: '<Quiz><div #question>题</div></Quiz>' } })
    expect(updated.ok).toBe(true)
    expect(updated.warnings.join('\n')).toContain('<Quiz>')
  })

  it('edit 支持 replace / edits / range / append，命中多处默认拒绝', () => {
    const { node, store } = makeApi(goalStore())
    const created = node.create({ kind: 'doc', title: '极限', data: { teaching: 'AAA BBB AAA' } })
    const teachingOf = (id: string) => (store().nodes[id].data as { teaching: string }).teaching

    const replace = node.edit(created.id, { replace: { find: 'BBB', with: 'CCC' } })
    expect(replace).toMatchObject({ ok: true, replaced: 1, teachingLength: 11 })
    expect(teachingOf(created.id)).toBe('AAA CCC AAA')

    const multi = node.edit(created.id, { replace: { find: 'AAA', with: 'X' } })
    expect(multi.ok).toBe(false)
    expect(multi.error).toContain('matched 2 places')

    const all = node.edit(created.id, { replace: { find: 'AAA', with: 'X', all: true } })
    expect(all).toMatchObject({ ok: true, replaced: 2 })
    expect(teachingOf(created.id)).toBe('X CCC X')

    const edits = node.edit(created.id, { edits: [{ find: 'X', with: 'Y', all: true }, { find: 'CCC', with: 'D' }] })
    expect(edits).toMatchObject({ ok: true, replaced: 3 })
    expect(teachingOf(created.id)).toBe('Y D Y')

    const range = node.edit(created.id, { range: { start: 0, end: 1, text: 'Z' } })
    expect(range.ok).toBe(true)
    expect(teachingOf(created.id)).toBe('Z D Y')

    const append = node.edit(created.id, { append: '!' })
    expect(append.ok).toBe(true)
    expect(teachingOf(created.id)).toBe('Z D Y!')
  })

  it('edit 只支持 doc，且找不到片段时不写入', () => {
    const { node, store } = makeApi(goalStore())
    const doc = node.create({ kind: 'doc', title: '文档', data: { teaching: 'abc' } })
    const group = node.create({ kind: 'group', title: '归纳' })

    const onGroup = node.edit(group.id, { append: 'x' })
    expect(onGroup.ok).toBe(false)
    expect(onGroup.error).toContain('only supports doc nodes')

    const missing = node.edit(doc.id, { replace: { find: 'zzz', with: 'y' } })
    expect(missing.ok).toBe(false)
    expect((store().nodes[doc.id].data as { teaching: string }).teaching).toBe('abc')
  })

  it('edit 失败时直接给出 replace 的完整形状，不只说「缺 find」', () => {
    const { node } = makeApi(goalStore())
    const doc = node.create({ kind: 'doc', title: '文档', data: { teaching: 'abc' } })

    const noMode = node.edit(doc.id, { content: 'x' })
    expect(noMode.ok).toBe(false)
    expect(noMode.error).toContain('replace: { find, with, all? }')
    expect(noMode.error).toContain('await api.node.edit')

    const noWith = node.edit(doc.id, { replace: { find: 'abc' } })
    expect(noWith.ok).toBe(false)
    expect(noWith.error).toContain('with')
    expect(noWith.error).toContain('not content / replacement fields')

    // Several replacements crammed into `replace`: the error must name `edits`, not just "缺 find"
    const arrayReplace = node.edit(doc.id, { replace: [{ find: 'a', with: 'b' }, { find: 'c', with: 'd' }] })
    expect(arrayReplace.ok).toBe(false)
    expect(arrayReplace.error).toContain('edits')
    expect(arrayReplace.error).toContain('array')
  })
})
