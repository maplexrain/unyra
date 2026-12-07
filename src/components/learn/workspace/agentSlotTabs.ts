/**
 * AgentSlot 的页签小动作：打开统一设置页、打开提示词文件页、从提示词页返回。
 *
 * 从 AgentSlot 抽出来，一是这些动作与名册 / 对话渲染无关，二是 AgentSlot 已接近
 * 仓库的 1000 行硬上限（见 AGENTS.md），新逻辑必须开新模块。
 */
import { promptFileAbsPath } from '../../../agent/promptFileStore'
import { setSettingsSection } from '../../settings/section'
import type { LearnTab, TabRef, DocView } from '../../../learn/types'
import type { AgentProfileId } from '../../../agent/agentProfile'
import type { PromptFileItem } from '../../../learn/ai/promptFiles'

type OpenTab = (ref: TabRef, view?: DocView) => void

interface ReturnToAgentPageArgs {
  groupId: string
  promptTabId: string
  agentTabs: LearnTab[]
  activeGoalId: string | null
  activateTab: (tabId: string) => void
  openTab: OpenTab
  closeTab: (
    groupId: string,
    tabId: string,
    mode: 'self',
    opts?: { confirm?: boolean },
  ) => void
}

/**
 * 从内置提示词只读页返回：优先激活已开着的智能体页，没有就补开一枚；
 * 然后直接关掉提示词页签（只读页没有草稿，不需要确认框）。
 */
export function returnToAgentPage({
  groupId,
  promptTabId,
  agentTabs,
  activeGoalId,
  activateTab,
  openTab,
  closeTab,
}: ReturnToAgentPageArgs): void {
  const agentTab =
    agentTabs.find(
      (tab) => tab.ref.kind === 'agentTeam' && (tab.ref.goalId ?? null) === activeGoalId,
    ) ?? agentTabs.find((tab) => tab.ref.kind === 'agentTeam')
  if (agentTab) activateTab(agentTab.id)
  else openTab({ kind: 'agentTeam' })
  closeTab(groupId, promptTabId, 'self', { confirm: false })
}

/**
 * 打开**常规设置**（设置页的「常规」分页）。
 *
 * 顶栏那颗齿轮、Vim 的「系统设置」、PDF 的 OCR 引导都走这里；每次打开都显式把
 * section 拨回 general，不能沿用上一次停在「全局智能体」的分页。
 */
export function openSettingsTab(openTab: OpenTab): void {
  setSettingsSection('general')
  openTab({ kind: 'settings' })
}

/**
 * 打开**全局**智能体设置（设置页的「全局智能体」分页）。
 *
 * 注意口径（2026-12-02 用户报过接串）：这一颗给的是 `settings` 页签里的全局那份——
 * 它管的是跨 agent 的机制（原生文件权限白名单、提示词文件库、全队记忆总览），
 * **不是某位智能体自己的设置**。后者走下面的 openAgentProfileTab。
 */
export function openGlobalAgentSettingsTab(openTab: OpenTab): void {
  setSettingsSection('agent')
  openTab({ kind: 'settings' })
}

/**
 * 打开**某位智能体自己的**设置页签（kind = agentProfile，按 agent 一枚）。
 *
 * 名册头像、右键菜单、聊天里的策略入口与新建外部智能体完成后的那一跳都走这里；
 * 顶栏 / 名册抬头那颗齿轮走上面的全局那份。两处是两份数据，别互相顶替。
 */
export function openAgentProfileTab(openTab: OpenTab, agentId: AgentProfileId): void {
  openTab({ kind: 'agentProfile', agentId })
}

/** 打开一份提示词文件：内置走只读提示词页，外置走 prompts/ 下的本地 xml 页签 */
export function openPromptFileTab(
  openTab: OpenTab,
  onToast: (text: string) => void,
  agentId: AgentProfileId,
  file: PromptFileItem,
): void {
  if (file.builtin) {
    openTab(
      { kind: 'prompt', agentId, layer: file.layer, fileId: file.id, title: file.name },
      'preview',
    )
    return
  }
  const abs = file.relPath
    ? promptFileAbsPath({ relPath: file.relPath })
    : file.fileName
      ? promptFileAbsPath(file.fileName)
      : null
  if (!abs) {
    onToast('找不到这份提示词文件的路径')
    return
  }
  openTab({ kind: 'local', path: abs, title: file.name }, 'source')
}
