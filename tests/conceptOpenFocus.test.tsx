// @vitest-environment happy-dom
/**
 * Clicking a concept does not switch tabs: `openConcept` lands on the node-universe overlay, not a
 * document tab.
 *
 * The old behavior (openGroupedDoc + mutating activeNodeId/docArea) replaced the doc the user was
 * reading; now only the store is written (new node / link rewrite), the three tab-related fields
 * must stay untouched, and the landing is handed to openOverlay(goalId, nodeId) — the overlay aims
 * its camera at that nodeId.
 *
 * Four things pinned here: new → aim at the new card; existing → aim at the old card and do not
 * reopen teaching; the three tab fields stay untouched; the references of tab id / conversation id /
 * docArea are still the original ones.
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
  const runWorkflow = vi.fn()
  const deps = {
    getLatest: () => current,
    set,
    onToast: vi.fn(),
    onOpenSettings: vi.fn(),
    // This layer only cares about the landing point; the agent keeps only the single method openConcept uses
    agent: { runWorkflow } as unknown as Parameters<typeof useConceptActions>[0]['agent'],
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
    runWorkflow,
  }
}

function baseStore() {
  // Tab state is deliberately kept separate from activeGoalId: fields wrongly written during rename / conversation switch stand out at a glance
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
    // Aims at the new card on creation, but does not start teaching without a configured Key
    expect(h.runWorkflow).not.toHaveBeenCalled()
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
    expect(h.runWorkflow).not.toHaveBeenCalled()
  })

  it('页签三字段（activeNodeId / activeConversationId / docArea）原样不动', () => {
    const before = baseStore()
    const h = harness(before)
    act(() => h.api().openConcept('d1', '连续', { rewriteLink: false }))

    const after = h.store()
    expect(after.activeNodeId).toBe(before.activeNodeId)
    expect(after.activeConversationId).toBe(before.activeConversationId)
    expect(after.docArea).toBe(before.docArea)
    // The store was actually written (the new node must persist), not a no-op run
    expect(h.set).toHaveBeenCalled()
    expect(h.set.mock.calls.at(-1)![0].nodes).not.toBe(before.nodes)
  })
})

/**
 * Where a link without `at` attaches: if a route one level up declared this concept, go back to
 * that route.
 *
 * This is the bug the user reported: the route 「高等数学」 wrote `连续` as a chapter; the chapter
 * 「极限」's body only mentions "next stop" in passing without an at, and as a result `连续` was
 * created under 「极限」.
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
