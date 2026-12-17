/**
 * The setting-change bubble in the chat channel (produced by api.setting.set): shows what the
 * agent changed, the status (pending / applied / failed), and renders the setting module's own
 * form inline so the user can adjust the values right inside the bubble.
 */
import { Settings2 } from 'lucide-react'
import type { ChannelSetting } from '../../../agent/types'
import { getSettingModule } from '../../../settings'
import { t } from '../../../i18n'

export function SettingBubble({ setting, actorName }: { setting: ChannelSetting; actorName: string }) {
  const module = getSettingModule(setting.moduleId)
  const title = module?.title ?? setting.moduleTitle ?? setting.moduleId
  const Form = module?.form
  const statusText =
    setting.status === 'applied'
      ? t('已生效')
      : setting.status === 'failed'
        ? t('应用失败')
        : t('正在应用…')
  return (
    <div className="w-full max-w-[450px] overflow-hidden" data-setting-bubble={setting.id}>
      <div className="w-full rounded-lg border border-seal/25 bg-bubble-agent px-3 py-2.5 shadow-[0_8px_24px_rgba(31,27,23,0.08)]">
        <div className="flex items-center gap-1.5 px-0.5 pb-1.5 text-[11px]">
          <Settings2 size={12} className="shrink-0 text-seal" />
          <span className="min-w-0 flex-1 truncate font-medium text-ink-strong">
            {t('{0} 调整了设置：{1}', actorName, title)}
          </span>
          <span className="shrink-0 text-ink-faint">{statusText}</span>
        </div>
        <div className="rounded-md bg-paper/60 px-2.5 py-2">
          <p className="whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ink">{setting.description}</p>
          {Form ? (
            <div className="mt-2 max-h-[min(56vh,520px)] overflow-x-hidden overflow-y-auto border-t border-line/60 pt-2">
              <Form compact />
            </div>
          ) : null}
        </div>
        {setting.status === 'failed' && setting.error ? (
          <div className="mt-1.5 px-0.5 text-[11px] text-red-500">{setting.error}</div>
        ) : null}
      </div>
    </div>
  )
}