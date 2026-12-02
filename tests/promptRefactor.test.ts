/**
 * 提示词重构的架构约束：
 * 1. 每个 agent 的关键约束都有 XML 边界，不再用一条扁平长列表混写；
 * 2. 全员机械纪律只保留在 ROLE_WORK_GUIDE / 共同前缀一处，role 文案不复述；
 * 3. role 的固定组 API 直接来自 apiRegistry，不再手写第二份签名；
 * 4. work 不再向模型承诺「不调用 host.send 会自动回传」的兜底。
 */
import { describe, expect, it } from 'vitest'
import { buildVoiceSystem } from '../src/learn/ai/agentTeamSystem'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { ROLE_CHANNEL_GUIDE, ROLE_WORK_GUIDE } from '../src/learn/ai/roleWorkGuide'
import { WORK_BASE_GUIDE } from '../src/learn/ai/workBase'

const VOICES = ['tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer'] as const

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
      // 能力表已并入 <my_capabilities>：不再有「只说 work 有什么」的旧段
      expect(text).not.toContain('<delegated_capabilities>')
    })
  }
})

describe('机械纪律去重', () => {
  for (const voice of VOICES) {
    it(voice + ' 不重复抄写「派完即结束」', () => {
      const text = buildVoiceSystem(voice)
      expect(text.split('派完即结束').length - 1).toBe(1)
      // 接单回执的硬闸门只写在协作段一处；通道段只讲「哪条通道怎么回」，不重复整条纪律
      expect(text.split('接单即回执').length - 1).toBe(1)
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

describe('work 提示词语义分区', () => {
  for (const role of VOICES) {
    it(role + ' work 按基座 / 角色 / 工具 / 纪律分区（不再注入工作流规程）', () => {
      const text = buildWorkSystem(role)
      for (const tag of [
        'role',
        'execution_rules',
        'sandbox_and_tools',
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
