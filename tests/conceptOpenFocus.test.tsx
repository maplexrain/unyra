// @vitest-environment happy-dom
/**
 * 点概念不换页签：`openConcept` 的落点是**节点宇宙浮层**，不是文档页签。
 *
 * 旧行为（openGroupedDoc + 改 activeNodeId/docArea）会把用户正在读的那份文档换掉；
 * 现在只写 store（新节点 / 链接改写），页签相关的三个字段必须原样不动，
 * 落点交给 openOverlay(goalId, nodeId) —— 浮层按这个 nodeId 对准镜头。
 *
 * 这里钉四件事：新建 → 对准新卡；已有 → 对准旧卡且不重开讲；页签三字段不动；
 * 页签 id / 会话 id / docArea 的引用都还是原来那一份。
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setLocale } from '../src/i18n'
import { useConceptActions } from '../src/components/learn/workspace/useConceptActions'
import type { LearnStore } from '../src/learn/types'
import { docNode, FIXTURE_NOW, goalRecord, makeV4Store } from './v4/storeFixture'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

beforeAll(() => setLocale('zh'))

function harness(initial: LearnStore) {
  let current = initial
  const set = vi.fn((next: LearnStore) => {
    current = next
  })
  const openOverlay = vi.fn()
  const autoTeach = vi.fn()
  const deps = {
    getLatest: () => current,
    set,
    onToast: vi.fn(),
    onOpenSettings: vi.fn(),
    // 这一层只关心落点；agent 只留 openConcept 会用到的那一个方法
    agent: { autoTeach } as unknown as Parameters<typeof useConceptActions>[0]['agent'],
    hasKey: false,
    providerName: 'test',
    docSource: null,
    setCreating: vi.fn(),
    openOverlay,
  }
  let api: ReturnType<typeof useConceptActions> | null = null
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root!.render(
      createElement(function Probe() {
        api = useConceptActions(deps)
        return null
      }),
    )
  })
  return {
    api: () => api!,
    store: () => current,
    set,
    openOverlay,
    autoTeach,
  }
}

function baseStore() {
  // 页签状态刻意与 activeGoalId 区分开：改名 / 换会话时被误写的字段一眼能看出来
  return {
    ...makeV4Store([docNode('d1', '极限', 'g1', '正文里提到 连续 与 可导')], [goalRecord('g1', '高数', 'd1')]),
    activeNodeId: 'd1',
    activeConversationId: 'conv-keep',
  }
}

describe('点概念落在节点宇宙，而不是页签', () => {
  it('没有同名文档时当场建节点，并对准这张新卡', () => {
    const h = harness(baseStore())
    act(() => h.api().openConcept('d1', '连续', { rewriteLink: false }))

    const after = h.store()
    const made = Object.values(after.nodes).find((n) => n.title === '连续')
    expect(made).toBeDefined()
    expect(h.openOverlay).toHaveBeenCalledWith('g1', made!.id)
    // 新建即对准，但没配 Key 时不开讲
    expect(h.autoTeach).not.toHaveBeenCalled()
  })

  it('已有同名文档时只对准，不重复建、不重开讲', () => {
    const store = {
      ...makeV4Store(
        [docNode('d1', '极限', 'g1', '连续'), docNode('d2', '连续', 'g1')],
        [goalRecord('g1', '高数', 'd1')],
      ),
      activeNodeId: 'd1',
      activeConversationId: 'conv-keep',
    }
    const h = harness(store)
    act(() => h.api().openConcept('d1', '连续', { rewriteLink: false }))

    expect(h.store().nodes.d2.title).toBe('连续')
    expect(Object.values(h.store().nodes).filter((n) => n.title === '连续')).toHaveLength(1)
    expect(h.openOverlay).toHaveBeenCalledWith('g1', 'd2')
    expect(h.autoTeach).not.toHaveBeenCalled()
  })

  it('页签三字段（activeNodeId / activeConversationId / docArea）原样不动', () => {
    const before = baseStore()
    const h = harness(before)
    act(() => h.api().openConcept('d1', '连续', { rewriteLink: false }))

    const after = h.store()
    expect(after.activeNodeId).toBe(before.activeNodeId)
    expect(after.activeConversationId).toBe(before.activeConversationId)
    expect(after.docArea).toBe(before.docArea)
    // 确实写了 store（新节点要落盘），不是空跑
    expect(h.set).toHaveBeenCalled()
    expect(h.set.mock.calls.at(-1)![0].nodes).not.toBe(before.nodes)
  })
})

/**
 * 没写 `at` 的链接该挂哪：上一层的路线声明过这个概念，就回那篇路线。
 *
 * 这是用户报的那个错：路线「高等数学」把 `连续` 写成章节，章节「极限」正文里的
 * 「下一站」只是顺手一提、没写 at，结果 `连续` 被建到了「极限」下面。
 */
describe('没写 at 时用上层路线声明的家', () => {
  function course(routeText: string) {
    return {
      ...makeV4Store(
        [
          docNode('root', '高等数学', 'g1', routeText),
          docNode('d1', '极限', 'g1', '下一关是 [连续](unyra:learn "把极限值和函数值作比较")。'),
        ],
        [goalRecord('g1', '高数', 'root')],
        [{ from: 'root', to: 'd1', createdAt: FIXTURE_NOW }],
      ),
      activeNodeId: 'd1',
      activeConversationId: 'conv-keep',
    }
  }

  it('上层路线里声明过：挂回上层，不挂在当前章节下', () => {
    const h = harness(course('1. [函数](unyra:learn "地基")\n2. [极限](unyra:learn "第一关")\n3. [连续](unyra:learn "极限的应用")'))
    act(() => h.api().openConcept('d1', '连续', { rewriteLink: false }))

    const after = h.store()
    const made = Object.values(after.nodes).find((n) => n.title === '连续')
    expect(made).toBeDefined()
    expect(after.edges.some((e) => e.from === 'root' && e.to === made!.id)).toBe(true)
    expect(after.edges.some((e) => e.from === 'd1' && e.to === made!.id)).toBe(false)
    expect(h.openOverlay).toHaveBeenCalledWith('g1', made!.id)
  })

  it('上层没声明过：仍挂在当前文档下（原有行为不变）', () => {
    const h = harness(course('1. [函数](unyra:learn "地基")\n2. [极限](unyra:learn "第一关")'))
    act(() => h.api().openConcept('d1', '连续', { rewriteLink: false }))

    const after = h.store()
    const made = Object.values(after.nodes).find((n) => n.title === '连续')
    expect(after.edges.some((e) => e.from === 'd1' && e.to === made!.id)).toBe(true)
  })

  it('写明了 at 就以 at 为准，上层路线不再抢', () => {
    const h = harness({
      ...makeV4Store(
        [
          docNode('root', '高等数学', 'g1', '[连续](unyra:learn "极限的应用")'),
          docNode('d1', '极限', 'g1', ''),
          docNode('d2', '函数', 'g1', ''),
        ],
        [goalRecord('g1', '高数', 'root')],
        [{ from: 'root', to: 'd1', createdAt: FIXTURE_NOW }],
      ),
      activeNodeId: 'd1',
      activeConversationId: 'conv-keep',
    })
    act(() => h.api().openConcept('d1', '连续', { rewriteLink: false, at: '函数' }))

    const after = h.store()
    const made = Object.values(after.nodes).find((n) => n.title === '连续')
    expect(after.edges.some((e) => e.from === 'd2' && e.to === made!.id)).toBe(true)
  })
})
