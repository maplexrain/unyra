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
      : t('Provider default (first)')

  return (
    <div className="flex flex-col divide-y divide-line/60">
      <section className="py-4">
        <SectionHead
          title={t('Provider · model')}
          hint={t('This agent\'s own model; leave unchanged to follow global default. Takes effect next round without affecting the current conversation.')}
        />
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5">
            <span className="w-14 shrink-0 text-[12px] text-ink-soft">{t('Providers')}</span>
            <select
              value={profile.providerId ?? ''}
              onChange={(e) => onChange({ providerId: e.target.value || undefined, model: undefined })}
              className={selectClass + ' max-w-[320px] flex-1'}
            >
              <option value="">{t('Follow global')}（{globalProv ? labelOf(globalProv) : t('Not configured')}）</option>
              {ai.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {labelOf(p)}
                  {isConfigured(p) ? '' : t('(Key not configured)')}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="w-14 shrink-0 text-[12px] text-ink-soft">{t('Model')}</span>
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
              <option value="">{t('Follow global')}（{effectiveModelLabel}）</option>
              {modelOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <span className="min-w-0 flex-1 truncate text-[11px] text-ink-faint">
              {effectiveProv
                ? `${t('Active')}: ${labelOf(effectiveProv)} · ${profile.model?.trim() || t('Default model')}`
                : t('No providers configured yet')}
            </span>
          </div>
        </div>
      </section>

      <section className="py-4">
        <SectionHead
          title={t('Thinking effort')}
          hint={t(
            'This agent\'s own effort level; unchanged follows the global slider. Changing it may switch the provider\'s cache engine and reset prefix cache for long conversations.',
          )}
        />
        <div className="flex max-w-[340px] flex-col gap-2">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="text-ink-soft">
              {profile.effort === undefined
                ? `${t('Follow global')}（${t(REASONING_LABEL[globalEffort(ai)])}）`
                : `${t('Custom effort')}：${t(REASONING_LABEL[profile.effort])}`}
            </span>
            {profile.effort !== undefined && (
              <button
                type="button"
                onClick={() => onChange({ effort: undefined })}
                className="cursor-pointer text-[11px] text-seal hover:underline"
              >
                {t('Follow global again')}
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
