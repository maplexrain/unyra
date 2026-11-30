import { t } from '../../../../i18n'
import { DEFAULT_PROMPT_FILE_SETTINGS, type PromptFileSettings } from '../../../../agent/promptFiles'
import type { AgentProfileId, AgentPrompt } from '../../../../agent/agentProfile'
import type { PromptFileItem } from '../../../../learn/ai/promptFiles'
import { PromptFilesView } from '../PromptFilesView'
import { SectionHead } from './shared'

export function PromptTab({
  agentId,
  builtinAgent = agentId,
  profilePrompts = [],
  onProfilePromptsChange = () => {},
  promptFiles = DEFAULT_PROMPT_FILE_SETTINGS,
  onPromptFilesChange = () => {},
  onOpenPromptFile,
}: {
  agentId: AgentProfileId
  /** 外部智能体复用的内置 role；内置 agent 省略 */
  builtinAgent?: AgentProfileId
  /** 挂在 Agent 实体上的专属提示词（不是文件） */
  profilePrompts?: AgentPrompt[]
  onProfilePromptsChange?: (next: AgentPrompt[]) => void
  promptFiles?: PromptFileSettings
  onPromptFilesChange?: (next: PromptFileSettings) => void
  onOpenPromptFile?: (file: PromptFileItem) => void
}) {
  return (
    <section className="py-4">
      <SectionHead title={t('系统提示词')} />
      <PromptFilesView
        agentId={agentId}
        builtinAgent={builtinAgent}
        settings={promptFiles}
        onChange={onPromptFilesChange}
        onOpenFile={onOpenPromptFile}
        agentPrompts={profilePrompts}
        onAgentPromptsChange={onProfilePromptsChange}
      />
    </section>
  )
}
