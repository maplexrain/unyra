import { beforeEach, describe, expect, it } from 'vitest'
import {
  agentStrategyMessage,
  agentStrategyViewOf,
  applyAgentStrategySelection,
  normalizeAgentStrategies,
  strategyDigestOf,
  strategyPromptOf,
} from '../src/agent/strategy'
import { normalizeAgentSettings } from '../src/agent/settings'
import { hydrateUserSettings } from '../src/lib/userSettings'

describe('Agent 策略：按 Agent、按层', () => {
  beforeEach(async () => {
    await hydrateUserSettings(null)
  })

  it('导师龟的旧人格 / 文档格式迁成 role / work 两层策略，并保留选中项', () => {
    const settings = normalizeAgentSettings({ persona: 'adhd', docFormat: 'markdown' })
    const strategies = settings.profiles?.tutor?.strategies
    expect(strategies?.role[0]?.label).toBe('Tutor persona')
    expect(strategies?.role[0]?.selected).toBe('adhd')
    expect(strategies?.work[0]?.label).toBe('Document format')
    expect(strategies?.work[0]?.selected).toBe('markdown')
    // Built-in options remain, and the injected text comes from the selected one
    expect(strategyPromptOf(settings.profiles?.tutor, 'role')).toContain('ADHD')
    expect(strategyPromptOf(settings.profiles?.tutor, 'role')).not.toContain('不寒暄')
    expect(strategyPromptOf(settings.profiles?.tutor, 'work')).toContain('Plain Markdown')
  })

  it('旧设置里持久化的中文内置策略指令会刷新为英文，展示字段保留本地化键，自定义项保留', () => {
    const settings = normalizeAgentSettings({
      profiles: {
        tutor: {
          strategies: {
            role: [
              {
                id: 'persona',
                label: '导师人格',
                description: '导师在对话里的性格、语气与教学方式',
                selected: 'standard',
                options: [
                  { id: 'standard', label: '标准导师', short: '标准', description: '耐心的讲解者', instruction: '【导师人格 · 标准】中文旧指令' },
                  { id: 'mine', label: '自定义', instruction: '自定义指令' },
                ],
              },
              {
                id: 'custom-class',
                label: '自定义类别',
                options: [{ id: 'x', label: 'X', instruction: 'X 指令' }],
                selected: 'x',
              },
            ],
            work: [
              {
                id: 'doc-format',
                label: '文档格式',
                description: '导师派出的 work 写教学文档时的排版方式',
                selected: 'markdown',
                options: [
                  { id: 'markdown', label: '纯 Markdown', short: 'Markdown', description: '只用 Markdown 语法（含 LaTeX / plot），最大兼容', instruction: '【文档格式 · 纯 Markdown】中文旧指令' },
                ],
              },
            ],
          },
        },
      },
    })
    const role = settings.profiles?.tutor?.strategies?.role[0]
    expect(role?.label).toBe('导师人格')
    expect(role?.options[0]).toMatchObject({
      id: 'standard',
      label: 'Standard Tutor',
      short: 'Standard',
      description: 'A patient explainer',
    })
    expect(role?.options[0]?.instruction).toContain('[Tutor persona · Standard | Patient explainer]')
    expect(role?.options[1]).toMatchObject({ id: 'mine', label: '自定义', instruction: '自定义指令' })
    expect(settings.profiles?.tutor?.strategies?.role[1]?.label).toBe('自定义类别')
    const work = settings.profiles?.tutor?.strategies?.work[0]
    expect(work?.options[0]?.instruction).toContain('[Document format · Plain Markdown]')
  })

  it('策略只属于拥有它的 Agent：没策略的 Agent 不继承导师那套', () => {
    const settings = normalizeAgentSettings({
      profiles: {
        tutor: { strategies: undefined },
        examiner: { name: '做题龟' },
      },
    })
    expect(settings.profiles?.tutor?.strategies?.role.length).toBeGreaterThan(0)
    expect(settings.profiles?.examiner?.strategies).toBeUndefined()
  })

  it('策略类 / 具体策略白名单：空壳、重复 id、失联的 selected 都被夹回', () => {
    const set = normalizeAgentStrategies({
      role: [
        {
          id: 'voice',
          label: '语气',
          selected: 'missing',
          options: [
            { id: 'a', label: 'A', instruction: '说 A' },
            { id: 'a', label: '重复', instruction: '重复' },
            { id: 'b', label: 'B', instruction: '   ' },
          ],
        },
        { id: 'voice', label: '重复类', options: [{ id: 'x', label: 'X', instruction: 'x' }] },
        { id: 'empty', label: '空类', options: [] },
      ],
      work: [],
    })
    expect(set?.role).toHaveLength(1)
    expect(set?.role[0].selected).toBe('a')
    expect(set?.role[0].options).toEqual([{ id: 'a', label: 'A', instruction: '说 A' }])
    expect(set?.work).toEqual([])
  })

  it('切换摘要只看层与选中项；追加消息带注入标记而不是普通聊天', () => {
    const profile = {
      strategies: {
        role: [
          {
            id: 'voice',
            label: '语气',
            selected: 'b',
            options: [
              { id: 'a', label: 'A', instruction: '说 A' },
              { id: 'b', label: 'B', instruction: '说 B' },
            ],
          },
        ],
        work: [],
      },
    }
    expect(strategyDigestOf(profile, 'role')).toBe('voice=b')
    expect(strategyPromptOf(profile, 'role')).toContain('说 B')
    const msg = agentStrategyMessage(profile, 'role', 1, 'u1')
    expect(msg).toMatchObject({
      role: 'assistant',
      hidden: true,
      inject: 'prompt',
      agentStrategy: 'role:voice=b',
    })
    expect(msg?.parts[0]).toMatchObject({ type: 'text' })
  })

  it('Agent 自设策略：按 role/work 层校验 class/option，并返回可写回的完整策略集', () => {
    const profile = normalizeAgentSettings({}).profiles?.tutor
    const view = agentStrategyViewOf(profile)
    expect(view.role[0]).toMatchObject({ id: 'persona', selected: 'standard' })
    expect(view.role[0].options.find((option) => option.id === 'standard')?.selected).toBe(true)
    expect(view.work[0]).toMatchObject({ id: 'doc-format' })

    const applied = applyAgentStrategySelection(profile, {
      role: { persona: 'adhd' },
      work: { 'doc-format': 'markdown' },
    })
    expect(applied.ok).toBe(true)
    if (!applied.ok) return
    expect(applied.changed).toEqual([
      { layer: 'role', classId: 'persona', optionId: 'adhd' },
      { layer: 'work', classId: 'doc-format', optionId: 'markdown' },
    ])
    expect(applied.strategies.role[0].selected).toBe('adhd')
    expect(applied.strategies.work[0].selected).toBe('markdown')
    // The original profile is not mutated by validation.
    expect(profile?.strategies?.role[0].selected).toBe('standard')
  })

  it('Agent 自设策略拒绝未知层 / 类 / 选项与空操作', () => {
    const profile = normalizeAgentSettings({}).profiles?.tutor
    expect(applyAgentStrategySelection(profile, { mood: { persona: 'adhd' } })).toMatchObject({ ok: false })
    expect(applyAgentStrategySelection(profile, { role: { missing: 'x' } })).toMatchObject({ ok: false })
    expect(applyAgentStrategySelection(profile, { role: { persona: 'missing' } })).toMatchObject({ ok: false })
    expect(applyAgentStrategySelection(profile, { role: { persona: 'standard' } })).toMatchObject({ ok: false })
    expect(applyAgentStrategySelection(profile, null)).toMatchObject({ ok: false })
  })
})
