/**
 * **单智能体设置页**：文档区的一枚页签（tab kind = `agentProfile`，按 agent 一枚），
 * 正文由 workspace/AgentProfileTab 接线、GroupBody 按页签类型分派渲染。
 *
 * 九个 tab 按「这位 Agent 实体自己」切分：
 * - 信息：身份档案（只读）；
 * - 模型：提供商 / 模型 / 思考强度；
 * - 策略：role / work 两层的策略类与具体策略；
 * - 记忆：挂在实体上的长期与工作记忆；
 * - Execute API：role 执行面 + 派生出的 work 面；
 * - MCP：这位 agent 自己的 MCP 服务器清单（work 的 api.mcp 的料）；
 * - 技能：`agents/{id}/skills/` 下的 skill 清单（只读 + 重扫）；
 * - 工作流：全局注册表 + 本 Agent 引用认领；
 * - 提示词：系统提示词文件。
 *
 * 与设置页里的「全局智能体」分页（components/AgentSettingsPanel，管权限、提示词文件库、
 * 全队记忆这些跨 agent 的机制）是**两份数据、两个页面**：这里是按 agent 逐个配的
 * 「它自己是谁、用什么跑」。
 */

import { useState } from 'react'
import {
  Brain,
  Code2,
  Cpu,
  FileText,
  GraduationCap,
  Info,
  MessageSquare,
  Plug,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Workflow,
} from 'lucide-react'
import type { AgentProfile, AgentProfileId } from '../../../agent/agentProfile'
import { isBuiltinAgentId } from '../../../agent/agentProfile'
import type { AgentSettings } from '../../../agent/settings'
import { agentEntityOf } from '../../../agent/entity'
import type { PromptFileSettings } from '../../../agent/promptFiles'
import { t, useLocale } from '../../../i18n'
import type { LearningGoal, MemoryStore } from '../../../learn/types'
import type { MemoryInput, MemoryPatch } from '../../../learn/memory'
import type { PromptFileItem } from '../../../learn/ai/promptFiles'
import { AgentAvatarGlyph } from './AgentAvatarGlyph'
import type { AgentTeamMode } from './conversationList'
import { InfoTab } from './agentSettings/InfoTab'
import { ModelTab } from './agentSettings/ModelTab'
import { MemoryTab } from './agentSettings/MemoryTab'
import { ExecuteApiTab } from './agentSettings/ExecuteApiTab'
import { McpTab } from './agentSettings/McpTab'
import { SkillTab } from './agentSettings/SkillTab'
import { WorkflowsTab } from './agentSettings/WorkflowsTab'
import { PromptTab } from './agentSettings/PromptTab'
import { StrategyTab } from './agentSettings/StrategyTab'

export interface AgentSettingsViewProps {
  agentId: AgentTeamMode
  /** 这位 role 当前的 profile（AgentSlot 从 agentSettings 现取） */
  profile: AgentProfile
  /** 整份 Agent 设置：工作流全局注册表与认领关系都从这里读 */
  settings?: AgentSettings
  /** 这位 Agent 实体的记忆库（按 agent id 取自己那份） */
  memory?: MemoryStore
  goals?: LearningGoal[]
  activeGoalId?: string | null
  onMemoryCreate?: (input: MemoryInput) => void
  onMemoryUpdate?: (uuid: string, patch: MemoryPatch) => void
  onMemoryDelete?: (uuid: string) => void
  onMemoryClearWork?: (goalId: string) => void
  onToast?: (msg: string) => void
  /** 合并一段覆盖（undefined 字段 = 清除该覆盖）；落盘与广播由调用方完成 */
  onChange: (patch: Partial<AgentProfile>) => void
  /** 整条恢复默认 */
  onReset: () => void
  /** 提示词文件库与顺序（全局设置，不在 profile 覆盖里） */
  promptFiles?: PromptFileSettings
  onPromptFilesChange?: (next: PromptFileSettings) => void
  /** 点开一份提示词文件：内置走只读提示词页签，外置走本地 xml 页签 */
  onOpenPromptFile?: (file: PromptFileItem) => void
}

type TabKey = 'info' | 'model' | 'strategy' | 'memory' | 'api' | 'mcp' | 'skill' | 'workflow' | 'prompt'

const TABS: Array<{ key: TabKey; label: string; icon: typeof Info }> = [
  { key: 'info', label: '信息', icon: Info },
  { key: 'model', label: '模型', icon: Cpu },
  { key: 'strategy', label: '策略', icon: SlidersHorizontal },
  { key: 'memory', label: '记忆', icon: Brain },
  { key: 'api', label: 'Execute API', icon: Code2 },
  { key: 'mcp', label: 'MCP', icon: Plug },
  { key: 'skill', label: '技能', icon: Sparkles },
  { key: 'workflow', label: '工作流', icon: Workflow },
  { key: 'prompt', label: '提示词', icon: FileText },
]

