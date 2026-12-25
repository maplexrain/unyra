/**
 * First-level settings page: configured provider list, create provider (official Logo
 * presets shown), default provider and thinking level.
 */

import { useState } from 'react'
import {
  AlertCircle,
  Check,
  ExternalLink,
  Globe,
  KeyRound,
  Plus,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react'
import {
  findReferencedDeepSeekKey,
  isConfigured,
  labelOf,
  modelEntriesOf,
  modelsOf,
  protocolOf,
  type AiSettings,
  type ProviderConfig,
  type WebSearchSettings,
} from '../../ai/settings'
import { PROVIDERS, type ProviderPreset } from '../../ai/providers'
import { compatLabel, type ReasoningEffort } from '../../ai/types'
import { t } from '../../i18n'
import EffortSlider from '../agent/EffortSlider'
import { ProviderLogo } from './ProviderLogo'

export function ProviderListPage({
  draft,
  configured,
  onOpen,
  onPickPreset,
  onAddCustom,
  onEffort,
  onPickDefault,
  onDelete,
  onUpdateSearch,
  only = 'all',
}: {
  draft: AiSettings
  configured: ProviderConfig[]
  onOpen: (id: string) => void
  onPickPreset: (preset: ProviderPreset) => void
  onAddCustom: () => void
  onEffort: (e: ReasoningEffort) => void
  onPickDefault: (providerId: string, model: string) => void
  onDelete?: (id: string) => void
  onUpdateSearch?: (search: WebSearchSettings) => void
  /** Render only one section (setting center module forms reuse this page part by part); default 'all' */
  only?: 'all' | 'default' | 'search' | 'providers'
}) {
  const [creating, setCreating] = useState(false)
  const createdIds = new Set(draft.providers.map((p) => p.id))
  const showProviders = only === 'all' || only === 'providers'
  const showDefault = only === 'all' || only === 'default'
  const showSearch = only === 'all' || only === 'search'

  const defaultId = configured.some((p) => p.id === draft.global.providerId)
    ? draft.global.providerId
    : (configured[0]?.id ?? '')
  const defaultProvider = configured.find((p) => p.id === defaultId)
  const defaultModel = defaultProvider ? draft.global.model || modelsOf(defaultProvider)[0] || '' : ''

  const dsRef = findReferencedDeepSeekKey(draft)
  const hasReferencedKey = !!dsRef
  const customSearchKey = draft.search?.apiKey?.trim() ?? ''
  const hasCustomKey = !!customSearchKey

  return (
    <>
      {showProviders && (
      <section id="settings-section-providers" className="scroll-mt-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[12.5px] font-medium text-ink-strong">
            {t('Added providers')}
          </span>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[11.5px] font-medium text-ink transition hover:border-seal/50 hover:bg-seal/5 hover:text-seal-deep"
          >
            <Plus size={12} />
            {t('Add new provider')}
          </button>
        </div>

        {draft.providers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line bg-card/40 px-4 py-8 text-center">
            <p className="text-[12.5px] font-medium text-ink-strong">
              {t('No model providers added yet')}
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {draft.providers.map((p) => {
              const isReady = isConfigured(p)
              const entries = modelEntriesOf(p)
              return (
                <li
                  key={p.id}
                  className="group flex items-center gap-2 rounded-xl border border-line bg-card p-1 shadow-2xs transition hover:border-seal/40 hover:bg-seal/[0.02]"
                >
                  <button
                    type="button"
                    onClick={() => onOpen(p.id)}
                    className="flex min-w-0 flex-1 items-center gap-3.5 px-2.5 py-2 text-left"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line/80 bg-paper shadow-2xs">
                      <ProviderLogo id={p.id} protocol={protocolOf(p)} size={22} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-ink-strong">{t(labelOf(p))}</span>
                        <span className="shrink-0 rounded bg-line/60 px-1.5 py-0.5 text-[10px] text-ink-soft">
                          {t(compatLabel(protocolOf(p)))}
                        </span>
                        {isReady ? (
                          p.id === draft.global.providerId && (
                            <span className="flex shrink-0 items-center gap-0.5 rounded bg-seal/10 px-1.5 py-0.5 text-[10.5px] font-medium text-seal-deep">
                              <Star size={9} />
                              {t('Default')}
                            </span>
                          )
                        ) : (
                          <span className="flex shrink-0 items-center gap-0.5 rounded bg-warn/15 px-1.5 py-0.5 text-[10.5px] font-medium text-warn-deep">
                            {t('Configuration incomplete')}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-faint">
                        {isReady ? (
                          <span className="truncate font-mono">
                            {entries.length
                              ? entries.map((m) => m.id).join(' · ')
                              : t('No models configured (click to add)')}
                          </span>
                        ) : (
                          <span className="truncate text-warn-deep/90">
                            {t('API Key not set, click to continue configuration')}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 pr-2">
                    {onDelete && (
                      <button
                        type="button"
                        title={t('Delete provider')}
                        onClick={() => onDelete(p.id)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-faint opacity-50 transition hover:bg-danger/10 hover:text-danger hover:opacity-100"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      title={t('Click to configure')}
                      onClick={() => onOpen(p.id)}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-faint transition hover:bg-line/70 hover:text-ink"
                    >
                      <Settings2 size={14} />
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {/* Preset selection panel, opened/expanded */}
        {creating && (
          <div className="mt-3 rounded-2xl border border-seal/30 bg-card/90 p-4 shadow-sm">
            <div className="mb-2.5 flex items-center justify-between">
              <div>
                <h4 className="text-[13px] font-semibold text-ink-strong">{t('Select model provider to add')}</h4>
              </div>
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="text-[11.5px] text-ink-faint hover:text-ink"
              >
                {t('Collapse')}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
              {PROVIDERS.map((p) => {
                const added = createdIds.has(p.id)
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setCreating(false)
                      onPickPreset(p)
                    }}
                    title={added ? t('This provider is already added; click to view or configure') : t(p.note)}
                    className={`flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition ${
                      added
                        ? 'border-seal/30 bg-seal/[0.04] hover:border-seal/60 hover:bg-seal/[0.08] hover:shadow-2xs'
                        : 'border-line bg-paper hover:border-seal/50 hover:bg-seal/[0.04] hover:shadow-2xs'
                    }`}
                  >
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line/60 bg-card">
                      <ProviderLogo id={p.id} size={18} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[11.5px] font-medium text-ink-strong">
                          {t(p.label)}
                        </span>
                        {added && (
                          <span className="shrink-0 rounded bg-seal/10 px-1 py-0.2 text-[9.5px] font-medium text-seal-deep">
                            {t('Added')}
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[10px] text-ink-faint">
                        {added ? t('Added · Click to configure') : t(p.note)}
                      </div>
                    </div>
                  </button>
                )
              })}

              {/* No-preset custom option (same level as the presets) */}
              <button
                type="button"
                onClick={() => {
                  setCreating(false)
                  onAddCustom()
                }}
                className="flex items-center gap-2.5 rounded-xl border border-line bg-paper p-2.5 text-left transition hover:border-seal/50 hover:bg-seal/[0.04] hover:shadow-2xs"
              >
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line/60 bg-card text-ink-soft">
                  <SlidersHorizontal size={15} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11.5px] font-medium text-ink-strong">
                    {t('Custom (No Preset)')}
                  </div>
                  <div className="truncate text-[10px] text-ink-faint">
                    {t('Freely switch protocols')}
                  </div>
                </div>
              </button>
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-line/70 pt-2.5">
              <span className="text-[11.5px] text-ink-soft">
                {t('Can\'t find your platform?')}
              </span>
              <button
                type="button"
                onClick={() => {
                  setCreating(false)
                  onAddCustom()
                }}
                className="rounded-lg border border-line bg-paper px-3 py-1 text-[11.5px] font-medium text-ink-soft transition hover:border-seal/40 hover:text-seal-deep"
              >
                {t('+ Custom endpoint (OpenAI / Anthropic / Responses compatible)')}
              </button>
            </div>
          </div>
        )}
      </section>
      )}

      {/* Default model and global thinking level */}
      {showDefault && (
      <>
      <section className="rounded-xl border border-seal/25 bg-seal/[0.03] p-4">
        <div className="mb-2.5 flex items-center gap-1.5">
          <Star size={13} className="text-seal" />
          <span className="text-[12.5px] font-medium text-seal-deep">{t('Default provider & primary model')}</span>
        </div>
        {configured.length === 0 ? (
          <p className="text-[11.5px] leading-relaxed text-ink-faint">
            {t('No configured providers yet. Adding one will automatically make it default.')}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="min-w-0">
              <span className="mb-1 block text-[11.5px] text-ink-soft">{t('Default provider')}</span>
              <select
                value={defaultId}
                onChange={(e) => onPickDefault(e.target.value, '')}
                className="w-full rounded-lg border border-line bg-card px-2.5 py-1.5 text-[12.5px] text-ink-strong outline-none transition focus:border-seal/60"
              >
                {configured.map((p) => (
                  <option key={p.id} value={p.id}>
                    {labelOf(p)}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              <span className="mb-1 block text-[11.5px] text-ink-soft">{t('Default model')}</span>
              <select
                value={defaultModel}
                onChange={(e) => onPickDefault(defaultId, e.target.value)}
                className="w-full rounded-lg border border-line bg-card px-2.5 py-1.5 font-mono text-[12px] text-ink-strong outline-none transition focus:border-seal/60"
              >
                {defaultProvider &&
                  modelEntriesOf(defaultProvider).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name || m.id}
                    </option>
                  ))}
                {(!defaultProvider || !modelEntriesOf(defaultProvider).length) && (
                  <option value="">{t('(No models added yet)')}</option>
                )}
              </select>
            </label>
          </div>
        )}
      </section>

      {/* Thinking level slider */}
      <section className="rounded-xl border border-line bg-card/60 p-4">
        <div className="mb-2 flex items-center gap-1.5">
          <Sparkles size={13} className="text-seal" />
          <span className="text-[12.5px] font-medium text-ink-strong">{t('Global reasoning effort')}</span>
        </div>
        <EffortSlider value={draft.global.effort} onChange={onEffort} />
      </section>
      </>
      )}

      {/* Web search configuration */}
      {showSearch && (
      <section id="settings-section-search" className="rounded-xl border border-line bg-card/60 p-4 scroll-mt-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Globe size={14} className="text-seal" />
            <span className="text-[12.5px] font-medium text-ink-strong">{t('Web search configuration')}</span>
          </div>
        </div>

        <div className="rounded-xl border border-line/80 bg-paper/60 p-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line/80 bg-card shadow-2xs">
                <ProviderLogo id="deepseek" protocol="openai" size={22} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium text-ink-strong">
                    {t('DeepSeek Official Search (Search & Fetch)')}
                  </span>
                  <span className="rounded bg-line/60 px-1.5 py-0.5 text-[10px] text-ink-soft">
                    {t('Official service')}
                  </span>
                  {hasCustomKey ? (
                    <span className="flex items-center gap-1 rounded bg-seal/10 px-1.5 py-0.5 text-[10.5px] font-medium text-seal-deep">
                      <KeyRound size={10} />
                      {t('Dedicated key configured')}
                    </span>
                  ) : hasReferencedKey ? (
                    <span className="flex items-center gap-1 rounded bg-seal/10 px-1.5 py-0.5 text-[10.5px] font-medium text-seal-deep">
                      <Check size={10} />
                      {t('Auto-reusing provider')}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 rounded bg-warn/15 px-1.5 py-0.5 text-[10.5px] font-medium text-warn-deep">
                      <AlertCircle size={10} />
                      {t('No key configured')}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 border-t border-line/60 pt-3 flex flex-col gap-2.5">
            {hasReferencedKey ? (
              <div className="rounded-lg border border-seal/30 bg-seal/[0.04] px-3 py-2 text-[11.5px] text-seal-deep flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Check size={14} className="shrink-0 text-seal" />
                  <span>
                    {t(
                      'Automatically reusing API key from configured DeepSeek provider ({0}); no extra setup needed.',
                      labelOf(dsRef.provider),
                    )}
                  </span>
                </div>
                {hasCustomKey && (
                  <button
                    type="button"
                    onClick={() => onUpdateSearch?.({ provider: 'deepseek', apiKey: '' })}
                    className="shrink-0 text-[11px] font-medium underline hover:text-seal-deep"
                  >
                    {t('Clear custom key (restore auto-reference)')}
                  </button>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-warn/30 bg-warn/[0.05] px-3 py-2 text-[11.5px] text-warn-deep flex items-center gap-2">
                <AlertCircle size={14} className="shrink-0 text-warn" />
                <span>
                  {t('No configured DeepSeek provider detected. Enter a DeepSeek API key here or add a DeepSeek official provider above.')}
                </span>
              </div>
            )}

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <label className="text-[11.5px] font-medium text-ink-soft">
                  {hasReferencedKey ? t('Override default API key (optional)') : t('DeepSeek API Key')}
                </label>
                <a
                  href="https://platform.deepseek.com/api_keys"
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 text-[11px] text-ink-faint hover:text-seal hover:underline"
                >
                  <span>{t('Get a key from the DeepSeek platform')}</span>
                  <ExternalLink size={10} />
                </a>
              </div>
              <input
                type="password"
                value={draft.search?.apiKey ?? ''}
                onChange={(e) => onUpdateSearch?.({ provider: 'deepseek', apiKey: e.target.value })}
                placeholder={
                  hasReferencedKey
                    ? t('Reusing provider key automatically (enter a dedicated DeepSeek API key here to override)')
                    : 'sk-...'
                }
                className="w-full rounded-lg border border-line bg-card px-2.5 py-1.5 font-mono text-[12px] text-ink-strong outline-none transition focus:border-seal/60 placeholder:font-sans placeholder:text-ink-faint/70"
              />
            </div>
          </div>
        </div>
      </section>
      )}
    </>
  )
}
