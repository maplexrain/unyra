/**
 * Attachment layering at the role level: user messages carry metadata only; image
 * bytes and file bodies do not go into the role request. The same history still
 * attaches images as-is for plain chat (omit=false).
 */
import { describe, expect, it } from 'vitest'
import { toChatHistory } from '../src/learn/agent/history'
import { attachmentMetaBlock } from '../src/learn/attachments'
import type { ConversationMessage } from '../src/agent/types'

const userMessage: ConversationMessage = {
  id: 'm1',
  role: 'user',
  ts: 1000,
  parts: [{ type: 'text', text: '帮我看看这张图和说明' }],
  images: [{ id: 'img-1', name: '猫.png', rel: 'static/img-1.png', mime: 'image/png', bytes: 120 }],
  files: [{ name: '说明.txt', rel: 'static/note.txt', bytes: 20, chars: 12, binary: false }],
}

describe('role 附件分层', () => {
  it('role 请求只有附件元信息，没有图片片段', () => {
    const messages = toChatHistory([userMessage], new Map(), { omitUserAttachments: true })
    expect(messages).toHaveLength(1)
    expect(typeof messages[0]!.content).toBe('string')
    const text = messages[0]!.content as string
    expect(text).toContain('猫.png')
    expect(text).toContain('说明.txt')
    expect(text).toContain('Attachment metadata only')
    expect(text).toContain('forward the original message with attachments to work')
  })

  it('普通聊天仍把图片片段挂上（omit=false 的现状不变）', () => {
    const bytes = new Map([['img-1', { mime: 'image/png', data: 'AAAA' }]])
    const messages = toChatHistory([userMessage], bytes, { omitUserAttachments: false })
    expect(Array.isArray(messages[0]!.content)).toBe(true)
  })

  it('role 历史把通道抬头的信封 id 写进附件块，work.send 才有可引用的 id', () => {
    const groupMessage: ConversationMessage = {
      ...userMessage,
      id: 'm-internal',
      channel: {
        channel: 'group',
        from: { kind: 'user', id: 'u1', name: 'Maxwell' },
        to: { kind: 'role', id: 'tutor', name: '导师龟' },
        ts: 1000,
        envelopeId: 'g-abc',
      },
    }
    const messages = toChatHistory([groupMessage], new Map(), { omitUserAttachments: true })
    const text = messages[0]!.content as string
    expect(text).toContain('id: g-abc')
    expect(text).toContain('[Original message id: g-abc')
    expect(text).toContain('messageId: "g-abc"')
  })

  it('元信息块逐项列文件名、体积与尺寸，不写路径正文', () => {
    const block = attachmentMetaBlock(
      [
        {
          id: 'i',
          name: '大图.jpg',
          rel: 'goals/g1/files/temp/i.jpg',
          path: '@files/temp/i.jpg',
          mime: 'image/jpeg',
          bytes: 2048,
          width: 800,
          height: 600,
        },
      ],
      [
        {
          name: 'a.md',
          rel: 'goals/g1/files/temp/a.md',
          path: '@files/temp/a.md',
          mime: 'text/markdown',
          bytes: 10,
          binary: false,
        },
      ],
    )
    expect(block).toContain('大图.jpg')
    expect(block).toContain('800×600')
    expect(block).toContain('a.md')
    expect(block).toContain('path: @files/temp/a.md')
    expect(block).toContain('api.files.read')
    expect(block).toContain('api.see')
  })
})
