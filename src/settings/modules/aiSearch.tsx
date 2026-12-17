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
  title: '网络搜索配置',
  description: '联网搜索服务配置：当前支持 DeepSeek 官方搜索，可填独立 API Key 或复用已配置的 DeepSeek 提供商密钥。',
  fields: [
    {
      key: 'provider',
      type: 'select',
      label: '搜索服务',
      description: '搜索引擎厂商',
      options: [{ value: 'deepseek', label: 'DeepSeek 官方搜索' }],
    },
    {
      key: 'apiKey',
      type: 'string',
      label: '独立 API Key',
      description: '留空表示自动复用已配置的 DeepSeek 提供商密钥',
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
    if (provider !== 'deepseek') return { ok: false, error: 'provider 目前只支持 deepseek' }
    const apiKey = patch.apiKey !== undefined ? String(patch.apiKey).trim() : (cur.search?.apiKey ?? '').trim()
    const next: WebSearchSettings = { provider: 'deepseek', ...(apiKey ? { apiKey } : {}) }
    saveAiSettings({ ...cur, search: next })
    return { ok: true }
  },
  form: AiSearchForm,
})