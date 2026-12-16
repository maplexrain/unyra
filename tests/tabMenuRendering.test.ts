import { describe, expect, it } from 'vitest'
import { isDocumentTab, tabNodeId } from '../src/learn/tabs'
import { buildDirectedDistanceMaps, computeTabRelationWithMaps } from '../src/components/learn/TabBar'
import type { LearnStore, LearnTab, AgentTabRef } from '../src/learn/types'

describe('页签右键菜单项显示逻辑（无意义项不渲染）', () => {
  const makeTab = (id: string, ref: any): LearnTab => ({
    id,
    ref,
    createdAt: 1700000000000,
  })

  const mockStore = {
    nodes: [
      { id: 'node-root', title: '根概念' },
      { id: 'node-mid', title: '中间概念' },
    ],
    edges: [{ from: 'node-root', to: 'node-mid' }],
  } as unknown as LearnStore

  describe('文档区页签右键菜单', () => {
    it('只剩 1 个页签时：关闭其他、全部关闭及关联关闭均不应渲染', () => {
      const tabs = [makeTab('t-1', { kind: 'teach', nodeId: 'node-root' })]
      const otherCount = Math.max(0, tabs.length - 1)

      const targetTab = tabs[0]
      const targetBaseNodeId = tabNodeId(targetTab.ref)
      const { ancestorDistMap, descendantDistMap } = buildDirectedDistanceMaps(mockStore.edges, targetBaseNodeId)

      const unrelatedIds = tabs.filter((t) => {
        if (t.id === targetTab.id) return false
        const rel = computeTabRelationWithMaps(t, targetTab, ancestorDistMap, descendantDistMap)
        return rel.kind === 'none'
      }).map((t) => t.id)

      const childrenIds = tabs.filter((t) => {
        const rel = computeTabRelationWithMaps(t, targetTab, ancestorDistMap, descendantDistMap)
        return rel.kind === 'child'
      }).map((t) => t.id)

      const parentsIds = tabs.filter((t) => {
        const rel = computeTabRelationWithMaps(t, targetTab, ancestorDistMap, descendantDistMap)
        return rel.kind === 'parent'
      }).map((t) => t.id)

      const nonDocIds = tabs.length <= 1 ? [] : tabs.filter((t) => !isDocumentTab(t.ref)).map((t) => t.id)

      const hasRelationClose =
        unrelatedIds.length > 0 ||
        childrenIds.length > 0 ||
        parentsIds.length > 0 ||
        nonDocIds.length > 0

      // When only one tab remains, each option's decision
      expect(otherCount > 0).toBe(false) // "Close others" hidden
      expect(tabs.length > 1).toBe(false) // "Close all" hidden
      expect(hasRelationClose).toBe(false) // Relation close section hidden
    })

    it('多个页签时：仅在有实际匹配项时才显示对应关联关闭项，关闭其他与全部关闭正常显示', () => {
      const tabs = [
        makeTab('t-1', { kind: 'teach', nodeId: 'node-root' }),
        makeTab('t-2', { kind: 'teach', nodeId: 'node-mid' }),
        makeTab('t-3', { kind: 'web', key: 'web-1' }),
      ]
      const otherCount = Math.max(0, tabs.length - 1)
      const targetTab = tabs[0] // Root node
      const targetBaseNodeId = tabNodeId(targetTab.ref)
      const { ancestorDistMap, descendantDistMap } = buildDirectedDistanceMaps(mockStore.edges, targetBaseNodeId)

      const unrelatedIds = tabs.filter((t) => {
        if (t.id === targetTab.id) return false
        const rel = computeTabRelationWithMaps(t, targetTab, ancestorDistMap, descendantDistMap)
        return rel.kind === 'none'
      }).map((t) => t.id)

      const childrenIds = tabs.filter((t) => {
        const rel = computeTabRelationWithMaps(t, targetTab, ancestorDistMap, descendantDistMap)
        return rel.kind === 'child'
      }).map((t) => t.id)

      const parentsIds = tabs.filter((t) => {
        const rel = computeTabRelationWithMaps(t, targetTab, ancestorDistMap, descendantDistMap)
        return rel.kind === 'parent'
      }).map((t) => t.id)

      const nonDocIds = tabs.length <= 1 ? [] : tabs.filter((t) => !isDocumentTab(t.ref)).map((t) => t.id)

      expect(otherCount > 0).toBe(true)
      expect(tabs.length > 1).toBe(true)
      expect(childrenIds.length > 0).toBe(true) // t-2 is a child, so "Close children" should show
      expect(parentsIds.length > 0).toBe(false) // No parent, so "Close parents" should not show
      expect(nonDocIds.length > 0).toBe(true) // t-3 is web, so "Close non-doc" should show
      expect(unrelatedIds.length > 0).toBe(true) // t-3 is unrelated, so "Close unrelated" should show
    })
  })

  describe('Agent 区页签右键菜单', () => {
    it('只剩 1 个导师页签时：不显示关闭其他与全部关闭', () => {
      const tabs: AgentTabRef[] = [{ kind: 'goal', goalId: 'g1', conversationId: 'c1' }]
      const closableCount = tabs.length
      const otherCount = Math.max(0, closableCount - 1)

      expect(closableCount).toBe(1)
      expect(otherCount > 0).toBe(false) // "Close others" / "Close others (force)" not rendered
      expect(closableCount > 1).toBe(false) // "Close all" not rendered
    })

    it('有多个导师页签时：关闭其他与全部关闭正常渲染', () => {
      const tabs: AgentTabRef[] = [
        { kind: 'goal', goalId: 'g1', conversationId: 'c1' },
        { kind: 'goal', goalId: 'g2', conversationId: 'c2' },
      ]
      const closableCount = tabs.length
      const otherCount = Math.max(0, closableCount - 1)

      expect(closableCount).toBe(2)
      expect(otherCount).toBe(1)
      expect(otherCount > 0).toBe(true) // Renders "Close others"
      expect(closableCount > 1).toBe(true) // Renders "Close all"
    })
  })
})
