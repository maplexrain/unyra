import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '../src/i18n'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import { relayBookOf } from '../src/lib/relayStore'
import {
  WORKFLOW_RELAY_TAG,
  uniqueWorkflowRelayName,
  workflowDispatchText,
  workflowSkillOf,
  writeWorkflowRelay,
} from '../src/learn/roleWork/workflowRelay'

afterEach(() => {
  setLocale('zh')
})

const goalStore = (): LearnStore => ({
  ...emptyLearnStore(),
  activeGoalId: 'g1',
  goals: [{ id: 'g1', title: '微积分', question: '微积分', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
})

const builtinRow = { id: 'outline', name: 'Generate structure', tier: 'builtin' as const }
const customRow = { id: 'wf_custom', name: '我的流程', tier: 'global' as const }

describe('工作流启动数据走数据中转站', () => {
  it('写入一条 wf.* 条目：描述、标签、启动数据齐全，store 被写回', () => {
    const store = goalStore()
    const out = writeWorkflowRelay({
      store,
      goalId: 'g1',
      row: builtinRow,
      params: { target: 'n1', language: 'zh', topic: '极限' },
      nodeId: 'n1',
      hint: '定位句',
      now: 1_700_000_000_000,
    })
    expect('error' in out).toBe(false)
    if ('error' in out) return
    expect(out.name.startsWith('wf.outline.')).toBe(true)
    expect(out.name.length).toBeLessThanOrEqual(64)
    expect(out.store).not.toBe(store)
    const record = relayBookOf(out.store, 'g1')[out.name]
    expect(record).toBeTruthy()
    expect(record.description).toContain('Generate structure')
    expect(record.tags).toEqual([WORKFLOW_RELAY_TAG, 'outline'])
    expect(record.data).toMatchObject({
      workflow: 'outline',
      label: 'Generate structure',
      relayName: out.name,
      skill: 'workflow-outline',
      params: { target: 'n1', language: 'zh', topic: '极限' },
      nodeId: 'n1',
      targetNodeId: 'n1',
      topic: '极限',
      hint: '定位句',
    })
    // create 日志由 relay 自动记，操作者是宿主（用户点了一下，但不是用户手输）
    expect(record.logs.at(-1)?.op).toBe('create')
    expect(record.logs.at(-1)?.actor.kind).toBe('host')
  })

  it('同一毫秒连点也不会互相覆盖：索引名唯一、条目都在', () => {
    let store = goalStore()
    const names: string[] = []
    for (let i = 0; i < 40; i += 1) {
      const out = writeWorkflowRelay({ store, goalId: 'g1', row: builtinRow, params: { target: `n${i}` }, now: 1_700_000_000_000 })
      expect('error' in out).toBe(false)
      if ('error' in out) return
      names.push(out.name)
      store = out.store
    }
    expect(new Set(names).size).toBe(names.length)
    const book = relayBookOf(store, 'g1')
    expect(Object.keys(book)).toHaveLength(40)
    for (const name of names) expect(book[name]).toBeTruthy()
  })

  it('名字格式稳定：wf.<工作流>.<时间+随机后缀>，已占用的候选会换一个', () => {
    const now = 1_700_000_000_000
    const first = uniqueWorkflowRelayName({}, 'file-content', now)
    expect(first).toMatch(/^wf\.file-content\.[a-z0-9]+$/)
    const taken = { [first]: {} }
    const second = uniqueWorkflowRelayName(taken, 'file-content', now)
    expect(second).not.toBe(first)
    expect(uniqueWorkflowRelayName({}, 'exam-grade', now).startsWith('wf.exam-grade.')).toBe(true)
  })

  it('注册型工作流没有 skill 字段，消息按"对应流程"指路', () => {
    const out = writeWorkflowRelay({ store: goalStore(), goalId: 'g1', row: customRow, params: { topic: '极限' } })
    expect('error' in out).toBe(false)
    if ('error' in out) return
    const record = relayBookOf(out.store, 'g1')[out.name]
    expect(record.data).not.toHaveProperty('skill')
    const text = workflowDispatchText({ label: customRow.name, name: out.name, skill: null })
    expect(text).toContain(out.name)
    expect(text).toContain('对应流程')
    expect(text).not.toContain('skill「')
  })

  it('中转站满时返回可读错误，不静默丢数据', () => {
    const store = goalStore()
    const full = { ...store, relay: { g1: {} } }
    // 200 条上限：直接塞满
    const book: Record<string, unknown> = {}
    for (let i = 0; i < 200; i += 1) {
      book[`k${i}`] = { name: `k${i}`, description: '', tags: [], data: i, createdAt: 1, updatedAt: 1, revision: 1, logs: [] }
    }
    const out = writeWorkflowRelay({ store: { ...full, relay: { g1: book as never } }, goalId: 'g1', row: builtinRow })
    expect('error' in out).toBe(true)
    if ('error' in out) expect(out.error).toContain('Relay is full')
  })

  it('消息只说：哪个工作流 + 哪个索引名 + 按哪个 skill 执行', () => {
    setLocale('zh')
    const text = workflowDispatchText({ roleName: '导师龟', label: '生成结构', name: 'wf.outline.abc123', skill: 'workflow-outline' })
    expect(text.startsWith('@导师龟 ')).toBe(true)
    expect(text).toContain('生成结构')
    expect(text).toContain('wf.outline.abc123')
    expect(text).toContain('api.relay.get({ name: "wf.outline.abc123" })')
    expect(text).toContain('workflow-outline')
    // 不再把参数铺进消息
    expect(text).not.toContain('启动参数')
    expect(text).not.toContain('{{')
  })

  it('英文文案同样引用索引名与 skill', () => {
    setLocale('en')
    const text = workflowDispatchText({ roleName: 'TutorTurtle', label: 'Start lecture', name: 'wf.exam.xyz', skill: 'workflow-exam' })
    expect(text.startsWith('@TutorTurtle ')).toBe(true)
    expect(text).toContain('wf.exam.xyz')
    expect(text).toContain('api.relay.get({ name: "wf.exam.xyz" })')
    expect(text).toContain('workflow-exam')
  })

  it('内置工作流映射到 workflow-<id>，注册型为 null', () => {
    expect(workflowSkillOf(builtinRow)).toBe('workflow-outline')
    expect(workflowSkillOf(customRow)).toBeNull()
  })
})