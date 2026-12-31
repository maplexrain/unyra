/**
 * Architectural constraints of the prompt refactor:
 * 1. Each agent's key constraints have XML boundaries; no longer mixed into one flat
 *    long list;
 * 2. Shared mechanical rules live only in ROLE_WORK_GUIDE / the common prefix, and role
 *    copy does not restate them;
 * 3. A role's fixed API group comes straight from apiRegistry; no second hand-written
 *    signature;
 * 4. work no longer promises the model the fallback that "not calling host.send still
 *    echoes back automatically".
 */
import { describe, expect, it } from 'vitest'
import { buildVoiceSystem } from '../src/learn/ai/agentTeamSystem'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { ROLE_CHANNEL_GUIDE, ROLE_WORK_GUIDE } from '../src/learn/ai/roleWorkGuide'
import { ROLE_TOOL_CAPABILITIES_GUIDE } from '../src/learn/ai/apiPromptSections'
import { apiDocOf } from '../src/agent/sandbox/apiRegistry'
import { WORK_BASE_GUIDE } from '../src/learn/ai/workBase'

const VOICES = ['tutor', 'examiner', 'designer'] as const

describe('提示词语义分区', () => {
  for (const voice of VOICES) {
    it(voice + ' role 提示词按能力 / 身份 / 执行 / 通道 / 工具分区', () => {
      const text = buildVoiceSystem(voice)
      for (const tag of [
        'my_capabilities',
        'agent_common',
        'speaking_style',
        'collaboration_rules',
        'channel_rules',
        'compaction_rules',
        'tool_capabilities',
        'identity',
        'duties',
      ]) {
        expect(text).toContain('<' + tag + '>')
        expect(text).toContain('</' + tag + '>')
      }
      // The capability table is merged into <my_capabilities>; the old "only state what work has" section is gone
      expect(text).not.toContain('<delegated_capabilities>')
    })
  }
})

describe('机械纪律去重', () => {
  for (const voice of VOICES) {
    it(voice + ' 不重复抄写「派完即结束」', () => {
      const text = buildVoiceSystem(voice)
      expect(text.split('Done after dispatch').length - 1).toBe(1)
      // The hard gate for the accepted-order reply is written once in the collaboration section; the channel section only says "how each channel replies", without repeating the whole rule
      expect(text.split('Acknowledge on receipt').length - 1).toBe(1)
    })
  }
})

describe('work 交付无兜底话术', () => {
  for (const role of VOICES) {
    it(role + ' work 不承诺自动回传', () => {
      expect(buildWorkSystem(role)).not.toContain('自动回传')
    })
  }

  it('work 基座给出唯一交付账骨架，避免模型猜字段', () => {
    expect(WORK_BASE_GUIDE).toContain('files: [{ path:')
    expect(WORK_BASE_GUIDE).toContain('action: "updated"')
    expect(WORK_BASE_GUIDE).toContain('sources: [{ title:')
    expect(WORK_BASE_GUIDE).not.toContain('api.delivery.submit({')
  })
})

describe('协作文案不重复工具参数签名', () => {
  it('role 协作 / 通道文案只引用 api 名，参数形状留给速查', () => {
    for (const text of [ROLE_WORK_GUIDE, ROLE_CHANNEL_GUIDE]) {
      expect(text).not.toContain('api.chat.send({')
    }
  })
})

describe('自由交互卡片的视觉质量门槛', () => {
  it('role 通道指南只保留压缩摘要，完整契约与视觉规范指向 chat.send.__help()', () => {
    expect(ROLE_CHANNEL_GUIDE).toContain('action surface')
    expect(ROLE_CHANNEL_GUIDE).toContain('theme tokens')
    expect(ROLE_CHANNEL_GUIDE).toContain('api.chat.send.__help()')
    // 完整视觉规范不再常驻 role 提示词，避免与 help 文档重复
    expect(ROLE_CHANNEL_GUIDE).not.toContain('finished product surface')
    expect(ROLE_CHANNEL_GUIDE).not.toContain('bare `<input type="file">`')
    expect(ROLE_CHANNEL_GUIDE).not.toContain('ring-2 ring-seal')
  })

  it('chat.send 的 work 文档保留完整视觉规范', () => {
    expect(apiDocOf('chat.send')?.usage).toContain('finished product surface')
    expect(apiDocOf('chat.send')?.usage).toContain('one decision per card')
    expect(apiDocOf('chat.send')?.usage).toContain('bare `<input type="file">`')
    expect(apiDocOf('chat.send')?.usage).toContain('ring-2 ring-seal')
  })

  it('role 速查表不再重复视觉规范，只保留签名与 help 指针', () => {
    expect(ROLE_TOOL_CAPABILITIES_GUIDE).not.toContain('Visual quality:')
    expect(ROLE_TOOL_CAPABILITIES_GUIDE).not.toContain('selectable tiles')
    expect(ROLE_TOOL_CAPABILITIES_GUIDE).toContain('api.chat.send.__help()')
    expect(ROLE_TOOL_CAPABILITIES_GUIDE).toContain('<channel_rules>')
  })
})

describe('work 提示词语义分区', () => {
  for (const role of VOICES) {
    it(role + ' work 按基座 / 角色 / 工具 / 纪律分区（不再注入工作流规程）', () => {
      const text = buildWorkSystem(role)
      for (const tag of [
        'role',
        'execution_rules',
        'delivery_rules',
        'work_role',
        'tool_capabilities',
      ]) {
        expect(text).toContain('<' + tag + '>')
        expect(text).toContain('</' + tag + '>')
      }
      expect(text).not.toContain('<workflow_procedures>')
    })
  }
})
