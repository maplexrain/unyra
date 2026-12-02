/**
 * 设置页的统一外壳：常规设置与**全局**智能体设置合并成一枚文档页签。
 *
 * 「常规 / 全局智能体」的切换住在两套面板自己的左栏顶部（见 SettingsSectionSwitch），
 * 所以外壳只负责 section 状态与页面底色。面板铺满可用宽度，实际控件列由面板自己限宽。
 *
 * 注意：这里的「全局智能体」是跨 agent 的机制（原生文件权限、提示词文件库、全队记忆总览）；
 * **单个智能体自己的设置**是另一枚页签（kind = agentProfile，见 workspace/AgentProfileTab），
 * 入口在智能体名册的头像上——两者别接串（2026-12-02 用户报过）。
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
      ctx.onToast(t('找不到这个外部文件，刷新页面后再试'))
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
                ctx.onToast(t('超级导师设置已保存'))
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
