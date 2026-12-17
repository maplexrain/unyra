/**
 * Built-in setting module: default provider / main model / global thinking depth
 * (Settings → Models → Providers & models). Form reuses the real ProviderListPage
 * (only its default-model + effort sections).
 */
import { useSyncExternalStore } from 'react'
import {
  isConfigured,
  loadAiSettings,
  saveAiSettings,
  subscribeAiSettings,
  type GlobalSelection,
} from '../../ai/settings'
import { REASONING_EFFORTS, REASONING_LABEL, type ReasoningEffort } from '../../ai/types'
import { ProviderListPage } from '../../components/settings/ProviderListPage'
import { registerSettingModule } from '../registry'

function useAiSettings() {
  return useSyncExternalStore(subscribeAiSettings, loadAiSettings)
}

function patchGlobal(patch: Partial<GlobalSelection>): void {
  const cur = loadAiSettings()
  saveAiSettings({ ...cur, global: { ...cur.global, ...patch } })
}

function AiDefaultForm() {
  const draft = useAiSettings()
  return (
    <ProviderListPage
      draft={draft}
      configured={draft.providers.filter(isConfigured)}
      onOpen={() => {}}
      onPickPreset={() => {}}
      onAddCustom={() => {}}
      onEffort={(effort) => patchGlobal({ effort })}
      onPickDefault={(providerId, model) => patchGlobal({ providerId, model })}
      only="default"
    />
  )
}

registerSettingModule({
  id: 'ai.default',
  title: '默认模型与思考深度',
  description: '默认使用的模型提供商、主用模型，以及全局思考程度（low / medium / high / max / none）。',
  fields: [
    {
      key: 'providerId',
      type: 'string',
      label: '默认提供商',
      description: '已配置的提供商 id；留空表示使用第一个已配置的提供商',
    },
    {
      key: 'model',
      type: 'string',
      label: '默认模型',
      description: '主用模型 id；留空表示使用该提供商的第一个模型',
    },
    {
      key: 'effort',
      type: 'select',
      label: '思考程度',
      description: '全局思考深度（推理力度）',
      options: REASONING_EFFORTS.map((e) => ({ value: e, label: REASONING_LABEL[e] })),
    },
  ],
  get: () => {
    const s = loadAiSettings()
    return { providerId: s.global.providerId, model: s.global.model, effort: s.global.effort }
  },
  set: (patch) => {
    const cur = loadAiSettings()
    const next: Partial<GlobalSelection> = {}
    if (patch.providerId !== undefined) {
      const id = String(patch.providerId)
      if (id && !cur.providers.some((p) => p.id === id)) {
        return { ok: false, error: `没有这个提供商：${id}` }
      }
      next.providerId = id
    }
    if (patch.model !== undefined) next.model = String(patch.model)
    if (patch.effort !== undefined) {
      if (!REASONING_EFFORTS.includes(patch.effort as ReasoningEffort)) {
        return { ok: false, error: `effort 必须是 ${REASONING_EFFORTS.join(' / ')} 之一` }
      }
      next.effort = patch.effort as ReasoningEffort
    }
    if (!Object.keys(next).length) return { ok: false, error: '没有可应用的选项' }
    patchGlobal(next)
    return { ok: true }
  },
  form: AiDefaultForm,
})