export function AgentSettingsView({
  agentId,
  profile,
  settings,
  memory = { personal: {} },
  goals = [],
  activeGoalId = null,
  onMemoryCreate = () => {},
  onMemoryUpdate = () => {},
  onMemoryDelete = () => {},
  onMemoryClearWork = () => {},
  onToast = () => {},
  onChange,
  onReset,
  promptFiles,
  onPromptFilesChange,
  onOpenPromptFile,
}: AgentSettingsViewProps) {
  useLocale()
  const [tab, setTab] = useState<TabKey>('info')
  const entitySettings = settings ?? ({ profiles: { [agentId]: profile } } as unknown as AgentSettings)
  const entity = agentEntityOf(
    entitySettings,
    agentId as AgentProfileId,
    memory.personal[agentId] ?? { long: [], work: {} },
  )
  /** 提示词统一按实体 id 取：内置走角色面，外部走只有共享执行基座的空白面 */
  const promptBuiltinAgent = agentId

  return (
    <div className="settings-flat flex h-full min-h-0 w-full flex-col bg-paper">
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2">
        {/* 页签本身就是「关掉这一页」的入口（栏上的 ✕），页头不再放一颗「收起」——它是页签不是副栏 */}
        <AgentAvatarGlyph
          avatarId={entity.avatar}
          fallback={!isBuiltinAgentId(agentId) ? MessageSquare : GraduationCap}
          size={14}
          imgSize={18}
          imgClassName="h-[18px] w-[18px] rounded-md"
        />
        <span className="truncate text-[13px] font-semibold text-ink-strong">{t(entity.name)}</span>
        <span className="shrink-0 text-[11px] text-ink-faint">· {t('智能体设置')}</span>
        {/* 一句话把两处设置分开：这一页只配这位，跨 agent 的机制在设置页的「全局智能体」 */}
        <span className="min-w-0 flex-1 truncate text-[11px] text-ink-faint">
          {t('只影响这位智能体的身份、模型与能力面；跨智能体的权限与提示词文件库在设置页')}
        </span>
        <button
          type="button"
          onClick={onReset}
          title={t('清除这位智能体的全部覆盖，回到默认')}
          className="ml-auto flex shrink-0 items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
        >
          <RotateCcw size={12} />
          <span>{t('恢复默认')}</span>
        </button>
      </header>

      {/* 顶部水平 tab 栏：六项在窄副栏里横向滚动，不再占左侧一整列 */}
      <nav className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-3 py-2">
        {TABS.map((item) => {
          const Icon = item.icon
          const active = tab === item.key
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] transition ${
                active
                  ? 'bg-seal/10 font-medium text-seal-deep'
                  : 'text-ink-soft hover:bg-line/50 hover:text-ink'
              }`}
            >
              <Icon size={13} className="shrink-0" />
              <span className="whitespace-nowrap">{t(item.label)}</span>
            </button>
          )
        })}
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[880px] flex-col px-6 py-1">
          {tab === 'info' && <InfoTab entity={entity} onChange={onChange} onToast={onToast} />}
          {tab === 'model' && <ModelTab profile={entity.profile} onChange={onChange} />}
          {tab === 'strategy' && (
            <StrategyTab
              strategies={entity.profile.strategies}
              onChange={(strategies) => onChange({ strategies })}
            />
          )}
          {tab === 'memory' && (
            <MemoryTab
              agentId={agentId as AgentProfileId}
              memory={memory}
              goals={goals}
              activeGoalId={activeGoalId}
              onCreate={onMemoryCreate}
              onUpdate={onMemoryUpdate}
              onDelete={onMemoryDelete}
              onClearWork={onMemoryClearWork}
              onToast={onToast}
            />
          )}
          {tab === 'api' && (
            <ExecuteApiTab
              agentId={agentId as AgentProfileId}
              builtinAgent={promptBuiltinAgent}
              external={!isBuiltinAgentId(agentId)}
              profile={entity.profile}
              onChange={(patch) => onChange(patch)}
            />
          )}
          {tab === 'mcp' && <McpTab agentId={agentId as AgentProfileId} onToast={onToast} />}
          {tab === 'skill' && <SkillTab agentId={agentId as AgentProfileId} />}
          {tab === 'workflow' && (
            <WorkflowsTab
              agentId={agentId as AgentProfileId}
              profile={entity.profile}
              settings={entitySettings}
              onChange={onChange}
            />
          )}
          {tab === 'prompt' && (
            <PromptTab
              agentId={agentId as AgentProfileId}
              builtinAgent={promptBuiltinAgent}
              profilePrompts={entity.prompts}
              onProfilePromptsChange={(prompts) => onChange({ prompts })}
              promptFiles={promptFiles}
              onPromptFilesChange={onPromptFilesChange}
              onOpenPromptFile={onOpenPromptFile}
            />
          )}
        </div>
      </div>
    </div>
  )
}
