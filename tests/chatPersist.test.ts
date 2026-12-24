/**
 * Persistence round-trip for conversations (chat.json).
 *
 * Same class of bug as readingPersist, and more subtle: on read-back the store's normalizeConversation
 * rebuilds each message from a field whitelist, so things the writer later added to messages are not
 * carried along here. Symptoms all appear "after a restart" and are silent:
 * - mark gone → the tutor's own recall / probe / lecture entry disappears together from the chat
 *   stream and the message locator bar (that instruction itself is a hidden message; without a mark
 *   it does not even render);
 * - retired + summary gone → compressed history pours back into context wholesale, the compression
 *   was for nothing; worse when the summary is still present: summaryBlock is still prepended and the
 *   same content is sent twice;
 * - files gone → attachments vanish from bubbles, and their body text is no longer carried in later
 *   requests.
 *
 * This file therefore pins the round-trip field by field for "what a message can carry": whatever is
 * written out must come back unchanged.
 */
import { describe, expect, it } from 'vitest'

import { emptyDocs } from '../src/learn/groups'
import { normalizeLearnStore } from '../src/learn/store/normalize'
import { activeMessages } from '../src/learn/compact'
import { upsertAssistantInFlight } from '../src/learn/agent/inflight'
import type { Conversation, ConversationMessage, ContextSummary } from '../src/agent/types'
import type { LearnStore } from '../src/learn/types'

const now = new Date(2026, 8, 23, 21, 0).getTime()

const msg = (id: string, role: 'user' | 'assistant', text: string): ConversationMessage => ({
  id,
  role,
  parts: [{ type: 'text', text }],
  ts: now,
})

const convWith = (messages: ConversationMessage[], summary?: ContextSummary): Conversation => ({
  id: 'c1',
  goalId: 'g1',
  messages,
  createdAt: now,
  updatedAt: now,
  ...(summary ? { summary } : {}),
})

/** A minimal usable learning store with a single conversation attached */
function storeWith(conv: Conversation): LearnStore {
  return {
    version: 2,
    nodes: {
      n1: {
        id: 'n1', goalId: 'g1', kind: 'doc', title: '导数', createdAt: now, updatedAt: now,
        data: { teaching: '# 导数', description: '', status: 'learning', annotationIds: [], origin: 'ai' },
      },
    },
    edges: [],
    goals: [{ id: 'g1', title: '导数', rootNodeId: 'n1', question: '我想学导数', createdAt: now, updatedAt: now }],
    conversations: [conv],
    relay: {}, resources: {},
    activeGoalId: 'g1', activeNodeId: 'n1', activeConversationId: conv.id,
    docArea: emptyDocs(), drafts: {}, docScroll: {}, localFiles: [],
  }
}
/** Walk the real persistence path: buildDocs writes the file → parseDocs reads it back */
function roundTrip(conv: Conversation): Conversation {
  const store = storeWith(conv)
  const back = normalizeLearnStore(JSON.parse(JSON.stringify(store)))
  return (back?.conversations ?? [])[0] as Conversation
}

