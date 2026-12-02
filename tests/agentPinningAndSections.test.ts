// @vitest-environment happy-dom
/**
 * 智能体置顶、固定顺序与系统提示词分段/共同提示词测试
 */

import { describe, expect, it, beforeEach } from 'vitest'
import {
  isPinLocked,
  loadPinnedAgents,
  toggleAgentPin,
  sortAgentsByPinAndOrder,
} from '../src/components/learn/agent-team/agentPinning'
import {
  ALL_AGENTS_COMMON_PREFIX,
  COMMON_ALL_AGENTS_PREFIX_PROMPT,
  COMMON_EXECUTION_PREFIX_PROMPT,
  getAgentPromptSections,
  buildTeacherSystem,
  buildDispatcherSystem,
  buildExaminerSystem,
  buildDesignerSystem,
  buildResearcherSystem,
  buildFixerSystem,
} from '../src/learn/ai'
import { SHARED_AGENT_PREFIX } from '../src/learn/ai/agentSharedPrefix'
import type { AgentTeamMode } from '../src/components/learn/agent-team/conversationList'

describe('agentPinning 置顶与排序机制', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('助理龟不再默认置顶，任何声部都可由用户自由置顶/取消；聊天龟已从名册移除', () => {
    expect(isPinLocked('dispatcher')).toBe(false)
    expect(isPinLocked('tutor')).toBe(false)
    expect(isPinLocked('examiner')).toBe(false)

    // 初始加载没有任何预设置顶
    const initial = loadPinnedAgents()
    expect(initial.has('dispatcher')).toBe(false)

    // 助理龟也可以像其他声部一样被置顶 / 取消
    const pinned = toggleAgentPin(initial, 'dispatcher')
    expect(pinned.has('dispatcher')).toBe(true)
    const unpinned = toggleAgentPin(pinned, 'dispatcher')
    expect(unpinned.has('dispatcher')).toBe(false)
  })

  it('其他声部可以自由置顶与取消置顶，并持久化', () => {
    let pinned = loadPinnedAgents()
    expect(pinned.has('tutor')).toBe(false)

    // 置顶 tutor
    pinned = toggleAgentPin(pinned, 'tutor')
    expect(pinned.has('tutor')).toBe(true)

    // 模拟重新读取
    const reloaded = loadPinnedAgents()
    expect(reloaded.has('tutor')).toBe(true)
    expect(reloaded.has('dispatcher')).toBe(false)

    // 取消置顶 tutor
    pinned = toggleAgentPin(pinned, 'tutor')
    expect(pinned.has('tutor')).toBe(false)

    const reloaded2 = loadPinnedAgents()
    expect(reloaded2.has('tutor')).toBe(false)
  })

  it('sortAgentsByPinAndOrder：置顶优先；未置顶外部永远排在内置之后，不再按消息时间', () => {
    const list: Array<{ id: AgentTeamMode }> = [
      { id: 'dispatcher' },
      { id: 'tutor' },
      { id: 'examiner' },
      { id: 'designer' },
      { id: 'researcher' },
      { id: 'fixer' },
      { id: '新智能体' as AgentTeamMode },
      { id: '新智能体-2' as AgentTeamMode },
    ]

    // 外部「新智能体-2」置顶；外部「新智能体」未置顶
    const pinnedSet = new Set<AgentTeamMode>(['examiner', '新智能体-2' as AgentTeamMode])

    const sorted = sortAgentsByPinAndOrder(list, pinnedSet)
    expect(sorted.map((s) => s.id)).toEqual([
      'examiner',
      '新智能体-2',
      'tutor',
      'dispatcher',
      'designer',
      'researcher',
      'fixer',
      '新智能体',
    ])
  })

  it('外部智能体也可以持久化置顶', () => {
    const pinned = toggleAgentPin(new Set<AgentTeamMode>(), '新智能体' as AgentTeamMode)
    expect(loadPinnedAgents().has('新智能体' as AgentTeamMode)).toBe(true)
    toggleAgentPin(pinned, '新智能体' as AgentTeamMode)
    expect(loadPinnedAgents().has('新智能体' as AgentTeamMode)).toBe(false)
  })
})

