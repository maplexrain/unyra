import { describe, expect, it } from 'vitest'
import type { AgentPart, Conversation, ConversationMessage, WorkSession } from '../src/agent/types'
import {
  resolveWorkInline,
  workActivityOf,
  workInlineSourceOf,
  type WorkInlineSource,
} from '../src/lib/workInline'

function session(overrides: Partial<WorkSession> = {}): WorkSession {
  const now = 1_000
  return {
    id: 'w-1',
    name: '调研-1',
    roleId: 'tutor',
    roleConversationId: 'c-1',
    status: 'idle',
    runs: 0,
    createdAt: now,
    lastActiveAt: now,
    runtimeMs: 0,
    systemPrompt: '',
    messages: [],
    execTrace: [],
    ...overrides,
  }
}

function assistant(parts: AgentPart[], id = 'm-1'): ConversationMessage {
  return { id, role: 'assistant', parts, ts: 1 }
}

function conversation(id: string, goalId: string, sessions: WorkSession[]): Conversation {
  return {
    id,
    goalId,
    messages: [],
    createdAt: 1,
    updatedAt: 1,
    works: { sessions },
  }
}

describe('resolveWorkInline', () => {
  it('按 name / id 查找；同名时优先有实时轮次的', () => {
    const older = session({ id: 'w-old', name: '同名', lastActiveAt: 20 })
    const live = session({ id: 'w-live', name: '同名', lastActiveAt: 10 })
    const source: WorkInlineSource = {
      sessions: [older, live],
      live: [{ workId: 'w-live', runId: 'r-1', ts: 3, parts: [{ type: 'text', text: '在跑' }] }],
    }
    expect(resolveWorkInline(source, '同名')?.session.id).toBe('w-live')
    expect(resolveWorkInline(source, 'w-old')?.session.id).toBe('w-old')
    expect(resolveWorkInline(source, '没有')).toBeNull()
  })

  it('workInlineSourceOf 按目标收拢 work 账本与实时轮次', () => {
    const a = session({ id: 'w-a', name: 'A' })
    const b = session({ id: 'w-b', name: 'B' })
    const source = workInlineSourceOf(
      [conversation('c-a', 'g-1', [a]), conversation('c-b', 'g-2', [b])],
      [
        { workId: 'w-a', conversationId: 'c-a', runId: 'r-a', ts: 1, parts: [] },
        { workId: 'w-b', conversationId: 'c-b', runId: 'r-b', ts: 2, parts: [] },
      ],
      'g-1',
    )
    expect(source.sessions.map((w) => w.id)).toEqual(['w-a'])
    expect(source.live.map((run) => run.workId)).toEqual(['w-a'])
  })
})

describe('workActivityOf', () => {
  it('实时轮次只取最后一个可见步骤：思考 / execute 标题 / 正文', () => {
    const base = session({ status: 'running', runningSince: 1 })
    expect(workActivityOf(base, { workId: 'w-1', runId: 'r-1', ts: 1, parts: [{ type: 'thinking', text: '先读材料' }] })).toMatchObject({
      kind: 'thinking',
      text: '先读材料',
    })
    expect(
      workActivityOf(base, {
        workId: 'w-1',
        runId: 'r-1',
        ts: 1,
        parts: [{ type: 'tool', id: 't1', name: 'execute', args: '{"description":"整理提纲"}', result: '', ok: true, status: 'running' }],
      }),
    ).toMatchObject({ kind: 'tool', text: '整理提纲' })
    expect(
      workActivityOf(base, {
        workId: 'w-1',
        runId: 'r-1',
        ts: 1,
        parts: [
          { type: 'thinking', text: '想' },
          { type: 'text', text: '第一行\n第二行' },
        ],
      }),
    ).toMatchObject({ kind: 'text', text: '第二行' })
  })

  it('没有实时轮次时退回最后一条 assistant 的最后一步；再退回 issue / 轮次状态', () => {
    const done = session({
      runs: 1,
      messages: [
        assistant([{ type: 'text', text: '旧正文' }], 'm-1'),
        assistant([{ type: 'text', text: '新正文' }, { type: 'tool', id: 't2', name: 'execute', args: '{"description":"收尾"}', result: '', ok: true, status: 'done' }], 'm-2'),
      ],
    })
    expect(workActivityOf(done)).toMatchObject({ kind: 'tool', text: '收尾' })

    const failed = session({ status: 'error', lastIssue: '模型调用失败' })
    expect(workActivityOf(failed)).toMatchObject({ kind: 'idle', text: '模型调用失败', error: true })

    const waiting = session({ status: 'running', runningSince: 2 })
    expect(workActivityOf(waiting)).toMatchObject({ kind: 'idle', text: '正在准备…' })
  })
})

describe('状态行文本', () => {
  it('多行流式内容只留最后一行，单行超长时留末尾', () => {
    const base = session({ status: 'running', runningSince: 1 })
    expect(
      workActivityOf(base, {
        workId: 'w-1',
        runId: 'r-1',
        ts: 1,
        parts: [{ type: 'text', text: '第一行\n第二行\n' }],
      }),
    ).toMatchObject({ text: '第二行' })
    const long = '开头' + 'x'.repeat(500) + '当前末尾'
    expect(workActivityOf(base, {
      workId: 'w-1',
      runId: 'r-1',
      ts: 1,
      parts: [{ type: 'text', text: long }],
    }).text.endsWith('当前末尾')).toBe(true)
  })
})