describe('对话写盘 → 读回', () => {
  it('工作流分界条活着回来：hidden 的指令带着 mark，定位条才锚得住它', () => {
    const back = roundTrip(
      convWith([
        msg('u1', 'user', '开始吧'),
        { ...msg('u2', 'user', '【回忆】上一次讲到哪了'), hidden: true, mark: '回忆', context: '当前节点：导数' },
        { ...msg('u3', 'user', '【节点上下文】'), hidden: true },
      ]),
    )
    expect(back.messages.map((m) => m.mark)).toEqual([undefined, '回忆', undefined])
    expect(back.messages[1]).toMatchObject({ hidden: true, context: '当前节点：导数' })
    // The panel's criterion (see AgentPanel): shown are "non-hidden" + "hidden with a mark"
    const shown = back.messages.filter((m) => !m.hidden || !!m.mark)
    expect(shown.map((m) => m.id)).toEqual(['u1', 'u2'])
  })

  it('下一步建议活着回来：丢了就只剩正文，气泡下的可点建议全消失', () => {
    const back = roundTrip({
      ...convWith([msg('u1', 'user', '讲完了')]),
      channels: [
        {
          id: 'ch1',
          kind: 'user',
          direction: 'out',
          from: { kind: 'role', id: 'tutor', name: '导师龟' },
          to: { kind: 'user', id: 'user', name: '用户' },
          text: '这一节先讲到这里。',
          suggest: ['继续讲下一节', '帮我整理这一章的重点'],
          ts: now,
        },
      ],
    })
    expect(back.channels?.[0]?.suggest).toEqual(['继续讲下一节', '帮我整理这一章的重点'])
  })

  it('注入类别活着回来：丢了它，重启后人格 / 格式这些提示词会被重新塞回分界条', () => {
    const back = roundTrip(
      convWith([
        { ...msg('u1', 'user', '【人格】按 ADHD 导师来'), hidden: true, mark: '导师人格 · ADHD 导师', persona: 'adhd', inject: 'prompt' },
        { ...msg('u2', 'user', '【开讲】把这个节点讲一遍'), hidden: true, mark: '开讲', inject: 'instruction' },
      ]),
    )
    expect(back.messages.map((m) => m.inject)).toEqual(['prompt', 'instruction'])
  })

  it('提示词模块的标记活着回来：丢了它，重启后每次用到低频组都会重复注一遍（见 learn/ai/promptModules）', () => {
    const back = roundTrip(
      convWith([
        msg('u1', 'user', '帮我做个交互小工具'),
        { ...msg('u2', 'user', '超级文档（sdoc）——这份规范在你第一次使用超级文档时注入：…'), hidden: true, mark: '提示词模块 · 超级文档', promptModule: 'sdoc' },
      ]),
    )
    expect(back.messages[1].promptModule).toBe('sdoc')
    expect(back.messages[1].mark).toBe('提示词模块 · 超级文档')
    expect(back.messages[1].hidden).toBe(true)
    // The dedupe check (missingPromptModules) sees exactly this entry: alive → already injected
  })

  it('注入的提示词模块片段活着回来：key 与全文都要原样（toChatHistory 靠它在原位置补发 user 消息，丢一个字实发与还原就对不上）', () => {
    const back = roundTrip(
      convWith([
        msg('u1', 'user', '开工'),
        {
          id: 'a1',
          role: 'assistant',
          parts: [
            { type: 'tool', id: 't1', name: 'execute', args: '{}', result: 'ok', ok: true, status: 'done' },
            { type: 'prompt-module', key: 'sdoc', text: '超级文档（sdoc）……规范全文' },
          ],
          ts: now,
        },
      ]),
    )
    expect(back.messages[1].parts[1]).toEqual({ type: 'prompt-module', key: 'sdoc', text: '超级文档（sdoc）……规范全文' })
  })

  it('压缩过的历史读回来还是压过的：摘要与失活标记一起活着', () => {
    const summary: ContextSummary = {
      at: now,
      text: '## 已经讲清的内容\n导数的定义与几何意义。',
      tasks: ['把第 3 节的例题补完'],
      messages: 2,
      chars: 320,
    }
    const back = roundTrip(
      convWith(
        [
          { ...msg('u1', 'user', '我想学导数'), retired: true },
          { ...msg('a1', 'assistant', '好，我们从极限说起'), retired: true },
          msg('u2', 'user', '接着讲求导法则'),
          msg('a2', 'assistant', '求导法则有四条'),
        ],
        summary,
      ),
    )
    expect(back.summary).toEqual(summary)
    expect(back.messages.map((m) => !!m.retired)).toEqual([true, true, false, false])
    // Only the two non-retired messages actually enter context (the summary is prepended separately before them, see summaryBlock)
    expect(activeMessages(back.messages).map((m) => m.id)).toEqual(['u2', 'a2'])
  })

  it('附件活着回来：文本那份要留住 uuid + rel，二进制那份只有名字与体积', () => {
    const back = roundTrip(
      convWith([
        {
          ...msg('u1', 'user', '看看这份笔记'),
          files: [
            { name: '笔记.md', bytes: 1200, uuid: 'r1', rel: 'goals/g1/static/r1.md', chars: 800, truncated: true },
            { name: 'setup.exe', bytes: 20480, binary: true },
          ],
        },
      ]),
    )
    expect(back.messages[0].files).toEqual([
      { name: '笔记.md', bytes: 1200, uuid: 'r1', rel: 'goals/g1/static/r1.md', chars: 800, truncated: true },
      { name: 'setup.exe', bytes: 20480, binary: true },
    ])
  })

  it('图片活着回来：消息自己的那张与工具附带回的那张', () => {
    const shot = { id: 'img1', rel: 'goals/g1/images/img1.png', name: '截图.png', mime: 'image/png', bytes: 4096, width: 800, height: 600 }
    const back = roundTrip(
      convWith([
        { ...msg('u1', 'user', '这张图里是什么'), images: [{ ...shot, id: 'img0', rel: 'goals/g1/images/img0.png' }] },
        {
          ...msg('a1', 'assistant', '我看一眼'),
          parts: [
            { type: 'text', text: '我看一眼' },
            { type: 'tool', id: 't1', name: 'execute', args: '{}', result: 'ok', ok: true, status: 'done', images: [shot] },
          ],
        },
      ]),
    )
    expect(back.messages[0].images?.[0]).toMatchObject({ id: 'img0', rel: 'goals/g1/images/img0.png' })
    const part = back.messages[1].parts.find((p) => p.type === 'tool')
    expect(part && part.type === 'tool' ? part.images : null).toEqual([shot])
  })

  it('旧 subagent 桶迁进 works：定义里的 system 固化成 work.systemPrompt，消息与状态原样保留', () => {
    const legacy = {
      id: 'w1',
      defKey: 'reader',
      status: 'idle' as const,
      runs: 1,
      createdAt: now,
      lastActiveAt: now,
      messages: [
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: '查一下勾股定理的证明思路' }], ts: now } as never,
        {
          id: 'a1',
          role: 'assistant',
          parts: [
            { type: 'tool', id: 't1', name: 'execute', args: '{}', result: '搜索回执', ok: true, status: 'done' },
            { type: 'hop' },
            { type: 'text', text: '交付正文' },
          ],
          ts: now,
        } as never,
      ],
      lastDelivery: '交付正文',
    }
    const back = roundTrip({
      ...convWith([msg('u1', 'user', '开始')]),
      subagents: {
        defs: [{ key: 'reader', name: '文档通读', system: '通读长文档的子代理。' }],
        sessions: [legacy],
      },
    } as unknown as Conversation)
    const live = back.works?.sessions[0]
    expect(live?.name).toBe('文档通读')
    expect(live?.systemPrompt).toBe('通读长文档的子代理。')
    expect(live?.runs).toBe(1)
    expect(live?.lastDelivery).toBe('交付正文')
    // The work's own context (task + reply with tool cards) is all preserved
    expect(live?.messages).toHaveLength(2)
    expect(live?.messages[0]?.parts[0]).toEqual({ type: 'text', text: '查一下勾股定理的证明思路' })
    expect(live?.messages[1]?.parts.some((p) => p.type === 'tool')).toBe(true)
  })

  it('旧桶坏数据不炸：残留「运行中」迁成「被中断」，形状不对整层丢弃', () => {
    const running = {
      id: 'w2',
      defKey: 'reader',
      status: 'running' as const,
      runs: 1,
      createdAt: now,
      lastActiveAt: now,
      messages: [],
    }
    const back = roundTrip({
      ...convWith([msg('u1', 'user', '开始')]),
      subagents: { defs: [{ key: 'reader', name: '文档通读' }], sessions: [running, { id: '半条' }] },
    } as unknown as Conversation)
    expect(back.works?.sessions.map((s) => s.status)).toEqual(['interrupted'])
    // A bucket whose shape is entirely wrong is discarded wholesale: read back as if the field were absent
    const gone = roundTrip({ ...convWith([msg('u1', 'user', '开始')]), subagents: '乱写' } as never)
    expect(gone.works).toBeUndefined()
  })

  it('写摘要的那一轮没跑完（pending 留在盘上）：读回来就地把它应用掉', () => {    const back = roundTrip(
      convWith(
        [msg('u1', 'user', '我想学导数'), msg('a1', 'assistant', '好'), msg('u2', 'user', '继续')],
        { at: now, text: '## 已经讲清的内容\n导数的定义。', tasks: [], messages: 0, chars: 0, pending: true },
      ),
    )
    // Without applying it, the next finally pass would swallow the "later" new messages too
    expect(back.summary?.pending).toBeFalsy()
    expect(back.messages.every((m) => m.retired)).toBe(true)
    // Counts and chars are recomputed at apply time from the messages alive then (the on-disk copy is 0/0)
    expect(back.summary?.messages).toBe(3)
    expect(back.summary?.chars).toBeGreaterThan(0)
    // Saved once more, the pending key is gone from disk (normalizeSummary only recognizes true)
    expect(roundTrip(back).summary).not.toHaveProperty('pending')
  })

  it('失活脱离摘要就作废：摘要没了还认它，整段历史会一条都不发', () => {
    const back = roundTrip(
      convWith([
        { ...msg('u1', 'user', '第一句'), retired: true },
        { ...msg('u2', 'user', '第二句'), retired: true },
      ]),
    )
    expect(back.summary).toBeUndefined()
    expect(back.messages.every((m) => !m.retired)).toBe(true)
    expect(activeMessages(back.messages)).toHaveLength(2)
  })

  it('坏数据不炸也不留：没正文的摘要、没名字的附件、缺一半的图片引用', () => {
    const back = roundTrip(
      convWith(
        [
          {
            ...msg('u1', 'user', '正文'),
            files: [
              { name: '', bytes: 10, uuid: 'r1', rel: 'a.md' },
              { name: '半条.md', bytes: 10, uuid: 'r2' },
              { name: '半张.png', uuid: 'r3', bytes: 0 },
            ],
            // rel is empty: the half record found in a hand-edited chat.json
            images: [{ id: 'x', name: '没有 rel', rel: '', mime: 'image/png', bytes: 1 }],
          },
          { ...msg('u2', 'user', '【空 mark】'), hidden: true, mark: '' },
        ],
        { at: now, text: '   ', tasks: [], messages: 0, chars: 0 },
      ),
    )
    expect(back.summary).toBeUndefined()
    // The nameless one is dropped outright; a half-missing reference keeps name and size (the model at least knows "they attached something")
    expect(back.messages[0].files).toEqual([
      { name: '半条.md', bytes: 10 },
      { name: '半张.png', bytes: 0 },
    ])
    expect(back.messages[0].images).toBeUndefined()
    expect(back.messages[1].mark).toBeUndefined()
  })

  it('moji:static 裸 uuid 读回来后按资源清单补成真实路径（否则重启后永远读不到）', () => {
    const store = storeWith(
      {
        ...convWith([
          {
            ...msg('u1', 'user', '看这张截图'),
            images: [{ id: 'img-1', rel: 'img-1', name: 'img-1', mime: 'image/png', bytes: 0 }],
          },
        ]),
        channels: [
          {
            id: 'g-1',
            kind: 'user',
            direction: 'out',
            from: { kind: 'role', id: 'researcher' },
            to: { kind: 'user', id: 'u1' },
            text: '截图',
            ts: now,
            attachments: {
              images: [{ id: 'img-1', rel: 'img-1', name: 'img-1', mime: 'image/png', bytes: 0 }],
            },
          },
        ],
      } as Conversation,
    )
    store.resources = {
      g1: [
        {
          uuid: 'img-1',
          name: '人民网截图',
          ext: 'webp',
          type: 'binary',
          description: '',
          createdAt: now,
          updatedAt: now,
          bytes: 639694,
          hash: '',
        },
      ],
    }
    const back = ((normalizeLearnStore(JSON.parse(JSON.stringify(store)))?.conversations ?? [])[0]) as Conversation
    const expected = 'goals/g1/static/img-1.webp'
    expect(back.messages[0].images?.[0]).toMatchObject({
      id: 'img-1',
      rel: expected,
      name: '人民网截图',
      mime: 'image/webp',
      bytes: 639694,
    })
    expect(back.channels?.[0].attachments?.images?.[0]).toMatchObject({ rel: expected })
  })
})

