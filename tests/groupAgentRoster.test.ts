import { describe, expect, it } from 'vitest'
import { groupAgentsOf } from '../src/components/learn/workspace/groupAgentRoster'

describe('群聊成员自动注册', () => {
  it('内置 role 按注册顺序在前，外部智能体按目录顺序动态追加', () => {
    const roster = groupAgentsOf({
      agentNames: { tutor: ' 我的导师 ' },
      agentAvatarIds: { coach: 'palette' },
      externalAgents: [
        { id: 'coach', name: '作文教练', bio: '批改作文，盯住结构问题' },
        { id: 'tutor', name: '不该出现的重名' },
      ],
      voiceStats: { coach: { running: true, hasAsk: false } },
    })

    // 女娲龟暂时下线（2026-12-03 上线前内部注释掉注册），团队名册只剩 6 位内置 + 1 位外部
    expect(roster.slice(0, 6).map((a) => a.id)).toEqual([
      'tutor',
      'dispatcher',
      'examiner',
      'designer',
      'researcher',
      'fixer',
    ])
    expect(roster).toHaveLength(7)

    expect(roster[0]).toMatchObject({ id: 'tutor', name: '我的导师' })
    const coach = roster.find((a) => (a.id as string) === 'coach')!
    expect(coach).toMatchObject({
      name: '作文教练',
      duty: '批改作文，盯住结构问题',
      avatarId: 'palette',
      running: true,
    })
  })

  it('外部智能体没有简介时用名字作职责，名字仍可被用户覆盖', () => {
    const roster = groupAgentsOf({
      agentNames: { quiet: '静默代理' },
      agentAvatarIds: {},
      externalAgents: [{ id: 'quiet', name: '原名' }],
      voiceStats: {},
    })

    expect(roster.find((a) => (a.id as string) === 'quiet')).toMatchObject({
      name: '静默代理',
      duty: '原名',
      running: false,
    })
  })
})
