/**
 * work 的系统提示词：没有人格，只有执行基座 + 本 role 的领域能力 + 具体做法 + 交付纪律。
 * 每次运行由 promptFiles 按当前提示词文件顺序重新装配，不在创建时固化。
 */
import { WORK_BASE_GUIDE } from './workBase'
import { WORK_ROLE_BRIEF } from './workGuide'
import { SHARED_TYPOGRAPHY_GUIDE } from './typographyGuide'
import { sharedWorkApiPrompt, workApiPromptPartsFor } from './apiPromptSections'
import { ALL_AGENTS_COMMON_PREFIX } from './agentSharedPrefix'
import { voiceCopyOf } from './voiceCopy'
import { promptBlock } from './promptFrames'
import { AGENT_VOICES, type AgentProfileId, type AgentVoice } from '../../agent/agentProfile'

const CONTENT_ROLES: readonly AgentProfileId[] = ['tutor', 'examiner', 'designer']

export interface WorkSystemSections {
  /** 执行基座 + 固定组 API（work 的置顶段） */
  base: string
  /** 角色分工、排版、动态 API、语法、工作流与领域纪律 */
  capabilities: string
}

export type WorkSystemSectionId = keyof WorkSystemSections

/** 注入顺序（也是设置页文件项的默认顺序） */
export const WORK_SYSTEM_SECTION_ORDER: readonly WorkSystemSectionId[] = ['base', 'capabilities']

export const WORK_SYSTEM_SECTION_TITLES: Record<WorkSystemSectionId, string> = {
  base: '执行基座',
  capabilities: '能力规程',
}

export function workSystemSections(role: AgentProfileId): WorkSystemSections {
  /*
   * 第一段是**全 agent 共用的 `<agent_common>`**（工具机制、通用纪律、说话方式），
   * 与 role 提示词逐字节同源：同一句话只写一处，role 与 work 不会因为两份措辞打架
   * （2026-12-02 执行书 3.1）。WORK_BASE_GUIDE 只剩 work 独有的身份 / task / 交付。
   */
  const common = ALL_AGENTS_COMMON_PREFIX
  /*
   * 外部智能体的 work 层只有共享执行基座：没有内置 role 的领域能力、排版、语法
   * 与工作流规程；追加能力从 profile 的 apiAdditions 和设备配置装载。
   */
  if (!(AGENT_VOICES as readonly string[]).includes(role)) {
    const base = [common, WORK_BASE_GUIDE, promptBlock('tool_capabilities', sharedWorkApiPrompt())]
      .filter(Boolean)
      .join('\n\n')
    return { base, capabilities: '' }
  }

  const voice = role as AgentVoice
  const api = workApiPromptPartsFor(voice)
  const copy = voiceCopyOf(voice)
  const typography = CONTENT_ROLES.includes(voice) ? SHARED_TYPOGRAPHY_GUIDE : ''
  const base = [common, WORK_BASE_GUIDE, promptBlock('tool_capabilities', api.fixed)].filter(Boolean).join('\n\n')
  const capabilities = [
    promptBlock('work_role', WORK_ROLE_BRIEF[voice]),
    promptBlock('content_layout', typography),
    promptBlock('tool_capabilities', api.variable),
    promptBlock('content_syntax', copy?.syntax.join('\n\n') ?? ''),
    promptBlock('work_discipline', (copy?.discipline ?? []).join('\n')),
  ]
    .filter((part) => part.trim())
    .join('\n\n')
  return { base, capabilities }
}

export function buildWorkSystem(role: AgentProfileId): string {
  const s = workSystemSections(role)
  return [s.base, s.capabilities].filter((part) => part.trim()).join('\n\n')
}
