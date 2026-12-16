import { describe, expect, it } from 'vitest'
import type { ChannelMessage } from '../src/agent/types'
import type { AgentProfileId } from '../src/agent/agentProfile'
import {
  GROUP_TRIAGE_RETRY_LIMIT,
  buildGroupTriagePrompt,
  parseGroupTriageOutput,
  setGroupTriageRunner,
  triageGroupMessage,
  triageGroupMessageWithRetry,
} from '../src/learn/roleWork/groupTriage'

const agents = [
  { id: 'tutor' as const, name: '导师龟', duty: '主讲与协调、联网调研与函数图修复' },
  { id: 'dispatcher' as const, name: '助理龟', duty: '接需求、派活、盯进度' },
  { id: 'examiner' as const, name: '做题龟', duty: '试卷命题与判分讲解' },
  { id: 'designer' as const, name: '设计龟', duty: '视频课堂与超级实验室' },
]

const message = (i: number, text = `消息 ${i}`): ChannelMessage => ({
  id: `m${i}`,
  kind: 'group',
  direction: 'in',
  from: { kind: 'user', id: 'u1', name: '用户' },
  to: { kind: 'group', id: 'group', name: '群聊' },
  text,
  ts: 1000 + i,
  goalId: 'g1',
})

describe('群消息调度 agent', () => {
  it('系统提示词先写职责，再列当前群成员名称/id/职责，最后拼最近最多 10 条群聊', () => {
    const recent = Array.from({ length: 14 }, (_, i) => message(i))
    const prompt = buildGroupTriagePrompt({ text: '帮我看看这道题', agents, recent })
    expect(prompt.system).toContain('You are the group-message dispatcher agent')
    expect(prompt.system).toContain('导师龟 (id: tutor): 主讲与协调、联网调研与函数图修复')
    expect(prompt.system).toContain('助理龟 (id: dispatcher)')
    expect(prompt.system).toContain('设计龟 (id: designer)')
    // Keep only the last 10: the first 4 must be dropped, the last one must stay
    expect(prompt.system).not.toContain('消息 3')
    expect(prompt.system).toContain('消息 13')
    expect(prompt.system).toContain('"agentId"')
    expect(prompt.user).toBe('帮我看看这道题')
  })

  it('严格解析结构化输出：只接受成员 id，兼容 JSON 围栏并夹紧 confidence', () => {
    expect(parseGroupTriageOutput('{"agentId":"tutor","reason":"教学问题","confidence":0.8}', ['tutor', 'dispatcher'])).toEqual({
      agentId: 'tutor',
      reason: '教学问题',
      confidence: 0.8,
    })
    expect(
      parseGroupTriageOutput('```json\n{"agentId":"examiner","reason":"出卷","confidence":2}\n```', [
        'tutor',
        'examiner',
      ]),
    ).toMatchObject({ agentId: 'examiner', confidence: 1 })
    expect(parseGroupTriageOutput('{"agentId":"free","reason":"x"}', ['tutor'])).toBeNull()
    expect(parseGroupTriageOutput('不是 JSON', ['tutor'])).toBeNull()
  })

  it('外部智能体也进入分诊候选：合法 id 被接受，未知 id 仍拒绝', async () => {
    const customAgents = [
      ...agents,
      { id: 'coach' as AgentProfileId, name: '作文教练', duty: '批改作文' },
    ]
    setGroupTriageRunner(async () => ({ agentId: 'coach' as AgentProfileId, reason: '写作任务', confidence: 0.7 }))
    const result = await triageGroupMessage({ text: '帮我改作文', agents: customAgents, recent: [] })
    expect(result.agentId).toBe('coach')
    setGroupTriageRunner(null)

    expect(parseGroupTriageOutput('{"agentId":"ghost","reason":"x"}', ['tutor', 'coach' as AgentProfileId])).toBeNull()
  })

  it('测试替换分类器后，triageGroupMessage 原样返回结构化数据', async () => {
    setGroupTriageRunner(async () => ({ agentId: 'tutor', reason: '需要联网查资料', confidence: 0.9 }))
    const result = await triageGroupMessage({ text: '帮我查一下', agents, recent: [] })
    expect(result).toEqual({ agentId: 'tutor', reason: '需要联网查资料', confidence: 0.9 })
    setGroupTriageRunner(null)
  })

  it('分诊规则把调研与修复指向导师', () => {
    const { system } = buildGroupTriagePrompt({ text: '查一下这个 API', agents, recent: [] })
    expect(system).toContain('web research / browser operations / function-plot fixes → tutor')
    expect(system).not.toContain('→ researcher')
    expect(system).not.toContain('→ fixer')
  })

  it('分类失败自动重试，第三次尝试成功即返回', async () => {
    let calls = 0
    setGroupTriageRunner(async () => {
      calls += 1
      if (calls < 3) throw new Error('第一次/第二次失败')
      return { agentId: 'tutor', reason: '教学问题' }
    })
    const result = await triageGroupMessageWithRetry({ text: '帮我看这道题', agents, recent: [] })
    expect(result.agentId).toBe('tutor')
    expect(calls).toBe(3)
    setGroupTriageRunner(null)
  })

  it('首次调用之外重试三次仍失败才抛错，供宿主弹手动选择', async () => {
    let calls = 0
    setGroupTriageRunner(async () => {
      calls += 1
      throw new Error('模型输出不是 JSON')
    })
    await expect(triageGroupMessageWithRetry({ text: '帮我安排一下', agents, recent: [] })).rejects.toThrow(
      '模型输出不是 JSON',
    )
    expect(calls).toBe(1 + GROUP_TRIAGE_RETRY_LIMIT)
    setGroupTriageRunner(null)
  })
})
