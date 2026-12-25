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
  title: 'Default model & thinking depth',
  description: 'Default model provider, main model, and global thinking effort (low / medium / high / max / none).',
  fields: [
    {
      key: 'providerId',
      type: 'string',
      label: 'Default provider',
      description: 'Configured provider id; empty means the first configured provider',
    },
    {
      key: 'model',
      type: 'string',
      label: 'Default model',
      description: 'Main model id; empty means the provider\'s first model',
    },
    {
      key: 'effort',
      type: 'select',
      label: 'Thinking depth',
      description: 'Global thinking effort (reasoning depth)',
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
        return { ok: false, error: `No such provider: ${id}` }
      }
      next.providerId = id
    }
    if (patch.model !== undefined) next.model = String(patch.model)
    if (patch.effort !== undefined) {
      if (!REASONING_EFFORTS.includes(patch.effort as ReasoningEffort)) {
        return { ok: false, error: `effort must be one of ${REASONING_EFFORTS.join(' / ')}` }
      }
      next.effort = patch.effort as ReasoningEffort
    }
    if (!Object.keys(next).length) return { ok: false, error: 'No applicable options' }
    patchGlobal(next)
    return { ok: true }
  },
  form: AiDefaultForm,
})