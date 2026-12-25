import { describe, expect, it } from 'vitest'
import type { ChannelMessage } from '../src/agent/types'
import { formatChannelMessage, liveTextOf } from '../src/learn/mobileChat/format'
import { buildThread } from '../src/learn/mobileChat/read'
import { registerMobileAskWaiter, submitMobileAsk } from '../src/learn/mobileChat/runtime'
import { appendGroupMessage } from '../src/learn/groupChat'
import { applyGoalUpdate } from '../src/learn/mobileChat/goals'
import { listMobileGlosses } from '../src/learn/mobileChat/glosses'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { MobileAgentMember } from '../src/learn/mobileChat/roster'
import type { LearnStore } from '../src/learn/types'

const agents: MobileAgentMember[] = [
  { id: 'tutor', name: '小导师', duty: '教学', aliases: ['导师龟'], avatarId: 'turtle' },
]

function msg(overrides: Partial<ChannelMessage>): ChannelMessage {
  return {
    id: 'm1',
    kind: 'user',
    direction: 'out',
    from: { kind: 'role', id: 'tutor', name: 'Tutor' },
    to: { kind: 'user', id: 'user', name: '用户' },
    text: '',
    ts: 1000,
    ...overrides,
  }
}

describe('mobileChat formatChannelMessage', () => {
  it('maps plain channel messages, brief/detail split, attachments and suggestions', () => {
    const out = formatChannelMessage(
      'group:g1',
      msg({
        text: '简要说明\n---\n详细内容第二层',
        suggest: ['再详细点', '  '],
        attachments: {
          images: [{ id: 'img1', rel: 'a.png', name: '截图.png', mime: 'image/png', bytes: 2048, width: 800, height: 600 }],
          files: [{ name: 'notes.md', bytes: 12345, chars: 400, truncated: true }],
        },
        extra: { title: '附件说明', text: '补充上下文' },
      }),
      agents,
    )
    expect(out.sender).toBe('agent')
    expect(out.roleId).toBe('tutor')
    expect(out.senderName).toBe('小导师')
    expect(out.kind).toBe('text')
    expect(out.text).toBe('简要说明')
    expect(out.detail).toBe('详细内容第二层')
    expect(out.images).toEqual([
      { id: 'img1', rel: 'a.png', name: '截图.png', mime: 'image/png', bytes: 2048, width: 800, height: 600 },
    ])
    expect(out.files).toEqual([{ name: 'notes.md', bytes: 12345, chars: 400, truncated: true }])
    expect(out.suggestions).toEqual(['再详细点'])
    expect(out.extra).toEqual({ title: '附件说明', text: '补充上下文' })
  })

  it('keeps user messages as right-side user bubbles', () => {
    const out = formatChannelMessage(
      'private:cv1',
      msg({ from: { kind: 'user', id: 'user', name: '小明' }, text: '你好' }),
      agents,
    )
    expect(out.sender).toBe('user')
    expect(out.senderId).toBe('user')
    expect(out.senderName).toBe('小明')
    expect(out.roleId).toBeUndefined()
    expect(out.text).toBe('你好')
  })

  it('normalizes setting-change cards', () => {
    const out = formatChannelMessage(
      'private:cv1',
      msg({
        text: '已调整外观设置',
        setting: {
          id: 's1',
          moduleId: 'appearance',
          moduleTitle: '外观',
          description: '切换到深色模式',
          patch: { theme: 'dark', fontScale: 1.2 },
          status: 'applied',
        },
      }),
      agents,
    )
    expect(out.kind).toBe('setting')
    expect(out.title).toBe('外观')
    expect(out.status).toBe('applied')
    expect(out.text).toBe('切换到深色模式')
    expect(out.badge).toBeTruthy()
    expect(out.detail).toContain('theme: dark')
    expect(out.detail).toContain('fontScale: 1.2')
  })

  it('normalizes structured ask cards with question options in detail', () => {
    const out = formatChannelMessage(
      'group:g1',
      msg({
        ask: {
          id: 'a1',
          form: {
            title: '确认学习方向',
            questions: [
              {
                id: 'q1',
                type: 'single',
                prompt: '先学哪一块？',
                options: [
                  { id: 'o1', label: '基础语法' },
                  { id: 'o2', label: '项目实战' },
                ],
              },
            ],
          },
          expiresAt: 9999,
          status: 'pending',
        },
      }),
      agents,
    )
    expect(out.kind).toBe('ask')
    expect(out.title).toBe('确认学习方向')
    expect(out.status).toBe('pending')
    expect(out.text).toBe('先学哪一块？')
    expect(out.detail).toContain('基础语法')
    expect(out.detail).toContain('项目实战')
    expect(out.badge).toBeTruthy()
  })

  it('normalizes delivery ledgers with files and sources', () => {
    const out = formatChannelMessage(
      'group:g1',
      msg({
        text: '交付完成',
        workKind: 'handoff',
        delivery: {
          files: [{ path: 'docs/笔记.md', action: 'created', note: '初稿', goalId: 'g1', nodeId: 'n1' }],
          sources: [{ title: '参考链接', url: 'https://example.com' }],
        },
      }),
      agents,
    )
    expect(out.kind).toBe('delivery')
    expect(out.badge).toBeTruthy()
    expect(out.delivery?.files).toEqual([{ path: 'docs/笔记.md', action: 'created', note: '初稿' }])
    expect(out.delivery?.sources).toEqual([{ title: '参考链接', url: 'https://example.com' }])
  })

  it('extracts text parts for live streaming bubbles', () => {
    expect(
      liveTextOf([
        { type: 'thinking', text: '忽略我' },
        { type: 'text', text: '正在 ' },
        { type: 'tool', text: '调用工具' },
        { type: 'text', text: '生成回复' },
      ]),
    ).toBe('正在 生成回复')
    expect(liveTextOf(undefined)).toBe('')
  })
})

