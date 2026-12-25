/**
 * The unified shell of the settings page: regular settings and **global** agent settings merged
 * into one document tab.
 *
 * The 'regular / global agent' switch lives in each panel's own top-left bar (see
 * SettingsSectionSwitch), so the shell only owns section state and the page background color.
 * Panels fill the available width; the actual control column is width-limited by the panel itself.
 *
 * Note: the 'global agent' here is the cross-agent mechanism (native file permissions, prompt
 * library, whole-team memory overview); **a single agent's own settings** are posted as one
 * message in the chat list (see panel/agentSettingsMessage), entered from the agent roster avatar —
 * do not wire the two together (reported by a user on 2026-12-02).
 */

import { useSyncExternalStore } from 'react'
import { globalSummary } from '../../ai/settings'
import { saveAgentSettings } from '../../agent/settings'
import { t } from '../../i18n'
import { userAbsPath } from '../../lib/storage'
import type { GroupBodyCtx } from '../learn/workspace/GroupBodyCtx'
import AgentSettingsPanel from '../AgentSettingsPanel'
import SettingsPanel from './SettingsPanel'
import { SettingsSectionSwitch } from './SettingsSectionSwitch'
import { getSettingsSection, setSettingsSection, subscribeSettingsSection } from './section'

export function SettingsPage({ ctx }: { ctx: GroupBodyCtx }) {
  const section = useSyncExternalStore(subscribeSettingsSection, getSettingsSection, getSettingsSection)
  const sectionSwitch = <SettingsSectionSwitch section={section} onChange={setSettingsSection} />

  const openFile = (rel: string, title?: string) => {
    const abs = userAbsPath(rel)
    if (!abs) {
      ctx.onToast(t('External file not found; refresh and try again'))
      return
    }
    ctx.openTab({ kind: 'local', path: abs, title })
  }

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 justify-start bg-paper">
      <div className="flex h-full min-h-0 w-full flex-col">
        <div className="flex min-h-0 flex-1">
          {section === 'general' ? (
            <SettingsPanel
              sectionSwitch={sectionSwitch}
              onRootChanged={ctx.onRootChanged}
              onToast={ctx.onToast}
              scheduleSound={ctx.store.schedule?.sound}
              onScheduleSoundChange={ctx.scheduleActions.setSound}
              onOpenFile={openFile}
            />
          ) : (
            <AgentSettingsPanel
              sectionSwitch={sectionSwitch}
              settings={ctx.agentSettings}
              hasKey={ctx.hasKey}
              model={globalSummary()}
              onChange={(next) => {
                saveAgentSettings(next)
                ctx.onToast(t('Super Tutor settings saved'))
              }}
              goals={ctx.store.goals}
              memory={ctx.store.memory ?? { personal: {} }}
              activeGoalId={ctx.activeGoalId}
              onMemoryCreate={ctx.memoryCreate}
              onMemoryUpdate={ctx.memoryUpdate}
              onMemoryDelete={ctx.memoryDelete}
              onMemoryClearWork={ctx.memoryClearWork}
              onToast={ctx.onToast}
            />
          )}
        </div>
      </div>
    </div>
  )
}
