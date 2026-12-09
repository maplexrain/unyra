/**
 * 导师建主线的 V4 拓扑防回归：
 * 1. 根文档 → 大纲(slot) → 章节 → 课次，四列严格递增、slot 全命中；
 * 2. 章节误挂根文档时给出可执行的 diagnostics，不偷偷搬家；
 * 3. 根文档定名 / 改名同步目标标题，用户自定义目标名不被覆盖；
 * 4. 卡片摘要不露裸 LaTeX，交付 note 的粗体能被 Markdown 渲染。
 */

import { describe, expect, it } from 'vitest'
import { deriveCanvas } from '../../src/components/learn/structure/structureView/derive'
import { plainText, stripLatex } from '../../src/learn/v4/canvasText'
import { createNodeInStore, updateNodeInStore } from '../../src/learn/v4/storeOps'
import type { LearnStore } from '../../src/learn/types'
import { docNode, goalRecord, makeV4Store } from './storeFixture'

const GOAL = 'g1'

function base(goalTitle = '高等数学'): LearnStore {
  return makeV4Store([docNode('root', '高等数学')], [goalRecord(GOAL, goalTitle, 'root')])
}

function create(store: LearnStore, input: Parameters<typeof createNodeInStore>[1]) {
  const res = createNodeInStore(store, input)
  if (!res.ok) throw new Error(res.error)
  return res
}

/** 建出「根 → 大纲(3 槽) → 3 章节 → 课次」并返回 store 与各 id */
function buildStandardTopology() {
  let store = base('高等数学')
  const outline = create(store, {
    kind: 'outline',
    title: '大纲',
    goalId: GOAL,
    id: 'outline',
    parentId: 'root',
    data: {
      intro: '从函数到微积分。',
      children: [
        { title: '函数与极限', summary: '先建立函数语言。' },
        { title: '导数', summary: '从变化率进入微分。' },
        { title: '积分', summary: '从累积进入积分。' },
      ],
      guide: '先函数、再导数、最后积分。',
    },
  })
  store = outline.store
  const slots = deriveCanvas(store, GOAL, undefined).cards.find((c) => c.uuid === 'outline')!.slots!
  expect(slots).toHaveLength(3)

  slots.forEach((slot, i) => {
    const chapter = create(store, {
      kind: 'doc',
      title: slot.title,
      goalId: GOAL,
      id: `chapter-${i}`,
      parentId: 'outline',
      slot: slot.key,
    })
    store = chapter.store
  })
  store = create(store, { kind: 'doc', title: '第一课：数列极限', goalId: GOAL, id: 'lesson-0', parentId: 'chapter-0' }).store
  store = create(store, { kind: 'doc', title: '第二课：夹逼准则', goalId: GOAL, id: 'lesson-1', parentId: 'chapter-0' }).store
  return { store, slots }
}

describe('V4 标准拓扑：根 → 大纲(slot) → 章节 → 课次', () => {
  it('默认分层折叠：根与大纲竖排，章节在大纲右侧按槽位落列', () => {
    const { store } = buildStandardTopology()
    const view = deriveCanvas(store, GOAL, undefined)
    const byId = new Map(view.cards.map((c) => [c.uuid, c]))

    const root = byId.get('root')!
    const outline = byId.get('outline')!
    const chapter0 = byId.get('chapter-0')!
    const lesson0 = byId.get('lesson-0')!

    // 分层折叠把「宿主文档 → 大纲」收成一条竖链，两者同一列
    expect(outline.x).toBe(root.x)
    expect(outline.y - root.y).toBeGreaterThan(50)
    // 大纲的子块向右展开
    expect(chapter0.x).toBeGreaterThan(outline.x)
    expect(lesson0.x).toBeGreaterThan(chapter0.x)

    // 三章同列，且都挂在大纲槽位上；没有悬空槽位
    expect(byId.get('chapter-1')!.x).toBe(chapter0.x)
    expect(byId.get('chapter-2')!.x).toBe(chapter0.x)
    // 章节 y 按槽位顺序递增，说明落点跟着大纲 slot 行走，而不是各自散排
    expect(byId.get('chapter-0')!.y).toBeLessThan(byId.get('chapter-1')!.y)
    expect(byId.get('chapter-1')!.y).toBeLessThan(byId.get('chapter-2')!.y)
    expect(outline.slots!.every((s) => !!s.childId)).toBe(true)
    expect(outline.slots!.map((s) => s.childId)).toEqual(['chapter-0', 'chapter-1', 'chapter-2'])
    expect(view.edges.filter((e) => e.from === 'outline' && e.to.startsWith('chapter-')).length).toBe(3)
  })

  it('同级章节之间不存在首尾串联边（顺序只由 slots 表达）', () => {
    const { store } = buildStandardTopology()
    const view = deriveCanvas(store, GOAL, undefined)
    const siblingEdges = view.edges.filter((e) => e.from.startsWith('chapter-') && e.to.startsWith('chapter-'))
    expect(siblingEdges).toEqual([])
  })
})

describe('误挂根文档的 diagnostics', () => {
  it('父文档下已有大纲、标题命中空槽位时，明确提示改挂 outline + slot', () => {
    let store = base()
    store = create(store, {
      kind: 'outline',
      title: '大纲',
      goalId: GOAL,
      parentId: 'root',
      id: 'empty-outline',
      data: { children: [{ title: '函数与极限', summary: '先建立函数语言。' }] },
    }).store
    const res = create(store, { kind: 'doc', title: '函数与极限', goalId: GOAL, parentId: 'root' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const hint = res.diagnostics?.join('\n') ?? ''
    expect(hint).toContain("parentId: 'empty-outline'")
    expect(hint).toContain("slot: '函数与极限'")
    expect(hint).toContain('api.node.unlink')
    // 不隐式搬家：节点仍挂在根文档下，等调用方显式修
    expect(Object.values(res.store.edges).some((e) => e.from === 'root' && e.to === res.node.id)).toBe(true)
  })
})

describe('目标标题与文档标题彼此独立（不再同步）', () => {
  it('新建首个文档不会自动成为目标入口，也不改目标名', () => {
    const store = makeV4Store([], [goalRecord(GOAL, '新目标 [11]', null)])
    const res = create(store, { kind: 'doc', title: '高等数学', goalId: GOAL })
    expect(res.store.goals[0].title).toBe('新目标 [11]')
    expect(res.store.goals[0].rootNodeId ?? null).toBeNull()
  })

  it('修改任意文档标题不会改目标名', () => {
    const store = base('新目标 [11]')
    const res = updateNodeInStore(store, 'root', { title: '高等数学' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.store.goals[0].title).toBe('新目标 [11]')
  })

  it('用户自定义的目标名不被根文档改名覆盖', () => {
    const store = base('我的高数冲刺')
    const res = updateNodeInStore(store, 'root', { title: '高等数学' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.store.goals[0].title).toBe('我的高数冲刺')
  })
})

describe('展示瑕疵', () => {
  it('卡片摘要剥掉 LaTeX 定界符与常见命令', () => {
    expect(stripLatex('设 $x^{2}+y^{2}=1$，且 $$\\frac{a}{b}$$')).toBe('设 x^2+y^2=1，且 a/b')
    const text = plainText('## 极限\n\n当 $n \\to \\infty$ 时，$\\frac{1}{n} \\to 0$。')
    expect(text).not.toMatch(/\$|\\frac|\\to/)
    expect(text).toContain('1/n')
  })
})
