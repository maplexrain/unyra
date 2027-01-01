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
  buildExaminerSystem,
  buildDesignerSystem,
} from '../src/learn/ai'
import { SHARED_AGENT_PREFIX } from '../src/learn/ai/agentSharedPrefix'
import type { AgentTeamMode } from '../src/components/learn/agent-team/conversationList'

describe('agentPinning 置顶与排序机制', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('所有内置声部都可由用户自由置顶/取消；默认没有置顶项', () => {
    expect(isPinLocked('tutor')).toBe(false)
    expect(isPinLocked('examiner')).toBe(false)
    expect(isPinLocked('designer')).toBe(false)

    // Nothing pinned by default on initial load
    const initial = loadPinnedAgents()
    expect(initial.size).toBe(0)

    // Built-in voices can be pinned / unpinned like any other voice
    const pinned = toggleAgentPin(initial, 'examiner')
    expect(pinned.has('examiner')).toBe(true)
    const unpinned = toggleAgentPin(pinned, 'examiner')
    expect(unpinned.has('examiner')).toBe(false)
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
    expect(reloaded.has('examiner')).toBe(false)

    // Unpin tutor
    pinned = toggleAgentPin(pinned, 'tutor')
    expect(pinned.has('tutor')).toBe(false)

    const reloaded2 = loadPinnedAgents()
    expect(reloaded2.has('tutor')).toBe(false)
  })

  it('sortAgentsByPinAndOrder：未提供消息时间时回退到置顶优先 + 固定内置顺序、外部保持输入顺序', () => {
    const list: Array<{ id: AgentTeamMode }> = [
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
      'designer',
      '新智能体',
    ])
  })

  it('sortAgentsByPinAndOrder：置顶优先，各置顶层内按最后消息时间倒序，无消息时回退固定顺序', () => {
    const list: Array<{ id: AgentTeamMode; lastMessageAt: number }> = [
      { id: 'tutor', lastMessageAt: 500 },
      { id: 'examiner', lastMessageAt: 100 },
      { id: 'designer', lastMessageAt: 900 },
      { id: '新智能体' as AgentTeamMode, lastMessageAt: 700 },
      { id: '新智能体-2' as AgentTeamMode, lastMessageAt: 50 },
      { id: '新智能体-3' as AgentTeamMode, lastMessageAt: 0 },
    ]
    const pinnedSet = new Set<AgentTeamMode>(['examiner', '新智能体-2' as AgentTeamMode])
    const timeOf = (item: { lastMessageAt: number }) => item.lastMessageAt

    const sorted = sortAgentsByPinAndOrder(list, pinnedSet, timeOf)
    expect(sorted.map((s) => s.id)).toEqual([
      // Pinned cohort: examiner (100) before new-agent-2 (50), even though both are older than unpinned items
      'examiner',
      '新智能体-2',
      // Unpinned cohort: newest message first; the no-message external agent stays last
      'designer',
      '新智能体',
      'tutor',
      '新智能体-3',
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
      buildExaminerSystem,
      buildDesignerSystem,
    ]) {
      const text = build()
      expect(text.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
      expect(text).toContain('<my_capabilities>')
      expect(text.indexOf('<my_capabilities>')).toBeGreaterThan(text.indexOf(SHARED_AGENT_PREFIX))
    }

    // All three execution voices fully contain SHARED_AGENT_PREFIX (the same shared prefix, byte-identical)
    expect(SHARED_AGENT_PREFIX.startsWith(ALL_AGENTS_COMMON_PREFIX)).toBe(true)
    expect(buildTeacherSystem()).toContain(SHARED_AGENT_PREFIX)
    expect(buildExaminerSystem()).toContain(SHARED_AGENT_PREFIX)
    expect(buildDesignerSystem()).toContain(SHARED_AGENT_PREFIX)
  })

  it('getAgentPromptSections 为所有声部产出结构化的分段，且通用/学习基座段置顶', () => {
    // Tutor turtle: generic execution base + learning execution base + my capabilities + role division
    const tutorSections = getAgentPromptSections('tutor')
    expect(tutorSections.length).toBeGreaterThanOrEqual(4)
    expect(tutorSections.slice(0, 4).map((s) => s.title)).toEqual([
      'Generic execution base',
      'Learning execution base',
      'My capabilities',
      'Role division',
    ])
    expect(tutorSections[0]!.pinned).toBe(true)
    expect(tutorSections[0]!.content.startsWith(ALL_AGENTS_COMMON_PREFIX)).toBe(true)
    expect(tutorSections[0]!.content).toContain('<collaboration_rules>')
    expect(tutorSections[0]!.isCommon).toBe(true)
    expect(tutorSections[1]!.pinned).toBe(true)
    expect(tutorSections[1]!.isCommon).toBe(true)
    expect(tutorSections[1]!.content).toContain('<tool_capabilities>')
    expect(tutorSections[1]!.content).not.toContain('<learning_rules>')
    expect(tutorSections[1]!.content).toContain('<tool_capabilities>')
    expect([tutorSections[0]!.content, tutorSections[1]!.content].join('\n\n').startsWith(SHARED_AGENT_PREFIX)).toBe(true)
    expect(tutorSections[2]!.pinned).toBe(true)
    expect(tutorSections[2]!.content).toContain('<my_capabilities>')

    // Examiner turtle
    const examinerSections = getAgentPromptSections('examiner')
    expect(examinerSections[0]!.title).toBe('Generic execution base')
    expect(examinerSections[0]!.content.startsWith(ALL_AGENTS_COMMON_PREFIX)).toBe(true)
    expect(examinerSections[0]!.content).toContain('<channel_rules>')
    expect(examinerSections[0]!.isCommon).toBe(true)
    expect(examinerSections[1]!.title).toBe('Learning execution base')

    // Each section should have an increasing index and color badge
    for (const s of tutorSections) {
      expect(s.index).toBeGreaterThan(0)
      expect(s.color).toBeTruthy()
      expect(s.badge).toBeTruthy()
      expect(s.content.length).toBeGreaterThan(0)
    }
  })
})
