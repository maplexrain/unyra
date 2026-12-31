// @vitest-environment happy-dom
/**
 * Execution-base split and prompt redundancy guards.
 *
 * "Generic" means task-general inside Unyra's own role-work agent architecture — NOT
 * harness-agnostic. Role/work collaboration, channel routing, work-session lifecycle,
 * task/delivery protocol, and app/agent operations belong to the generic base for both
 * built-in and external agents. Learning-workspace rules, node/file authoring, and the
 * learning domain API surface belong to the learning execution base (built-in learning
 * roles/work only).
 *
 * Redundant blocks (skill rules, interactive card visual guide, delivery discipline) are
 * single-sourced.
 */
import { describe, expect, it } from 'vitest'
import {
  ALL_AGENTS_COMMON_PREFIX,
  buildDesignerSystem,
  buildExaminerSystem,
  buildTeacherSystem,
  getAgentPromptSections,
} from '../src/learn/ai'
import { buildWorkSystem, workSystemSections } from '../src/learn/ai/workSystem'
import { skillFrontmatterSection } from '../src/agent/skillStore'
import { ROLE_CHANNEL_GUIDE } from '../src/learn/ai/roleWorkGuide'
import { ROLE_TOOL_CAPABILITIES_GUIDE } from '../src/learn/ai/apiPromptSections'
import { apiDocOf } from '../src/agent/sandbox/apiRegistry'

describe('通用执行基座 / 学习执行基座拆分', () => {
  it('role 通用执行基座包含项目 role-work agent 架构，学习基座只保留学习内容', () => {
    const sections = getAgentPromptSections('tutor')
    const generic = sections[0]!.content
    const learning = sections[1]!.content

    expect(generic.startsWith('<agent_common>')).toBe(true)
    expect(generic).toContain('<speaking_style>')
    expect(generic).toContain('<collaboration_rules>')
    expect(generic).toContain('<channel_rules>')
    expect(generic).toContain('<agent_rules>')
    expect(generic).toContain('Math in user-facing text')
    expect(generic).not.toContain('<learning_rules>')
    expect(generic).not.toContain('<tool_capabilities>')
    expect(generic).not.toContain('<my_capabilities>')

    expect(learning).toContain('<tool_capabilities>')
    expect(learning).not.toContain('<learning_rules>')
    expect(learning).not.toContain('<agent_common>')
    expect(learning).not.toContain('<speaking_style>')
    expect(learning).not.toContain('</speaking_style>')
    expect(learning).not.toContain('<collaboration_rules>\n')
    expect(learning).not.toContain('<channel_rules>\n')
  })

  it('三个内置角色的 role 层都拆成通用基座 + 学习基座', () => {
    for (const build of [buildTeacherSystem, buildExaminerSystem, buildDesignerSystem]) {
      const text = build()
      expect(text.startsWith(ALL_AGENTS_COMMON_PREFIX)).toBe(true)
      expect(text).not.toContain('<learning_rules>')
      expect(text).toContain('<speaking_style>')
      expect(text).toContain('<collaboration_rules>')
      expect(text).toContain('<channel_rules>')
      expect(text).toContain('<tool_capabilities>')
    }
    const sections = getAgentPromptSections('tutor')
    expect(sections[0]).toMatchObject({ id: 'tutor-base', title: 'Generic execution base', pinned: true })
    expect(sections[0]!.content).toContain('<collaboration_rules>')
    expect(sections[1]).toMatchObject({ id: 'tutor-learning-base', title: 'Learning execution base', pinned: true })
    expect(sections[1]!.content).toContain('<tool_capabilities>')
    expect(sections[1]!.content).not.toContain('<agent_common>')
  })

  it('外部智能体 role 层拿到相同的通用 role-work 架构，但没有学习基座 / 学习规则 / 压缩规则', () => {
    const external = '外部测试智能体' as never
    const sections = getAgentPromptSections(external)
    expect(sections.map((s) => s.id)).toEqual([`${external}-base`])
    expect(sections[0]!.title).toBe('Generic execution base')
    const content = sections[0]!.content
    expect(content).toBe(getAgentPromptSections('tutor')[0]!.content)
    expect(content).toContain('<agent_common>')
    expect(content).toContain('<speaking_style>')
    expect(content).toContain('<collaboration_rules>')
    expect(content).toContain('<channel_rules>')
    expect(content).toContain('<agent_rules>')
    expect(content).not.toContain('<learning_rules>')
    expect(content).not.toContain('<tool_capabilities>')
    expect(content).not.toContain('<compaction_rules>')
    expect(content).not.toContain('<my_capabilities>')
  })

  it('内置 work 层拆成通用基座 + 学习基座 + 能力段', () => {
    const genericWorkBase = workSystemSections('tutor').base
    expect(genericWorkBase).toContain(ALL_AGENTS_COMMON_PREFIX)
    expect(genericWorkBase).toContain('<work_session>')
    expect(genericWorkBase).toContain('<role>')
    expect(genericWorkBase).toContain('<task_rules>')
    expect(genericWorkBase).toContain('<delivery_rules>')
    expect(genericWorkBase).toContain('<tool_capabilities>')
    expect(genericWorkBase).not.toContain('<learning_rules>')
    expect(genericWorkBase).not.toContain('<files_rules>')
    expect(genericWorkBase).not.toContain('<learning_execution_rules>')

    for (const role of ['tutor', 'examiner', 'designer'] as const) {
      const sections = workSystemSections(role)
      expect(sections.base).toBe(genericWorkBase)
      expect(sections.learningBase).not.toContain('<learning_rules>')
      expect(sections.learningBase).toContain('<files_rules>')
      expect(sections.learningBase).toContain('<learning_execution_rules>')
      expect(sections.learningBase).not.toContain('<agent_common>')
      expect(sections.learningBase).not.toContain('<collaboration_rules>')
      expect(sections.capabilities).toContain('<work_role>')
      expect(buildWorkSystem(role)).toContain(sections.base)
      expect(buildWorkSystem(role)).toContain(sections.learningBase)
    }
  })

  it('外部智能体 work 层拿到通用 role-work 架构，但不含学习规则 / 学习文件规则 / 学习 API', () => {
    const external = '外部测试智能体' as never
    const sections = workSystemSections(external)
    expect(sections.learningBase).toBe('')
    expect(sections.capabilities).toBe('')
    expect(sections.base).toContain('<agent_common>')
    expect(sections.base).toContain('<work_session>')
    expect(sections.base).toContain('<role>')
    expect(sections.base).toContain('<task_rules>')
    expect(sections.base).toContain('<delivery_rules>')
    expect(sections.base).toContain('api.host.send')
    expect(sections.base).not.toContain('<learning_rules>')
    expect(sections.base).not.toContain('<files_rules>')
    expect(sections.base).not.toContain('<learning_execution_rules>')
    expect(sections.base).not.toContain('api.node')
    expect(sections.base).not.toContain('api.chat')
    expect(sections.base).not.toContain('@docs/')
  })
})

