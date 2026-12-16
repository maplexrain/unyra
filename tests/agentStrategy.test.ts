import { beforeEach, describe, expect, it } from 'vitest'
import { agentStrategyMessage, normalizeAgentStrategies, strategyDigestOf, strategyPromptOf } from '../src/agent/strategy'
import { normalizeAgentSettings } from '../src/agent/settings'
import { hydrateUserSettings } from '../src/lib/userSettings'

describe('Agent 策略：按 Agent、按层', () => {
  beforeEach(async () => {
    await hydrateUserSettings(null)
  })

  it('导师龟的旧人格 / 文档格式迁成 role / work 两层策略，并保留选中项', () => {
    const settings = normalizeAgentSettings({ persona: 'adhd', docFormat: 'markdown' })
    const strategies = settings.profiles?.tutor?.strategies
    expect(strategies?.role[0]?.label).toBe('导师人格')
    expect(strategies?.role[0]?.selected).toBe('adhd')
    expect(strategies?.work[0]?.label).toBe('文档格式')
    expect(strategies?.work[0]?.selected).toBe('markdown')
    // Built-in options remain, and the injected text comes from the selected one
    expect(strategyPromptOf(settings.profiles?.tutor, 'role')).toContain('ADHD')
    expect(strategyPromptOf(settings.profiles?.tutor, 'role')).not.toContain('不寒暄')
    expect(strategyPromptOf(settings.profiles?.tutor, 'work')).toContain('Plain Markdown')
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
})
