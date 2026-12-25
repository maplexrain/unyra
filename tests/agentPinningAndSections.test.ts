// @vitest-environment happy-dom
/**
 * Agent pinning, fixed order, and system-prompt sections / shared prompt tests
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

    // Nothing pinned by default on initial load
    const initial = loadPinnedAgents()
    expect(initial.has('dispatcher')).toBe(false)

    // The dispatcher turtle can also be pinned / unpinned like the other voices
    const pinned = toggleAgentPin(initial, 'dispatcher')
    expect(pinned.has('dispatcher')).toBe(true)
    const unpinned = toggleAgentPin(pinned, 'dispatcher')
    expect(unpinned.has('dispatcher')).toBe(false)
  })

  it('其他声部可以自由置顶与取消置顶，并持久化', () => {
    let pinned = loadPinnedAgents()
    expect(pinned.has('tutor')).toBe(false)

    // Pin tutor
    pinned = toggleAgentPin(pinned, 'tutor')
    expect(pinned.has('tutor')).toBe(true)

    // Simulate a reload
    const reloaded = loadPinnedAgents()
    expect(reloaded.has('tutor')).toBe(true)
    expect(reloaded.has('dispatcher')).toBe(false)

    // Unpin tutor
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
      { id: '新智能体' as AgentTeamMode },
      { id: '新智能体-2' as AgentTeamMode },
    ]

    // External "new-agent-2" pinned; external "new-agent" unpinned
    const pinnedSet = new Set<AgentTeamMode>(['examiner', '新智能体-2' as AgentTeamMode])

    const sorted = sortAgentsByPinAndOrder(list, pinnedSet)
    expect(sorted.map((s) => s.id)).toEqual([
      'examiner',
      '新智能体-2',
      'tutor',
      'dispatcher',
      'designer',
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
    // Sections 1/2 are shared by everyone; specific identity may appear only in each role's "role division" section
    expect(ALL_AGENTS_COMMON_PREFIX).not.toContain('龟门')
    expect(ALL_AGENTS_COMMON_PREFIX).not.toContain('兄弟')
    expect(ALL_AGENTS_COMMON_PREFIX).not.toContain('本龟')
    expect(ALL_AGENTS_COMMON_PREFIX).not.toContain('导师')
    expect(ALL_AGENTS_COMMON_PREFIX).not.toContain('调研员')
    expect(SHARED_AGENT_PREFIX).not.toContain('龟门')
    expect(SHARED_AGENT_PREFIX).not.toContain('导师龟')
    // The identity section has indeed moved into the role layer's third section
    const roleSection = getAgentPromptSections('tutor').find((s) => s.id === 'tutor-role')
    expect(roleSection?.title).toBe('Role division')
    expect(roleSection?.content).toContain('Unyra')
    expect(roleSection?.content).toContain('api.agent.list()')
    // The old "state only what work has" delegation section has been merged into the pinned capability self-description
    expect(roleSection?.content).not.toContain('<delegated_capabilities>')
  })

  it('能力自述排在共同前缀之后（缓存前缀优先）', () => {
    // 2026-12-02 architecture optimization: <my_capabilities> is a pinned section; but the
    // per-role generated content must not come before SHARED_AGENT_PREFIX, otherwise every
    // role starts its own prefix and the cross-role cache is wasted
    for (const build of [
      buildTeacherSystem,
      buildDispatcherSystem,
      buildExaminerSystem,
      buildDesignerSystem,
    ]) {
      const text = build()
      expect(text.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
      expect(text).toContain('<my_capabilities>')
      expect(text.indexOf('<my_capabilities>')).toBeGreaterThan(text.indexOf(SHARED_AGENT_PREFIX))
    }

    // All four execution voices fully contain SHARED_AGENT_PREFIX (the same shared prefix, byte-identical)
    expect(SHARED_AGENT_PREFIX.startsWith(ALL_AGENTS_COMMON_PREFIX)).toBe(true)
    expect(buildTeacherSystem()).toContain(SHARED_AGENT_PREFIX)
    expect(buildDispatcherSystem()).toContain(SHARED_AGENT_PREFIX)
    expect(buildExaminerSystem()).toContain(SHARED_AGENT_PREFIX)
    expect(buildDesignerSystem()).toContain(SHARED_AGENT_PREFIX)
  })

  it('getAgentPromptSections 为所有声部产出结构化的分段，且基座段置顶', () => {
    // Tutor turtle: the role layer compresses into three sections "execution base + my capabilities + role division"
    const tutorSections = getAgentPromptSections('tutor')
    expect(tutorSections.length).toBeGreaterThanOrEqual(3)
    expect(tutorSections.slice(0, 3).map((s) => s.title)).toEqual(['Execution base', 'My capabilities', 'Role division'])
    expect(tutorSections[0]!.pinned).toBe(true)
    expect(tutorSections[0]!.content.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
    expect(tutorSections[0]!.content).toContain('<tool_capabilities>')
    expect(tutorSections[0]!.isCommon).toBe(true)
    expect(tutorSections[1]!.pinned).toBe(true)
    expect(tutorSections[1]!.content).toContain('<my_capabilities>')

    // Examiner turtle
    const examinerSections = getAgentPromptSections('examiner')
    expect(examinerSections[0]!.title).toBe('Execution base')
    expect(examinerSections[0]!.content.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
    expect(examinerSections[0]!.isCommon).toBe(true)

    // Each section should have an increasing index and color badge
    for (const s of tutorSections) {
      expect(s.index).toBeGreaterThan(0)
      expect(s.color).toBeTruthy()
      expect(s.badge).toBeTruthy()
      expect(s.content.length).toBeGreaterThan(0)
    }
  })
})