describe('在途轮次：增量落库的形状与中断恢复（见 learn/agent/inflight）', () => {
  const runningTool = {
    type: 'tool' as const,
    id: 't1',
    name: 'execute',
    args: '{}',
    result: '',
    ok: true,
    status: 'running' as const,
  }

  it('没收口的回复读回即恢复：没跑完的执行补「结果未知」回执，末尾加中断说明，标记清掉', () => {
    const conv = {
      ...convWith([msg('u1', 'user', '帮我写份大纲'), { ...msg('a9', 'assistant', '好，开始。'), parts: [runningTool, { type: 'text' as const, text: '先看看' }] }]),
      inflight: { messageId: 'a9', startedAt: now },
    }
    const back = roundTrip(conv)
    expect(back.inflight).toBeUndefined()
    const parts = back.messages[1].parts
    expect(parts[0]).toMatchObject({ type: 'tool', status: 'error', ok: false, result: expect.stringContaining('result is unknown') })
    expect(parts[parts.length - 1]).toMatchObject({ type: 'notice', level: 'warn' })
  })

  it('在途但一个片段都没落上：空回复丢弃，用户消息原地留着', () => {
    const conv = {
      ...convWith([msg('u1', 'user', '在吗'), { ...msg('a9', 'assistant', ''), parts: [] }]),
      inflight: { messageId: 'a9', startedAt: now },
    }
    const back = roundTrip(conv)
    expect(back.inflight).toBeUndefined()
    expect(back.messages.map((m) => m.id)).toEqual(['u1'])
  })

  it('老数据没有在途标记：跑一半的工具片段原样保留（用户手动停的那种），不误标', () => {
    const back = roundTrip(
      convWith([msg('u1', 'user', '开始吧'), { ...msg('a1', 'assistant', ''), parts: [runningTool] }]),
    )
    expect(back.inflight).toBeUndefined()
    expect(back.messages[1].parts).toEqual([runningTool])
  })

  it('恢复是幂等的：读回两次不会补两条中断说明', () => {
    const conv = {
      ...convWith([msg('u1', 'user', '开始吧'), { ...msg('a9', 'assistant', ''), parts: [runningTool] }]),
      inflight: { messageId: 'a9', startedAt: now },
    }
    const once = roundTrip(conv)
    const twice = roundTrip(once)
    expect(twice.messages[1].parts.filter((p) => p.type === 'notice')).toHaveLength(1)
  })

  it('upsertAssistantInFlight：第一次追加、之后按 id 替换、settle 清标记', () => {
    const conv = { ...convWith([msg('u1', 'user', '你好')]), inflight: { messageId: 'a1', startedAt: now } }
    const first = upsertAssistantInFlight(conv, { id: 'a1', role: 'assistant', parts: [runningTool], ts: now })
    expect(first.messages.map((m) => m.id)).toEqual(['u1', 'a1'])
    expect(first.inflight).toBeDefined()
    const second = upsertAssistantInFlight(
      first,
      { id: 'a1', role: 'assistant', parts: [runningTool, { type: 'text', text: '好了' }], ts: now + 5000 },
      true,
    )
    expect(second.messages.map((m) => m.id)).toEqual(['u1', 'a1'])
    expect(second.messages[1].parts).toHaveLength(2)
    expect(second.messages[1].ts).toBe(now)
    expect(second.inflight).toBeUndefined()
  })
})



