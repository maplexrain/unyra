/**
 * Small tab actions for AgentSlot: open the unified settings page, open the prompt
 * file page, return from the prompt page.
 *
 * Extracted from AgentSlot: first, these actions are unrelated to roster /
 * conversation rendering; second, AgentSlot is already near the repo's 1000-line hard
 * limit (see AGENTS.md), so new logic must go in a new module.
 */
import { promptFileAbsPath } from '../../../agent/promptFileStore'
import { t } from '../../../i18n'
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
 * Return from the built-in prompt read-only page: prefer activating the already-open
 * agent page, opening one if missing; then close the prompt tab directly (read-only
 * page has no draft, no confirm dialog needed).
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
 * Open **general** settings (the 'General' section of the settings page).
 *
 * The top-bar gear, Vim's 'system settings', and the PDF OCR guide all go through
 * here; every open explicitly moves section back to general, instead of reusing the
 * section left on 'global agents' last time.
 */
export function openSettingsTab(openTab: OpenTab): void {
  setSettingsSection('general')
  openTab({ kind: 'settings' })
}

/**
 * Open **global** agent settings (the 'Global agents' section of the settings page).
 *
 * Mind the convention (2026-12-02, a user reported cross-wiring): this one opens the
 * global copy in the `settings` tab — it governs cross-agent mechanisms (native file
 * permission whitelist, prompt file library, whole-team memory overview), **not one
 * agent's own settings**. The latter opens as an in-message-list bubble (panel/AgentSettingsBubble).
 */
export function openGlobalAgentSettingsTab(openTab: OpenTab): void {
  setSettingsSection('agent')
  openTab({ kind: 'settings' })
}

/** Open a prompt file: built-ins use the read-only prompt page; external ones open the local xml tab under prompts/ */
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
    onToast(t('Cannot find the path of this prompt file'))
    return
  }
  openTab({ kind: 'local', path: abs, title: file.name }, 'source')
}
