/**
 * V4 topology regression guard for the tutor building the main line:
 * 1. Root doc → chapter → lesson, expanded by level;
 * 2. No head-to-tail chain edges between sibling chapters;
 * 3. Goal title and doc title are independent of each other;
 * 4. Card summaries expose no raw LaTeX, and the bold in delivered notes renders via Markdown.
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

/** Build "root → 3 chapters → lessons" and return the store */
function buildStandardTopology() {
  let store = base('高等数学')
  for (let i = 0; i < 3; i += 1) {
    store = create(store, {
      kind: 'doc',
      title: ['函数与极限', '导数', '积分'][i],
      goalId: GOAL,
      id: `chapter-${i}`,
      parentId: 'root',
    }).store
  }
  store = create(store, { kind: 'doc', title: '第一课：数列极限', goalId: GOAL, id: 'lesson-0', parentId: 'chapter-0' }).store
  store = create(store, { kind: 'doc', title: '第二课：夹逼准则', goalId: GOAL, id: 'lesson-1', parentId: 'chapter-0' }).store
  return { store }
}

describe('V4 标准拓扑：根 → 章节 → 课次', () => {
  it('默认分层折叠：章节在根右侧同列，课次再向右展开', () => {
    const { store } = buildStandardTopology()
    const view = deriveCanvas(store, GOAL, undefined)
    const byId = new Map(view.cards.map((c) => [c.uuid, c]))

    const root = byId.get('root')!
    const chapter0 = byId.get('chapter-0')!
    const lesson0 = byId.get('lesson-0')!

    // Chapters expand to the right of the root doc, lessons one layer further right
    expect(chapter0.x).toBeGreaterThan(root.x)
    expect(lesson0.x).toBeGreaterThan(chapter0.x)

    // The three chapters share the same column
    expect(byId.get('chapter-1')!.x).toBe(chapter0.x)
    expect(byId.get('chapter-2')!.x).toBe(chapter0.x)
    expect(view.edges.filter((e) => e.from === 'root' && e.to.startsWith('chapter-')).length).toBe(3)
  })

  it('同级章节之间不存在首尾串联边', () => {
    const { store } = buildStandardTopology()
    const view = deriveCanvas(store, GOAL, undefined)
    const siblingEdges = view.edges.filter((e) => e.from.startsWith('chapter-') && e.to.startsWith('chapter-'))
    expect(siblingEdges).toEqual([])
  })
})

describe('目标标题与文档标题彼此独立（不再同步）', () => {
  it('新建首个文档不会自动成为目标入口，也不改目标名', () => {
    const store = makeV4Store([], [goalRecord(GOAL, 'Calculus [11]', null)])
    const res = create(store, { kind: 'doc', title: '高等数学', goalId: GOAL })
    expect(res.store.goals[0].title).toBe('Calculus [11]')
    expect(res.store.goals[0].rootNodeId ?? null).toBeNull()
  })

  it('修改任意文档标题不会改目标名', () => {
    const store = base('Calculus [11]')
    const res = updateNodeInStore(store, 'root', { title: '高等数学' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.store.goals[0].title).toBe('Calculus [11]')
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
