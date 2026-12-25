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
  /** Built-in role reused by external agents; omitted for built-in agents */
  builtinAgent?: AgentProfileId
  /** Dedicated prompt attached to the Agent entity (not a file) */
  profilePrompts?: AgentPrompt[]
  onProfilePromptsChange?: (next: AgentPrompt[]) => void
  promptFiles?: PromptFileSettings
  onPromptFilesChange?: (next: PromptFileSettings) => void
  onOpenPromptFile?: (file: PromptFileItem) => void
}) {
  return (
    <section className="py-4">
      <SectionHead title={t('System prompt')} />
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
