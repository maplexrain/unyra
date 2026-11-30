import { useSyncExternalStore } from 'react'
import type { AgentProfile } from '../../../../agent/agentProfile'
import { REASONING_LABEL, type ReasoningEffort } from '../../../../ai/types'
import {
  globalEffort,
  globalProvider,
  isConfigured,
  labelOf,
  loadAiSettings,
  modelsOf,
  subscribeAiSettings,
} from '../../../../ai/settings'
import EffortSlider from '../../../agent/EffortSlider'
import { t } from '../../../../i18n'
import { SectionHead, selectClass } from './shared'

export function ModelTab({
  profile,
  onChange,
}: {
  profile: AgentProfile
  onChange: (patch: Partial<AgentProfile>) => void
}) {
  const ai = useSyncExternalStore(subscribeAiSettings, loadAiSettings)
  const globalProv = globalProvider(ai)
  const profileProv = profile.providerId?.trim()
    ? ai.providers.find((p) => p.id === profile.providerId?.trim())
    : undefined
  const effectiveProv = profileProv ?? globalProv
  const modelOptions = effectiveProv ? modelsOf(effectiveProv) : []
  const effectiveModelLabel =
    profile.model?.trim() && modelOptions.includes(profile.model.trim())
      ? profile.model.trim()
      : t('该提供商默认（第一个）')

  return (
    <div className="flex flex-col divide-y divide-line/60">
      <section className="py-4">
        <SectionHead
          title={t('提供商 · 模型')}
          hint={t('这位智能体自己的模型选择；没改就跟随全局默认。改下一轮生效，进行中的对话不受影响。')}
        />
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5">
            <span className="w-14 shrink-0 text-[12px] text-ink-soft">{t('提供商')}</span>
            <select
              value={profile.providerId ?? ''}
              onChange={(e) => onChange({ providerId: e.target.value || undefined, model: undefined })}
              className={selectClass + ' max-w-[320px] flex-1'}
            >
              <option value="">{t('跟随全局')}（{globalProv ? labelOf(globalProv) : t('未配置')}）</option>
              {ai.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {labelOf(p)}
                  {isConfigured(p) ? '' : t('（未配置 Key）')}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="w-14 shrink-0 text-[12px] text-ink-soft">{t('模型')}</span>
            <select
              value={profile.model?.trim() ?? ''}
              onChange={(e) => {
                const v = e.target.value
                if (!v) {
                  onChange({ model: undefined })
                  return
                }
                onChange(profileProv ? { model: v } : { providerId: effectiveProv?.id, model: v })
              }}
              className={selectClass + ' max-w-[320px] flex-1'}
            >
              <option value="">{t('跟随全局')}（{effectiveModelLabel}）</option>
              {modelOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <span className="min-w-0 flex-1 truncate text-[11px] text-ink-faint">
              {effectiveProv
                ? `${t('生效')}: ${labelOf(effectiveProv)} · ${profile.model?.trim() || t('默认模型')}`
                : t('尚未配置任何提供商')}
            </span>
          </div>
        </div>
      </section>

      <section className="py-4">
        <SectionHead
          title={t('思考强度')}
          hint={t(
            '这位智能体自己的档位；没改就跟随全局滑条。注意：换档可能整体更换服务商的缓存引擎，已有长对话的前缀缓存会重置。',
          )}
        />
        <div className="flex max-w-[340px] flex-col gap-2">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="text-ink-soft">
              {profile.effort === undefined
                ? `${t('跟随全局')}（${t(REASONING_LABEL[globalEffort(ai)])}）`
                : `${t('独立档位')}：${t(REASONING_LABEL[profile.effort])}`}
            </span>
            {profile.effort !== undefined && (
              <button
                type="button"
                onClick={() => onChange({ effort: undefined })}
                className="cursor-pointer text-[11px] text-seal hover:underline"
              >
                {t('恢复跟随全局')}
              </button>
            )}
          </div>
          <EffortSlider
            value={(profile.effort ?? globalEffort(ai)) as ReasoningEffort}
            onChange={(next) => onChange({ effort: next })}
          />
        </div>
      </section>
    </div>
  )
}
