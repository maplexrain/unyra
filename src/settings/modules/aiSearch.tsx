/**
 * Built-in setting module: web search configuration (Settings → Models → Web search).
 * Form reuses the real ProviderListPage (only its search section).
 */
import { useSyncExternalStore } from 'react'
import {
  isConfigured,
  loadAiSettings,
  saveAiSettings,
  subscribeAiSettings,
  type WebSearchSettings,
} from '../../ai/settings'
import { ProviderListPage } from '../../components/settings/ProviderListPage'
import { registerSettingModule } from '../registry'

function AiSearchForm() {
  const draft = useSyncExternalStore(subscribeAiSettings, loadAiSettings)
  return (
    <ProviderListPage
      draft={draft}
      configured={draft.providers.filter(isConfigured)}
      onOpen={() => {}}
      onPickPreset={() => {}}
      onAddCustom={() => {}}
      onEffort={() => {}}
      onPickDefault={() => {}}
      onUpdateSearch={(search) => saveAiSettings({ ...loadAiSettings(), search })}
      only="search"
    />
  )
}

registerSettingModule({
  id: 'ai.search',
  title: 'Web search configuration',
  description: 'Web search service settings: currently DeepSeek official search; provide a separate API key or reuse the configured DeepSeek provider key.',
  fields: [
    {
      key: 'provider',
      type: 'select',
      label: 'Search service',
      description: 'Search engine vendor',
      options: [{ value: 'deepseek', label: 'DeepSeek official search' }],
    },
    {
      key: 'apiKey',
      type: 'string',
      label: 'Separate API key',
      description: 'Empty reuses the configured DeepSeek provider key automatically',
      placeholder: 'sk-...',
    },
  ],
  get: () => {
    const search = loadAiSettings().search
    return { provider: search?.provider ?? 'deepseek', apiKey: search?.apiKey ?? '' }
  },
  set: (patch) => {
    const cur = loadAiSettings()
    const provider = patch.provider !== undefined ? patch.provider : (cur.search?.provider ?? 'deepseek')
    if (provider !== 'deepseek') return { ok: false, error: 'provider only supports deepseek for now' }
    const apiKey = patch.apiKey !== undefined ? String(patch.apiKey).trim() : (cur.search?.apiKey ?? '').trim()
    const next: WebSearchSettings = { provider: 'deepseek', ...(apiKey ? { apiKey } : {}) }
    saveAiSettings({ ...cur, search: next })
    return { ok: true }
  },
  form: AiSearchForm,
})