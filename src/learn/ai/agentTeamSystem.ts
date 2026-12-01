/**
 * 团队 role 的系统提示词（除导师外）与按 role 的统一入口（buildVoiceSystem）。
 * 导师的提示词在 teacherSystem（buildTeacherSystem）。
 *
 * 结构纪律与导师同源：**共同前缀（SHARED_AGENT_PREFIX，P0）→ 共用排版与视觉规范（仅内容
 * role）→ 固定工具速查（全员共用）→ 角色定位 → 你的
 * 分工 → 专用语法 → 内置工作流规程（compact 在共同前缀）→ role 专属纪律 → 学习者附加提示词**。
 * 全部文案与分段由 promptSections（voiceCopy + typographyGuide + apiPromptSections）统一装配，
 * 这里只按 role 取分段拼回去——设置页预览与运行期逐字节一致。承接会话的首轮照常固化进
 * Conversation.systemPrompt。
 */

import type { AgentVoice } from '../../agent/agentProfile'
import { getAgentPromptSections, joinPromptSections } from './promptSections'
import { buildTeacherSystem } from './teacherSystem'

function buildVoice(voice: AgentVoice): string {
  return joinPromptSections(getAgentPromptSections(voice))
}

/** 调度员（dispatcher）：只接需求 / 分派 / 跟踪 / 交付，不亲自执行；外部工作流由分发器按认领关系直派 */
export function buildDispatcherSystem(): string {
  return buildVoice('dispatcher')
}

/** 出卷与阅卷角色（examiner）：出卷 / 判分与错题讲解 */
export function buildExaminerSystem(): string {
  return buildVoice('examiner')
}

/** 课堂与实验室设计角色（designer）：互动课堂课件 / 超级实验室（课堂设计师） */
export function buildDesignerSystem(): string {
  return buildVoice('designer')
}

/** 调研角色（researcher）：联网调研 / 内置浏览器实操（为团队其他声部提供网络消息的调研） */
export function buildResearcherSystem(): string {
  return buildVoice('researcher')
}

/** 内容修复角色（fixer）：修复问题（目前仅解析失败的函数图像语法，用户主动触发） */
export function buildFixerSystem(): string {
  return buildVoice('fixer')
}

/** 造物角色（nvwa）：按用户指令创建 / 修改 / 删除外部智能体 */
export function buildNvwaSystem(): string {
  return buildVoice('nvwa')
}

/* ---------- 按声部的统一入口 ---------- */

/** 一位声部新对话将收到的系统提示词（导师走 buildTeacherSystem，承接声部在这里） */
export function buildVoiceSystem(voice: AgentVoice): string {
  switch (voice) {
    case 'tutor':
      return buildTeacherSystem()
    case 'dispatcher':
      return buildDispatcherSystem()
    case 'examiner':
      return buildExaminerSystem()
    case 'designer':
      return buildDesignerSystem()
    case 'researcher':
      return buildResearcherSystem()
    case 'fixer':
      return buildFixerSystem()
    case 'nvwa':
      return buildNvwaSystem()
  }
}