describe('提示词冗余收敛', () => {
  it('skill 使用规则只在工作层注入一次，frontmatter 段不再重复规则', () => {
    const work = buildWorkSystem('tutor')
    expect(work.match(/Only minimal skill frontmatter is injected/g)?.length).toBe(1)
    expect(work.match(/<skill_rules>/g)?.length).toBe(1)
    const fm = skillFrontmatterSection('tutor')
    expect(fm).toContain('<skill dir=')
    expect(fm).not.toContain('Available skills')
    expect(fm).not.toContain('Only minimal skill frontmatter')
  })

  it('interactive 完整视觉规范只在 help 文档，role 常驻只留压缩摘要与 help 指针', () => {
    expect(ROLE_CHANNEL_GUIDE).toContain('action surface')
    expect(ROLE_CHANNEL_GUIDE).toContain('api.chat.send.__help()')
    expect(ROLE_CHANNEL_GUIDE).not.toContain('bare `<input type="file">`')
    expect(ROLE_CHANNEL_GUIDE).not.toContain('ring-2 ring-seal')
    expect(ROLE_TOOL_CAPABILITIES_GUIDE).not.toContain('Visual quality:')
    expect(ROLE_TOOL_CAPABILITIES_GUIDE).toContain('api.chat.send.__help()')
    const usage = apiDocOf('chat.send')?.usage ?? ''
    expect(usage).toContain('bare `<input type="file">`')
    expect(usage).toContain('ring-2 ring-seal')
  })

  it('work 工作纪律不再泄露 role 视角，参考分组规则由学习执行规则单源定义', () => {
    const work = buildWorkSystem('tutor')
    const discipline = work.slice(work.indexOf('<work_discipline>'), work.indexOf('</work_discipline>'))
    expect(discipline).not.toContain('suggest the learner')
    expect(discipline).not.toContain('when dispatching group creation')
    expect(discipline).not.toContain('require work to create')
    expect(work.match(/Reference materials \(cited web pages/g)?.length).toBe(1)
    expect(work).toContain('always get one summary group')
  })

  it('delivery 详细字段与路径规则只在交付纪律 / help 一处展开', () => {
    expect(ROLE_TOOL_CAPABILITIES_GUIDE).not.toContain('Ledger granularity:')
    expect(ROLE_TOOL_CAPABILITIES_GUIDE).not.toContain('Path format:')
    expect(ROLE_TOOL_CAPABILITIES_GUIDE).toContain('api.delivery.submit.__help()')
    expect(buildWorkSystem('tutor').match(/deliveryAccepted \{ attached/g)?.length).toBe(1)
  })

  it('首轮常驻提示词体量红线：每个 role / work 文本不超过 30k 字符', () => {
    for (const text of [buildTeacherSystem(), buildExaminerSystem(), buildDesignerSystem()]) {
      expect(text.length).toBeLessThanOrEqual(30000)
    }
    for (const role of ['tutor', 'examiner', 'designer'] as const) {
      expect(buildWorkSystem(role).length).toBeLessThanOrEqual(30000)
    }
  })
})