describe('mobileChat group thread and incremental sync', () => {
  it('keeps comment-thread replies out of the first-level group stream and supports since filtering', () => {
    appendGroupMessage(
      msg({
        id: 'root-1',
        kind: 'group',
        goalId: 'g-thread-test',
        from: { kind: 'role', id: 'tutor', name: 'Tutor' },
        text: '主消息',
        ts: 1000,
      }),
    )
    appendGroupMessage(
      msg({
        id: 'comment-1',
        kind: 'group',
        goalId: 'g-thread-test',
        from: { kind: 'role', id: 'tutor', name: 'Tutor' },
        text: '评论线程回复',
        ts: 1500,
        threadRootId: 'root-1',
      }),
    )
    appendGroupMessage(
      msg({
        id: 'root-2',
        kind: 'group',
        goalId: 'g-thread-test',
        from: { kind: 'role', id: 'tutor', name: 'Tutor' },
        text: '更新消息',
        ts: 2000,
      }),
    )
    const store = {
      goals: [{ id: 'g-thread-test', title: '目标', updatedAt: 2000 }],
      conversations: [],
      activeGoalId: 'g-thread-test',
    } as unknown as LearnStore
    const full = buildThread(store, 'group:g-thread-test')
    expect(full.messages.map((m) => m.id)).toEqual(['root-1', 'root-2'])
    const incremental = buildThread(store, 'group:g-thread-test', 1000)
    expect(incremental.messages.map((m) => m.id)).toEqual(['root-2'])
  })

  it('creates a goal through applyGoalUpdate and reports its generated id', () => {
    const store = {
      goals: [{ id: 'g-old', title: '旧目标', updatedAt: 1 }],
      conversations: [],
      activeGoalId: 'g-old',
    } as unknown as LearnStore
    const outcome = applyGoalUpdate(store, { goalId: '', action: 'create', title: ' 移动端新目标 ' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.createdGoalId).toBeTruthy()
    const goals = (outcome.store.goals ?? []) as unknown as { id: string; title: string }[]
    expect(goals).toHaveLength(2)
    expect(goals.find((g) => g.id === outcome.createdGoalId)?.title).toBe('移动端新目标')
    expect(applyGoalUpdate(store, { goalId: '', action: 'create', title: '   ' }).ok).toBe(false)
  })

  it('renames a goal through applyGoalUpdate; a blank rename keeps the original title', () => {
    const store = {
      ...emptyLearnStore(),
      goals: [{ id: 'g1', title: '旧目标名', updatedAt: 1 }],
      activeGoalId: 'g1',
    } as unknown as LearnStore

    const renamed = applyGoalUpdate(store, { goalId: 'g1', action: 'rename', title: '  高等数学  ' })
    expect(renamed.ok).toBe(true)
    if (!renamed.ok) return
    expect((renamed.store.goals ?? []).find((g) => g.id === 'g1')?.title).toBe('高等数学')

    // Blank / whitespace-only rename is rejected: the stored title is not wiped or replaced by a default name
    const blank = applyGoalUpdate(renamed.store, { goalId: 'g1', action: 'rename', title: '   ' })
    expect(blank.ok).toBe(false)
    expect((renamed.store.goals ?? []).find((g) => g.id === 'g1')?.title).toBe('高等数学')
  })

  it('flattens goal knowledge into mobile gloss entries with threads and primary gloss', () => {
    const store = {
      goals: [{ id: 'g1', title: '目标一', createdAt: 1, updatedAt: 2 }],
      knowledge: {
        g1: [
          {
            id: 'k-old',
            term: '旧条目',
            summary: '',
            createdAt: 50,
            annotation: {
              id: 'a1',
              term: '旧条目',
              body: '**释义**',
              primaryGlossId: 'gl-wise',
              glosses: [
                { id: 'gl-word', body: '单词释义', kind: 'word', source: 'ai', createdAt: 60 },
                {
                  id: 'gl-wise',
                  body: '句子释义',
                  kind: 'sentence',
                  source: 'manual',
                  createdAt: 70,
                  thread: [{ role: 'user', content: '追问', at: 80 }],
                },
              ],
            },
            sourceTitle: '文档 A',
            sourceNodeId: 'n1',
          },
          {
            id: 'k-plain',
            term: '没有注解的旧词条',
            summary: '',
            createdAt: 100,
          },
        ],
      },
    } as unknown as LearnStore
    const entries = listMobileGlosses(store, 'g1')
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      id: 'k-old',
      term: '旧条目',
      annotationId: 'a1',
      sourceTitle: '文档 A',
      sourceNodeId: 'n1',
      primaryGlossId: 'gl-wise',
      createdAt: 50,
      updatedAt: 50,
    })
    expect(entries[0]!.glosses.map((g) => g.id)).toEqual(['gl-word', 'gl-wise'])
    expect(entries[0]!.glosses[1]).toMatchObject({
      kind: 'sentence',
      source: 'manual',
      body: '句子释义',
      thread: [{ role: 'user', content: '追问', at: 80 }],
    })
  })

  it('resolves a mobile ask answer through the direct waiter registry immediately', () => {
    const askId = 'ask-direct-test'
    let received: unknown = null
    const off = registerMobileAskWaiter(askId, (value) => {
      received = value
    })
    expect(submitMobileAsk(askId, [{ id: 'q1', type: 'short', prompt: 'x', text: '答' }])).toBe(true)
    expect(received).toEqual({
      ok: true,
      cancelled: false,
      answers: [{ id: 'q1', type: 'short', prompt: 'x', text: '答' }],
    })
    off()
    expect(submitMobileAsk(askId, [])).toBe(false)
  })
})