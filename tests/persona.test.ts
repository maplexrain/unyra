/**
 * Unit tests for the tutor persona (see src/agent/persona.ts).
 *
 * Pins two things:
 * 1. **Persona does not enter the system prompt** — it is hard-coded in the requirements:
 *    once included, every persona swap invalidates the whole prefix cache (this is exactly why
 *    it is made a "hidden user message");
 * 2. The criterion for "when this line should be added": the same persona is added once per
 *    conversation, and after compaction it must be added back.
 */
import { describe, expect, it } from 'vitest'

import type { ConversationMessage } from '../src/agent/types'
import {
  DEFAULT_PERSONA,
  PERSONAS,
  needsPersonaAnnounce,
  personaMessage,
  personaOf,
} from '../src/agent/persona'
import { normalizeAgentSettings } from '../src/agent/settings'
import { buildTeacherSystem } from '../src/learn/ai'
import { toChatHistory } from '../src/learn/useAgent'

const AT = 1700000000000

const userMsg = (text: string, extra: Partial<ConversationMessage> = {}): ConversationMessage => ({
  id: 'u' + text.length + Math.round(Math.random() * 999),
  role: 'user',
  parts: [{ type: 'text', text }],
  ts: AT,
  ...extra,
})

describe('三种人格', () => {
  it('三个，id 与短名都在，默认是标准', () => {
    expect(PERSONAS.map((p) => p.id)).toEqual(['concise', 'standard', 'adhd'])
    expect(PERSONAS.map((p) => p.short)).toEqual(['Concise', 'Standard', 'ADHD'])
    expect(personaOf(DEFAULT_PERSONA).label).toBe('Standard Tutor')
  })

  it('认不出的 id 一律退回默认（老设置文件、手改成别的词都站得住）', () => {
    expect(personaOf('concise').id).toBe('concise')
    expect(personaOf('bogus').id).toBe('standard')
    expect(personaOf(undefined).id).toBe('standard')
  })

  it('每一段指令都是自足的：带人格自己的规矩，也带那份共同底线', () => {
    for (const p of PERSONAS) {
      expect(p.instruction).toContain('Shared baseline')
      // All seven baseline rules are present (after a persona swap, the last active one must carry the full baseline)
      for (const n of ['1.', '2.', '3.', '4.', '5.', '6.', '7.']) {
        expect(p.instruction).toContain('\n' + n + ' ')
      }
      expect(p.instruction).toContain('[Tutor persona · ')
    }
    // The three personas really differ: each own signature sentence lives in its own block
    expect(personaOf('concise').instruction).toContain('no pleasantries')
    expect(personaOf('standard').instruction).toContain('intuitive understanding')
    expect(personaOf('adhd').instruction).toContain('You may derail, but never get lost')
  })
})

describe('什么时候补这一句（needsPersonaAnnounce）', () => {
  it('一段刚开的对话：要补', () => {
    expect(needsPersonaAnnounce([], 'standard')).toBe(true)
    expect(needsPersonaAnnounce([userMsg('你好')], 'standard')).toBe(true)
  })

  it('交代过就不再重复（同一个人格只补一次）', () => {
    const messages = [personaMessage('standard', AT, 'p1'), userMsg('你好')]
    expect(needsPersonaAnnounce(messages, 'standard')).toBe(false)
    // Swap to another persona: that is a new entry, so it must be added
    expect(needsPersonaAnnounce(messages, 'concise')).toBe(true)
  })

  it('那条被压缩掉（失活）之后要补回来：不然长对话聊到一半会悄悄变回默认语气', () => {
    const messages = [{ ...personaMessage('concise', AT, 'p1'), retired: true }, userMsg('继续')]
    expect(needsPersonaAnnounce(messages, 'concise')).toBe(true)
  })
})

describe('那条隐藏消息本身', () => {
  const msg = personaMessage('adhd', AT, 'p1')

  it('是 assistant 角色（提示词=声明归 assistant 边）、隐藏、带 mark 与人格 id', () => {
    expect(msg.role).toBe('assistant')
    expect(msg.hidden).toBe(true)
    expect(msg.mark).toBe('导师人格 · ADHD 导师')
    expect(msg.persona).toBe('adhd')
    expect(msg.ts).toBe(AT)
  })

  it('正文整段进上下文（隐藏只是界面不显示，模型要看得到）', () => {
    const history = toChatHistory([msg, userMsg('讲一下哈希表')])
    expect(history).toHaveLength(2)
    expect(history[0].role).toBe('assistant')
    expect(String(history[0].content)).toContain('Restless curious mind')
    expect(String(history[1].content)).toContain('讲一下哈希表')
  })
})

describe('不进系统提示词', () => {
  it('系统提示词里一个字都不提人格（换人格不该让前缀缓存作废）', () => {
    const system = buildTeacherSystem()
    for (const p of PERSONAS) {
      expect(system).not.toContain(p.label)
      expect(system).not.toContain(p.instruction.slice(0, 24))
    }
    expect(system).not.toContain('导师人格')
    expect(system).not.toContain('ADHD')
  })
})

describe('旧设置迁移到导师龟的 role 层策略', () => {
  it('默认标准；存过的照读；认不出的退回默认', () => {
    const personaOfSettings = (raw: Parameters<typeof normalizeAgentSettings>[0]) =>
      normalizeAgentSettings(raw).profiles?.tutor?.strategies?.role[0]
    expect(personaOfSettings({})?.selected).toBe('standard')
    expect(personaOfSettings({ persona: 'adhd' })?.selected).toBe('adhd')
    expect(personaOfSettings({ persona: '暴躁导师' })?.selected).toBe('standard')
    // Other fields stay in their place (adding one entry must not disturb the old ones)
    expect(normalizeAgentSettings({}).promptFiles).toBeTruthy()
  })
})