describe('提示词分段与共同提示词独立性', () => {
  it('共同提示词独立导出且与原始总纲/前缀完全一致', () => {
    expect(COMMON_ALL_AGENTS_PREFIX_PROMPT).toBe(ALL_AGENTS_COMMON_PREFIX)
    expect(COMMON_EXECUTION_PREFIX_PROMPT).toBe(SHARED_AGENT_PREFIX)
  })

  it('角色段只写自己的身份，不复述团队排行或名册', () => {
    expect(buildDispatcherSystem()).not.toContain('龟门')
    expect(buildTeacherSystem()).not.toContain('导师龟是二弟/老二')
    expect(buildTeacherSystem()).toContain('silent:true')
    expect(buildTeacherSystem()).toContain('api.agent.list()')
  })

  it('共同基座不含任何具体身份，可原样套给外部自定义 agent', () => {
    // 1/2 两段是全员共用；具体身份只能出现在各 role 的「角色分工」段
    expect(ALL_AGENTS_COMMON_PREFIX).not.toContain('龟门')
    expect(ALL_AGENTS_COMMON_PREFIX).not.toContain('兄弟')
    expect(ALL_AGENTS_COMMON_PREFIX).not.toContain('本龟')
    expect(ALL_AGENTS_COMMON_PREFIX).not.toContain('导师')
    expect(ALL_AGENTS_COMMON_PREFIX).not.toContain('调研员')
    expect(SHARED_AGENT_PREFIX).not.toContain('龟门')
    expect(SHARED_AGENT_PREFIX).not.toContain('导师龟')
    // 身份段确实被移进了 role 层第三段
    const roleSection = getAgentPromptSections('tutor').find((s) => s.id === 'tutor-role')
    expect(roleSection?.title).toBe('角色分工')
    expect(roleSection?.content).toContain('归一 Unyra')
    expect(roleSection?.content).toContain('api.agent.list()')
    // 旧「只说 work 有什么」的委派段已并入置顶的能力自述
    expect(roleSection?.content).not.toContain('<delegated_capabilities>')
  })

  it('能力自述排在共同前缀之后（缓存前缀优先）', () => {
    // 2026-12-02 架构优化：<my_capabilities> 是 pinned 段；但按 role 生成的内容不能排在
    // SHARED_AGENT_PREFIX 之前，否则每个 role 各起一个前缀，跨 role 缓存全废
    for (const build of [
      buildTeacherSystem,
      buildDispatcherSystem,
      buildExaminerSystem,
      buildDesignerSystem,
      buildResearcherSystem,
      buildFixerSystem,
    ]) {
      const text = build()
      expect(text.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
      expect(text).toContain('<my_capabilities>')
      expect(text.indexOf('<my_capabilities>')).toBeGreaterThan(text.indexOf(SHARED_AGENT_PREFIX))
    }

    // 六位执行声部都完整包含 SHARED_AGENT_PREFIX（同一份共同前缀，逐字节一致）
    expect(SHARED_AGENT_PREFIX.startsWith(ALL_AGENTS_COMMON_PREFIX)).toBe(true)
    expect(buildTeacherSystem()).toContain(SHARED_AGENT_PREFIX)
    expect(buildDispatcherSystem()).toContain(SHARED_AGENT_PREFIX)
    expect(buildExaminerSystem()).toContain(SHARED_AGENT_PREFIX)
    expect(buildDesignerSystem()).toContain(SHARED_AGENT_PREFIX)
    expect(buildResearcherSystem()).toContain(SHARED_AGENT_PREFIX)
    expect(buildFixerSystem()).toContain(SHARED_AGENT_PREFIX)
  })

  it('getAgentPromptSections 为所有声部产出结构化的分段，且基座段置顶', () => {
    // 导师龟：role 层压缩成「执行基座 + 我的能力 + 角色分工」三段
    const tutorSections = getAgentPromptSections('tutor')
    expect(tutorSections.length).toBeGreaterThanOrEqual(3)
    expect(tutorSections.slice(0, 3).map((s) => s.title)).toEqual(['执行基座', '我的能力', '角色分工'])
    expect(tutorSections[0]!.pinned).toBe(true)
    expect(tutorSections[0]!.content.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
    expect(tutorSections[0]!.content).toContain('<tool_capabilities>')
    expect(tutorSections[0]!.isCommon).toBe(true)
    expect(tutorSections[1]!.pinned).toBe(true)
    expect(tutorSections[1]!.content).toContain('<my_capabilities>')

    // 做题龟
    const examinerSections = getAgentPromptSections('examiner')
    expect(examinerSections[0]!.title).toBe('执行基座')
    expect(examinerSections[0]!.content.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
    expect(examinerSections[0]!.isCommon).toBe(true)

    // 每个分段都应有递增的索引和颜色标识
    for (const s of tutorSections) {
      expect(s.index).toBeGreaterThan(0)
      expect(s.color).toBeTruthy()
      expect(s.badge).toBeTruthy()
      expect(s.content.length).toBeGreaterThan(0)
    }
  })
})
