/**
 * **Single-agent settings view**: embedded as the body of the settings message
 * (panel/agentSettingsMessage) drawn in the active message list — one bubble among messages, with
 * the agent's avatar and name on the row. The host owns the open state, this view only renders the
 * controls for one agent.
 *
 * The tabs are split by "this Agent entity itself":
 * - Info: identity profile (read-only);
 * - Model: provider / model / reasoning effort;
 * - Strategy: strategy classes and concrete strategies for the role / work layers;
 * - Memory: long-term and work memory attached to the entity;
 * - Execute API: role execution surface + the derived work surface;
 * - MCP: this agent's own MCP server list (the material for work's api.mcp);
 * - Skills: external skills under `agents/{id}/skills/` plus built-in read-only skills under
 *   `@unyra/skills/` (workflows and content-generation guides all live as built-in skills);
 * - Prompt: system prompt files.
 *
 * This is **two datasets, two pages** from the "global agents" pagination in the settings page
 * (components/AgentSettingsPanel, which manages cross-agent mechanisms such as permissions,
 * the prompt file library, and team-wide memory): here each agent is configured individually —
 * "who it is and what it runs on".
 */

import { useState } from 'react'
import {
  Brain,
  CalendarClock,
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
import { PromptTab } from './agentSettings/PromptTab'
import { StrategyTab } from './agentSettings/StrategyTab'
import { AgentScheduleTab } from './agentSettings/AgentScheduleTab'

export interface AgentSettingsViewProps {
  agentId: AgentTeamMode
  /** This role's current profile (AgentSlot reads it from agentSettings on the spot) */
  profile: AgentProfile
  /** The whole Agent settings: the workflow global registry and claims are read from here */
  settings?: AgentSettings
  /** This Agent entity's memory store (its own copy by agent id) */
  memory?: MemoryStore
  goals?: LearningGoal[]
  activeGoalId?: string | null
  onMemoryCreate?: (input: MemoryInput) => void
  onMemoryUpdate?: (uuid: string, patch: MemoryPatch) => void
  onMemoryDelete?: (uuid: string) => void
  onMemoryClearWork?: (goalId: string) => void
  onToast?: (msg: string) => void
  /** Merge a patch of overrides (undefined field = clear that override); persistence and broadcast are done by the caller */
  onChange: (patch: Partial<AgentProfile>) => void
  /** Reset the whole record to defaults */
  onReset: () => void
  /** Prompt file library and order (global setting, not in the profile override) */
  promptFiles?: PromptFileSettings
  onPromptFilesChange?: (next: PromptFileSettings) => void
  /** Open a prompt file: builtin goes to the read-only prompt tab, external to the local xml tab */
  onOpenPromptFile?: (file: PromptFileItem) => void
}

type TabKey =
  | 'info'
  | 'model'
  | 'strategy'
  | 'memory'
  | 'api'
  | 'mcp'
  | 'skill'
  | 'prompt'
  | 'schedule'

const TABS: Array<{ key: TabKey; label: string; icon: typeof Info }> = [
  { key: 'info', label: 'Info', icon: Info },
  { key: 'model', label: 'Model', icon: Cpu },
  { key: 'strategy', label: 'Strategy', icon: SlidersHorizontal },
  { key: 'memory', label: 'Memory', icon: Brain },
  { key: 'api', label: 'Execute API', icon: Code2 },
  { key: 'mcp', label: 'MCP', icon: Plug },
  { key: 'skill', label: 'Skill', icon: Sparkles },
  { key: 'prompt', label: 'Prompts', icon: FileText },
  { key: 'schedule', label: 'Scheduled starts', icon: CalendarClock },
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
  /** Prompts are uniformly taken by entity id: builtin goes through the role surface, external through the blank surface with only the shared execution base */
  const promptBuiltinAgent = agentId

  return (
    <div className="settings-flat flex h-full min-h-0 w-full flex-col bg-paper">
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2">
        {/* The tab itself is the "close this page" entry (the ✕ on the bar); no extra "collapse" button in the header — it is a tab, not a side panel */}
        <AgentAvatarGlyph
          avatarId={entity.avatar}
          fallback={!isBuiltinAgentId(agentId) ? MessageSquare : GraduationCap}
          size={14}
          imgSize={18}
          imgClassName="h-[18px] w-[18px] rounded-md"
        />
        <span className="truncate text-[13px] font-semibold text-ink-strong">{t(entity.name)}</span>
        <span className="shrink-0 text-[11px] text-ink-faint">· {t('Agent settings')}</span>
        {/* One sentence separating the two settings: this page configures only this agent; cross-agent mechanisms live in the settings page's "global agents" */}
        <span className="min-w-0 flex-1 truncate text-[11px] text-ink-faint">
          {t('Affects only this agent\'s identity, model, and capabilities; cross-agent permissions and the prompt file library are in Settings')}
        </span>
        <button
          type="button"
          onClick={onReset}
          title={t('Clear all overrides for this agent and restore defaults')}
          className="ml-auto flex shrink-0 items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
        >
          <RotateCcw size={12} />
          <span>{t('Restore default')}</span>
        </button>
      </header>

      {/* Top horizontal tab bar: the items scroll horizontally in the narrow side panel, no longer taking a whole left column */}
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
          {tab === 'schedule' && (
            <AgentScheduleTab agentId={agentId as AgentProfileId} goals={goals} />
          )}
        </div>
      </div>
    </div>
  )
}
