/**
 * 系统提示词结构化分段（Prompt Sections）与共同提示词（Common Prompts）独立模块。
 *
 * 核心设计：
 * 1. 将系统提示词拆解为相互独立的结构化段落（索引、标题、类别徽标、颜色主题、内容），
 *    同时将「全员/执行声部共用的基础提示词」（身份总纲、团队协作、沙箱执行约束、压缩规程）
 *    明确独立出来，供 UI 展示与独立复用。
 * 2. **这里是挂目标角色系统提示词的唯一装配来源**：运行期的 buildTeacherSystem /
 *    buildVoiceSystem 都把这里的分段按 '\n\n' 拼回去，设置页的预览
 *    直接展示同一份分段——预览与真正发出的提示词不会再各说各话。
 * 3. role 的顺序（用户定稿）：执行基座（共同前缀 + 固定工具速查）→ 角色分工（身份、
 *    专属分工、可委派 work 能力）→ 附加提示词。role 只拿「沟通 + 调度」信息；排版、
 *    领域语法、工作流规程、领域纪律都归 work，由 `workSystem` 装配。
 */

import { AGENT_VOICES, DEFAULT_AGENT_NAME, type AgentVoice } from '../../agent/agentProfile'
import { AGENT_COMMON_GUIDE } from './agentCommonGuide'
import { ALL_AGENTS_COMMON_PREFIX, SHARED_AGENT_PREFIX } from './agentSharedPrefix'
import { ROLE_TOOL_CAPABILITIES_GUIDE } from './apiPromptSections'
import { myCapabilitiesSectionFor } from './myCapabilities'
import { ROLE_COMPACTION_GUIDE, ROLE_CHANNEL_GUIDE, ROLE_WORK_GUIDE } from './roleWorkGuide'
import { voiceCopyOf } from './voiceCopy'
import { promptBlock } from './promptFrames'
import type { AgentProfileId } from '../../agent/agentProfile'

/** 提示词分段颜色主题 */
export type PromptSectionColor =
  | 'indigo'
  | 'blue'
  | 'emerald'
  | 'amber'
  | 'purple'
  | 'rose'
  | 'teal'
  | 'slate'

export interface PromptSection {
  id: string
  index: number
  title: string
  badge: string
  color: PromptSectionColor
  /** 是否属于全员或多声部共同提示词 */
  isCommon?: boolean
  /** 该部分的 markdown 提示词源文本 */
  content: string
  /** 基座段：始终在所在层的第一位，用户顺序不能把它挤下去 */
  pinned?: boolean
}

/* =========================================================================
 * 共同提示词组件（独立导出）
 * ========================================================================= */

/** 共同提示词：role 层协作总纲与三通道纪律（所有 role 拥有） */
export const COMMON_TEAM_COLLABORATION_PROMPT = ROLE_WORK_GUIDE + '\n\n' + ROLE_CHANNEL_GUIDE

/** 共同提示词：执行沙箱、守门、通用纪律与说话方式（所有执行声部拥有） */
export const COMMON_EXECUTION_DISCIPLINE_PROMPT = AGENT_COMMON_GUIDE

/** 共同提示词：会话压缩规程（所有执行声部拥有） */
export const COMMON_COMPACT_WORKFLOW_PROMPT = ROLE_COMPACTION_GUIDE

/** 全员共同提示词全文（所有 agent 的起始块，不含任何具体身份） */
export const COMMON_ALL_AGENTS_PREFIX_PROMPT = ALL_AGENTS_COMMON_PREFIX

/** 执行声部共同基础前缀全文（即 SHARED_AGENT_PREFIX） */
export const COMMON_EXECUTION_PREFIX_PROMPT = SHARED_AGENT_PREFIX

/* =========================================================================
 * 公共分段构造
 * ========================================================================= */

/** 统一编号并丢弃空内容（防御：某声部没语法段时不留空壳） */
function numbered(sections: PromptSection[]): PromptSection[] {
  return sections
    .filter((s) => s.content.trim().length > 0)
    .map((s, idx) => ({ ...s, index: idx + 1 }))
}

