import { afterEach, describe, expect, it } from 'vitest'
import type { ChannelMessage } from '../src/agent/types'
import type { AgentProfileId } from '../src/agent/agentProfile'
import {
  GROUP_TRIAGE_CONTEXT_LIMIT,
  GROUP_TRIAGE_RETRY_LIMIT,
  buildGroupTriagePrompt,
  createGroupDelegationRecord,
  parseGroupTriageOutput,
  prepareGroupTriageMessages,
  resetGroupTriageSummaryCache,
  setGroupHistorySummarizer,
  setGroupTriageRunner,
  triageGroupMessage,
  triageGroupMessageWithRetry,
} from '../src/learn/roleWork/groupTriage'

const agents = [
  { id: 'tutor' as const, name: '导师龟', duty: '主讲与协调、联网调研与函数图修复' },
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
  afterEach(() => {
    setGroupHistorySummarizer(null)
    resetGroupTriageSummaryCache()
  })

  it('系统提示词保持静态，全量群聊历史进入 messages（稳定前缀便于缓存命中）', () => {
    const history = Array.from({ length: 14 }, (_, i) => message(i))
    const prompt = buildGroupTriagePrompt({ text: '帮我看看这道题', agents, history })
    expect(prompt.system).toContain('You are the group-message dispatcher agent')
    expect(prompt.system).toContain('导师龟 (id: tutor): 主讲与协调、联网调研与函数图修复')
    expect(prompt.system).toContain('做题龟 (id: examiner)')
    expect(prompt.system).not.toContain('助理龟')
    expect(prompt.system).toContain('设计龟 (id: designer)')
    // System stays static: no per-call history, so the prefix is identical across dispatches.
    expect(prompt.system).not.toContain('消息 3')
    expect(prompt.system).not.toContain('消息 13')
    expect(prompt.system).toContain('"agentId"')
    expect(prompt.user).toBe('帮我看看这道题')
    const contents = prompt.messages.map((m) => (typeof m.content === 'string' ? m.content : ''))
    expect(prompt.messages[0]?.role).toBe('system')
    expect(prompt.messages[1]?.role).toBe('user')
    expect(prompt.messages[1]?.content).toContain('消息 0')
    expect(contents.join('\n')).toContain('消息 3')
    expect(contents.join('\n')).toContain('消息 13')
    expect(contents[contents.length - 1]).toBe('帮我看看这道题')
    expect(prompt.messages).toHaveLength(history.length + 2)
  })

  it('上下文不超过 10 万 token 时原样保留全量历史，不调用摘要压缩', async () => {
    let calls = 0
    setGroupHistorySummarizer(async () => {
      calls += 1
      return '不应被调用'
    })
    resetGroupTriageSummaryCache()
    const history = Array.from({ length: 6 }, (_, i) => message(i))
    const prepared = await prepareGroupTriageMessages({ text: '现在的消息', agents, history, goalId: 'g-small' })
    expect(prepared.compressed).toBe(false)
    expect(prepared.summary).toBeUndefined()
    expect(prepared.contextTokens).toBeGreaterThan(0)
    expect(prepared.contextTokens).toBeLessThanOrEqual(GROUP_TRIAGE_CONTEXT_LIMIT)
    expect(prepared.messages).toHaveLength(history.length + 2)
    expect(calls).toBe(0)
  })

  it('超过 10 万 token 时提取历史摘要并压缩，摘要按目标缓存、新增消息增量刷新', async () => {
    const big = 'x'.repeat(40_000)
    const history = Array.from({ length: 14 }, (_, i) => message(i, `${i} ${big}`))
    let calls = 0
    const bases: Array<string | undefined> = []
    setGroupHistorySummarizer(async ({ previousSummary, history: chunk }) => {
      calls += 1
      bases.push(previousSummary)
      return `摘要#${calls} 覆盖 ${chunk.length} 条`
    })
    resetGroupTriageSummaryCache()
    const first = await prepareGroupTriageMessages({ text: '帮我处理', agents, history, goalId: 'g-big' })
    expect(first.compressed).toBe(true)
    expect(first.summary).toContain('摘要#')
    expect(first.messages[1]?.content).toContain('摘要#')
    expect(first.messages.length).toBeLessThan(history.length + 2)
    expect(first.messages[first.messages.length - 1]?.content).toBe('帮我处理')
    expect(first.contextTokens).toBeLessThan(120_000)
    expect(calls).toBeGreaterThan(0)
    const callsAfterFirst = calls

    // Same history again: cached summary is reused, no new summarization.
    const again = await prepareGroupTriageMessages({ text: '再问一次', agents, history, goalId: 'g-big' })
    expect(again.compressed).toBe(true)
    expect(calls).toBe(callsAfterFirst)

    // New message appended: only the delta is summarized, with the previous summary as base.
    const extended = [...history, message(99, `最新 ${big}`)]
    const next = await prepareGroupTriageMessages({ text: '继续', agents, history: extended, goalId: 'g-big' })
    expect(next.compressed).toBe(true)
    expect(calls).toBeGreaterThan(callsAfterFirst)
    expect(bases.some((base) => typeof base === 'string' && base.includes('摘要#'))).toBe(true)
  })

  it('摘要模型失败时回退到本地摘要，不阻塞调度', async () => {
    const big = 'y'.repeat(40_000)
    const history = Array.from({ length: 14 }, (_, i) => message(i, `${i} ${big}`))
    setGroupHistorySummarizer(async () => {
      throw new Error('summary model down')
    })
    resetGroupTriageSummaryCache()
    const prepared = await prepareGroupTriageMessages({ text: '路由', agents, history, goalId: 'g-fallback' })
    expect(prepared.compressed).toBe(true)
    expect(prepared.summary).toContain('User')
    expect(prepared.messages[0]?.role).toBe('system')
  })

  it('严格解析结构化输出：只接受成员 id，兼容 JSON 围栏并夹紧 confidence', () => {
    expect(parseGroupTriageOutput('{"agentId":"tutor","reason":"教学问题","confidence":0.8}', ['tutor', 'examiner'])).toEqual({
      agentId: 'tutor',
      reason: '教学问题',
      confidence: 0.8,
    })
    expect(
      parseGroupTriageOutput('{"agentId":"tutor","reply":"选择 导师龟：这条消息在问教学问题","confidence":0.8}', ['tutor']),
    ).toEqual({
      agentId: 'tutor',
      reply: '选择 导师龟：这条消息在问教学问题',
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
    expect(system).toContain('web research / browser operations / function-plot fixes')
    expect(system).toContain('web research / browser operations / function-plot fixes / general non-teaching requests')
    expect(system).not.toContain('→ researcher')
    expect(system).not.toContain('→ fixer')
    // The retired dispatcher role is no longer named as a routing target
    expect(system).not.toContain('assistant turtle')
    expect(system).not.toContain('助理龟')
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

  it('委派记录包含一句话 reply 与上下文占用指标，缺省 reply 时回退到默认说明', () => {
    const input = { text: '帮我看这道题', agents, history: [message(0)] }
    const record = createGroupDelegationRecord(
      input,
      { id: 'tutor', name: '导师龟' },
      { agentId: 'tutor', reply: '选择 导师龟：这道题在问教学问题', contextTokens: 1234, contextWindow: 128000, compressed: true },
    )
    expect(record).toMatchObject({
      agentId: 'tutor',
      agentName: '导师龟',
      reply: '选择 导师龟：这道题在问教学问题',
      contextTokens: 1234,
      contextWindow: 128000,
      compressed: true,
    })
    expect(record.ts).toBeGreaterThan(0)
    const fallback = createGroupDelegationRecord(
      input,
      { id: 'tutor', name: '导师龟' },
      { agentId: 'tutor' },
    )
    expect(fallback.reply).toContain('导师龟')
    expect(fallback.contextTokens).toBeGreaterThan(0)
  })
})
