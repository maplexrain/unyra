import { describe, expect, it } from 'vitest'
import {
  SUGGEST_MAX_CHARS,
  SUGGEST_MAX_ITEMS,
  normalizeSuggest,
} from '../src/agent/roleWork/suggest'
import { outboundEnvelope } from '../src/learn/roleWork/channels'
import { groupSuggestionPayload } from '../src/components/agent/panel/groupSuggestion'
import type { ChannelMessage } from '../src/agent/types'

describe('chat.send.suggest 清洗', () => {
  it('压成单行、去重、最多 4 条', () => {
    const got = normalizeSuggest([
      '  帮我整理\n这一章的重点  ',
      '帮我整理 这一章的重点',
      '继续讲下一节',
      '再出两道例题',
      '把公式做成图',
      '第五条不该出现',
    ])
    expect(got).toEqual(['帮我整理 这一章的重点', '继续讲下一节', '再出两道例题', '把公式做成图'])
    expect(got).toHaveLength(SUGGEST_MAX_ITEMS)
  })

  it('超过 60 字截断并加省略号，空串与非字符串丢弃', () => {
    const long = '这是一句'.repeat(20)
    const got = normalizeSuggest(['', '   ', 42, long])!
    expect(got).toHaveLength(1)
    expect(got[0]).toHaveLength(SUGGEST_MAX_CHARS)
    expect(got[0].endsWith('…')).toBe(true)
  })

  it('单个字符串也接受（模型偶尔会少写一层数组）', () => {
    expect(normalizeSuggest(' 继续讲下一节 ')).toEqual(['继续讲下一节'])
    expect(normalizeSuggest(undefined)).toBeUndefined()
  })

  it('outboundEnvelope 把 suggest 落在消息上，空数组不写字段', () => {
    const message = outboundEnvelope({
      channel: 'user',
      from: { kind: 'role', id: 'tutor', name: '导师龟' },
      to: { kind: 'user', id: 'u1', name: '用户' },
      text: '这一节先讲到这里。',
      suggest: ['继续讲下一节', '帮我整理这一章的重点'],
    })
    expect(message.suggest).toEqual(['继续讲下一节', '帮我整理这一章的重点'])
    expect(
      outboundEnvelope({
        channel: 'user',
        from: { kind: 'role', id: 'tutor', name: '导师龟' },
        to: { kind: 'user', id: 'u1', name: '用户' },
        text: '这一节先讲到这里。',
        suggest: [],
      }).suggest,
    ).toBeUndefined()
  })

  it('群聊点击建议：正文指向发信 role 的 @名字', () => {
    const message: ChannelMessage = {
      id: 'g1',
      kind: 'group',
      direction: 'out',
      from: { kind: 'role', id: 'tutor', name: '导师龟' },
      to: { kind: 'group', id: 'group:g1', name: '群聊' },
      text: '这一节讲完了。',
      ts: 1,
    }
    expect(groupSuggestionPayload(message, ' 继续讲下一节 ', [{ id: 'tutor', name: '导师龟' }])).toEqual({
      roleId: 'tutor',
      body: '@导师龟 继续讲下一节',
    })
    expect(groupSuggestionPayload(message, '   ', [{ id: 'tutor', name: '导师龟' }])).toBeNull()
  })
})