/** 把分段拼回系统提示词全文（运行期 build* 与预览共用同一口径） */
export function joinPromptSections(sections: PromptSection[]): string {
  return sections.map((s) => s.content).join('\n\n')
}

/**
 * role 层的三段：执行基座（共同前缀 + 固定工具速查，pinned 第一段）→ 能力自述（pinned）→
 * 角色分工（定位 / 分工）。
 *
 * 为什么基座仍是第一段（缓存优先）：
 * `SHARED_AGENT_PREFIX` 是六位声部逐字节相同的前缀，只有它排在最前面，跨 role 的
 * 提示词缓存才命中；能力自述是按 role 生成的，放在它前面等于给每个 role 各起一个新的
 * 前缀，缓存收益直接归零。所以能力自述排基座之后，但仍 pinned（用户不能停用它）。
 *
 * 为什么能力自述要单独成段（2026-12-02 执行书 3.2）：用户第一句话往往是「你能做什么」。
 * 能力表是第一人称、由运行时真实能力面生成的，role 不必先 api.help() 现查，也不会答成
 * 「我只是调度」。原来的 `<delegated_capabilities>`（只说 work 有什么）已并入这张表。
 */
function roleSections(voice: AgentVoice): PromptSection[] {
  const copy = voiceCopyOf(voice)
  const base = [SHARED_AGENT_PREFIX, promptBlock('tool_capabilities', ROLE_TOOL_CAPABILITIES_GUIDE)].join('\n\n')
  return [
    {
      id: `${voice}-base`,
      index: 0,
      title: '执行基座',
      badge: '基座',
      color: 'indigo',
      isCommon: true,
      pinned: true,
      content: base,
    },
    {
      id: `${voice}-capabilities`,
      index: 0,
      title: '我的能力',
      badge: '能力',
      color: 'teal',
      isCommon: false,
      pinned: true,
      content: promptBlock('my_capabilities', myCapabilitiesSectionFor(voice, DEFAULT_AGENT_NAME[voice])),
    },
    {
      id: `${voice}-role`,
      index: 0,
      title: '角色分工',
      badge: '角色',
      color: 'rose',
      content: [
        promptBlock('identity', copy.role.join('\n')),
        promptBlock('duties', copy.duty.join('\n')),
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ]
}

/* =========================================================================
 * 各声部分段构建器
 * ========================================================================= */

/** 拆解执行声部的提示词分段（导师与五位承接声部共用同一骨架） */
function getVoiceSections(voice: AgentVoice): PromptSection[] {
  return numbered(roleSections(voice))
}

/**
 * 外部智能体的 role 层：只保留所有 Agent 共用的执行基座，不带任何内置角色分工。
 * 名称 / 描述 / 能力都靠 profile 与追加配置，新建后就是一张白纸。
 */
function externalAgentSections(agentId: string): PromptSection[] {
  const base = [SHARED_AGENT_PREFIX, promptBlock('tool_capabilities', ROLE_TOOL_CAPABILITIES_GUIDE)].join('\n\n')
  return numbered([
    {
      id: `${agentId}-base`,
      index: 0,
      title: '执行基座',
      badge: '基座',
      color: 'indigo',
      isCommon: true,
      pinned: true,
      content: base,
    },
  ])
}

/**
 * 统一获取某位 Agent 的全部提示词切片
 */
export function getAgentPromptSections(
  agentId: AgentProfileId,
): PromptSection[] {
  /*
   * 外部智能体没有角色分工：只拿全员共用的执行基座。未知 id 不再回落 tutor，
   * 避免“新建智能体自动继承导师人设”的旧语义。
   */
  if (!(AGENT_VOICES as readonly string[]).includes(agentId)) {
    return externalAgentSections(agentId)
  }
  return getVoiceSections(agentId as AgentVoice)
}
