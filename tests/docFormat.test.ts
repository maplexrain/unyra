/**
 * Unit tests for document format strategy (see src/agent/docFormat.ts).
 *
 * Pins two things:
 * 1. **Format does not enter the system prompt** — same mechanism as persona (hidden user
 *    message); swapping formats does not invalidate the prefix cache;
 * 2. The criterion for "when this line should be added": the same format is added once per
 *    conversation, and after compaction it must be added back.
 */
import { describe, expect, it } from 'vitest'

import type { ConversationMessage } from '../src/agent/types'
import {
  DEFAULT_DOC_FORMAT,
  DOC_FORMATS,
  docFormatMessage,
  docFormatOf,
  needsDocFormatAnnounce,
} from '../src/agent/docFormat'
import { normalizeAgentSettings } from '../src/agent/settings'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { toChatHistory } from '../src/learn/useAgent'

const AT = 1700000000000

const userMsg = (text: string, extra: Partial<ConversationMessage> = {}): ConversationMessage => ({
  id: 'u' + text.length + Math.round(Math.random() * 999),
  role: 'user',
  parts: [{ type: 'text', text }],
  ts: AT,
  ...extra,
})

describe('三种格式', () => {
  it('三个，id 与短名都在，默认是混合（Markdown 为主）', () => {
    expect(DOC_FORMATS.map((f) => f.id)).toEqual(['hybrid', 'markdown', 'html'])
    expect(DOC_FORMATS.map((f) => f.short)).toEqual(['Hybrid', 'Markdown', 'HTML'])
    expect(docFormatOf(DEFAULT_DOC_FORMAT).label).toBe('Hybrid (Markdown-first)')
  })

  it('认不出的 id 一律退回默认（老设置文件里根本没有这一项）', () => {
    expect(docFormatOf('markdown').id).toBe('markdown')
    expect(docFormatOf('bogus').id).toBe('hybrid')
    expect(docFormatOf(undefined).id).toBe('hybrid')
  })

  it('每一段指令都是自足的：开头点题；两种覆盖态声明覆盖系统提示词', () => {
    for (const f of DOC_FORMATS) {
      expect(f.instruction).toContain('Document format ·')
      expect(f.instruction).toContain('From now on')
    }
    // Default stance: use Markdown where Markdown suffices, HTML only as supplement
    expect(docFormatOf('hybrid').instruction).toContain('anything Markdown can do uses Markdown')
    // The two override states must explicitly declare "override the layout rules in the system prompt" — otherwise the model sees conflicting requirements from both sides
    expect(docFormatOf('markdown').instruction).toContain('overrides the typography guide')
    expect(docFormatOf('html').instruction).toContain('without relying on Markdown')
    // Pure Markdown hard requirement: mainstream-editor compatibility; pure HTML exception: formulas keep $$
    expect(docFormatOf('markdown').instruction).toContain('Compatibility first')
    expect(docFormatOf('html').instruction).toContain('The only exception is math formulas')
  })
})

describe('什么时候补这一句（needsDocFormatAnnounce）', () => {
  it('一段刚开的对话：要补', () => {
    expect(needsDocFormatAnnounce([], 'hybrid')).toBe(true)
    expect(needsDocFormatAnnounce([userMsg('你好')], 'hybrid')).toBe(true)
  })

  it('交代过就不再重复（同一种格式只补一次）', () => {
    const messages = [docFormatMessage('hybrid', AT, 'f1'), userMsg('你好')]
    expect(needsDocFormatAnnounce(messages, 'hybrid')).toBe(false)
    // Swap to another format: that is a new entry, so it must be added
    expect(needsDocFormatAnnounce(messages, 'markdown')).toBe(true)
  })

  it('那条被压缩掉（失活）之后要补回来：不然长对话聊到一半会悄悄变回默认排版', () => {
    const messages = [{ ...docFormatMessage('markdown', AT, 'f1'), retired: true }, userMsg('继续')]
    expect(needsDocFormatAnnounce(messages, 'markdown')).toBe(true)
  })
})

describe('那条隐藏消息本身', () => {
  const msg = docFormatMessage('markdown', AT, 'f1')

  it('是 assistant 角色（提示词=声明归 assistant 边）、隐藏、带 mark 与格式 id', () => {
    expect(msg.role).toBe('assistant')
    expect(msg.hidden).toBe(true)
    expect(msg.mark).toBe('文档格式 · 纯 Markdown')
    expect(msg.docFormat).toBe('markdown')
    expect(msg.ts).toBe(AT)
  })

  it('正文整段进上下文（隐藏只是界面不显示，模型要看得到）', () => {
    const history = toChatHistory([msg, userMsg('讲一下哈希表')])
    expect(history).toHaveLength(2)
    expect(history[0].role).toBe('assistant')
    expect(String(history[0].content)).toContain('using standard Markdown only')
  })
})

describe('不进系统提示词（与人格同一条纪律）', () => {
  it('系统提示词里一个字都不提格式策略（换格式不该让前缀缓存作废）', () => {
    const system = buildWorkSystem('tutor')
    expect(system).not.toContain('【文档格式')
    expect(system).not.toContain('overrides the typography guide')
    expect(system).not.toContain('Document format ·Plain Markdown】')
    expect(system).not.toContain('Document format ·纯 HTML】')
  })
})

describe('LaTeX 兼容性注意事项（用户要求：写在系统提示词里）', () => {
  it('标准、核心子集声明在系统提示词里', () => {
    const system = buildWorkSystem('tutor')
    expect(system).toContain('LaTeX compatibility')
    expect(system).toContain('use only core commands')
    // Don't approximate math with Unicode characters (α, x², √2 and the like write LaTeX directly)
    expect(system).toContain('Unicode')
    // Backslash escapes must land verbatim in the text (the \( inside a template string must output as \()
    expect(system).toContain('no `\\(...\\)`')
    expect(system).toContain('\\usepackage')
  })
})

describe('旧设置迁移到导师龟的 work 层策略', () => {
  it('默认混合；存过的照读；认不出的退回默认', () => {
    const formatOf = (raw: Parameters<typeof normalizeAgentSettings>[0]) =>
      normalizeAgentSettings(raw).profiles?.tutor?.strategies?.work[0]
    expect(formatOf({})?.selected).toBe('hybrid')
    expect(formatOf({ docFormat: 'markdown' })?.selected).toBe('markdown')
    expect(formatOf({ docFormat: '混着来' })?.selected).toBe('hybrid')
    // Other fields stay in their place (adding one entry must not disturb the old ones)
    expect(normalizeAgentSettings({}).promptFiles).toBeTruthy()
  })
})
