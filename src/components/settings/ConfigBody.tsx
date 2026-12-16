/**
 * Config form for one provider:
 * split into 'basic config' and 'advanced config', friendly to agent newcomers and
 * reducing information noise. Can auto-detect and fetch the model list, supports official
 * Logo marks, and needs no explicit save (auto-save).
 */

import { useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react'
import {
  ALL_MODALITIES,
  CONTEXT_PRESETS,
  CUSTOM_PREFIX,
  MODALITY_LABEL,
  baseUrlOf,
  isCustomConfig,
  isCustomId,
  labelOf,
  makeModelEntry,
  modelEntriesOf,
  modelsOf,
  protocolOf,
  withKnownModelMeta,
  type InputModality,
  type ModelEntry,
  type ProviderConfig,
} from '../../ai/settings'
import { PROVIDERS, endpoint, presetOf, type ProviderPreset } from '../../ai/providers'
import { COMPAT_META, COMPAT_PROTOCOLS, compatLabel, type ProviderProtocol } from '../../ai/types'
import { AiRequestError, chatCompleteWith, listModelsWith } from '../../ai/client'
import { NO_AUTOFILL } from '../../lib/autofill'
import { t } from '../../i18n'
import { KeyField } from './KeyField'
import { formatContext, headersToText, inputBase, parseHeaders } from './fields'
import { resolveDraft, type StatusState } from './providerDraft'
import { ProviderLogo } from './ProviderLogo'
import { TemperatureOmitField } from './TemperatureOmitField'
import { FilesApiFields, ServerToolsFields } from './providerToolFields'

export function ConfigBody({
  cfg,
  takenIds,
  status,
  setStatus,
  patchProvider,
  replaceConfig,
  onDelete,
}: {
  cfg: ProviderConfig
  /** Id already taken by another provider: used to block switching to an existing preset */
  takenIds: string[]
  status: StatusState
  setStatus: (s: StatusState) => void
  patchProvider: (id: string, patch: Partial<ProviderConfig>) => void
  replaceConfig: (fromId: string, next: ProviderConfig) => void
  onDelete: (id: string, opts?: { silent?: boolean }) => void
}) {
  const [activeTab, setActiveTab] = useState<'basic' | 'advanced'>('basic')
  const [headerText, setHeaderText] = useState(() => headersToText(cfg.extraHeaders))
  const [fetched, setFetched] = useState<string[]>([])
  const [fetchingModels, setFetchingModels] = useState(false)
  const [selectedFetched, setSelectedFetched] = useState('')
  const [manualModelId, setManualModelId] = useState('')
  const busy = status.kind === 'busy' || fetchingModels

  const custom = isCustomConfig(cfg)
  const preset = custom ? undefined : presetOf(cfg.id)
  const entries = modelEntriesOf(cfg)
  const headers = parseHeaders(headerText)
  const key = cfg.apiKey.trim()
  const protocol = protocolOf(cfg)
  const meta = COMPAT_META[protocol]
  /** Custom is freely selectable; built-ins only offer the switch when the preset explicitly allows multiple protocols (OpenAI official: chat / responses) */
  const protocolOptions: ProviderProtocol[] = custom ? COMPAT_PROTOCOLS : (preset?.protocols ?? [])
  const canSwitchProtocol = protocolOptions.length > 1
  const effectiveBaseUrl = baseUrlOf(cfg)
  const actualUrl = endpoint(
    effectiveBaseUrl,
    preset && (preset.protocol ?? 'openai') === protocol ? preset.chatPath : meta.chatPath,
  )

  /* ---- Preset / compatibility format switch ---- */

  const switchPreset = (p: ProviderPreset) => {
    // Already on this preset and non-custom: no need to switch again
    if (!custom && p.id === cfg.id) return
    if (takenIds.includes(p.id)) {
      setStatus({ kind: 'fail', msg: t('已经有一条「{0}」配置了，不能再切过来', p.label) })
      return
    }
    setStatus({ kind: 'idle' })
    replaceConfig(cfg.id, {
      id: p.id,
      kind: 'provider',
      label: '',
      baseUrl: '',
      apiKey: cfg.apiKey,
      models: cfg.models,
      extraHeaders: cfg.extraHeaders,
    })
    setStatus({ kind: 'ok', msg: t('已切换为 {0}', p.label) })
  }

  const switchToCustom = () => {
    if (custom) return
    setStatus({ kind: 'idle' })
    const newId = isCustomId(cfg.id) ? cfg.id : `${CUSTOM_PREFIX}${crypto.randomUUID()}`
    // Keep the current protocol: after OpenAI official switches to Responses and then to custom, it must not silently fall back to chat
    const keepProtocol = protocol
    replaceConfig(cfg.id, {
      id: newId,
      kind: 'custom',
      compat: keepProtocol,
      label: cfg.label || (preset ? t('{0}（自定义）', preset.label) : t('自定义配置')),
      baseUrl: cfg.baseUrl || preset?.baseUrl || COMPAT_META[keepProtocol].defaultBaseUrl,
      apiKey: cfg.apiKey,
      models: cfg.models,
      extraHeaders: cfg.extraHeaders,
    })
    setStatus({ kind: 'ok', msg: t('已切换为无预设自定义配置（保留当前协议）') })
  }

  const switchProtocol = (c: ProviderProtocol) => {
    if (!canSwitchProtocol || protocol === c) return
    setStatus({ kind: 'idle' })
    if (custom) {
      const oldMeta = cfg.compat ? COMPAT_META[cfg.compat] : undefined
      const newMeta = COMPAT_META[c]
      const nextBaseUrl =
        !cfg.baseUrl || (oldMeta && cfg.baseUrl === oldMeta.defaultBaseUrl)
          ? newMeta.defaultBaseUrl
          : cfg.baseUrl
      patchProvider(cfg.id, { compat: c, baseUrl: nextBaseUrl })
    } else {
      // Built-in preset address is decided by the preset; only the protocol choice is recorded
      patchProvider(cfg.id, { compat: c })
    }
    setStatus({ kind: 'ok', msg: t('已切换协议为 {0}', compatLabel(c)) })
  }

  /* ---- Model management ---- */

  const addModel = (modelIdToAdd?: string) => {
    const id = (modelIdToAdd ?? manualModelId).trim()
    if (!id) {
      setStatus({ kind: 'fail', msg: t('请填写模型 ID') })
      return
    }
    if (entries.some((m) => m.id === id)) {
      setStatus({ kind: 'fail', msg: t('模型 ID「{0}」已存在', id) })
      return
    }
    const entry = withKnownModelMeta(cfg, makeModelEntry(id))
    patchProvider(cfg.id, { models: [...cfg.models, entry] })
    setManualModelId('')
    setStatus({ kind: 'ok', msg: t('已添加模型 {0}', id) })
  }

  const removeModel = (index: number) => {
    patchProvider(cfg.id, { models: cfg.models.filter((_, i) => i !== index) })
  }

  const setAsDefaultModel = (index: number) => {
    if (index === 0) return
    const target = cfg.models[index]
    const others = cfg.models.filter((_, i) => i !== index)
    patchProvider(cfg.id, { models: [target, ...others] })
  }

  const updateModel = (index: number, patch: Partial<ModelEntry>) => {
    patchProvider(cfg.id, { models: cfg.models.map((m, i) => (i === index ? { ...m, ...patch } : m)) })
  }

  const toggleModality = (index: number, m: InputModality) => {
    const cur = cfg.models[index]
    const has = cur.inputModalities.includes(m)
    if (m === 'text' && has) return
    updateModel(index, {
      inputModalities: has ? cur.inputModalities.filter((x) => x !== m) : [...cur.inputModalities, m],
    })
  }

  /* ---- Fetch model list and auto-generate config ---- */

  const runFetchModels = async (silent = false) => {
    if (fetchingModels) return
    if (headers.error) {
      if (!silent) setStatus({ kind: 'fail', msg: headers.error })
      return
    }
    setFetchingModels(true)
    if (!silent) setStatus({ kind: 'busy' })
    try {
      const ids = await listModelsWith(resolveDraft(cfg, headers.value))
      setFetched(ids)
      if (ids.length === 0) {
        if (!silent) {
          setStatus({
            kind: 'fail',
            msg: t('该提供商未返回任何模型，请在下方手动填写模型 ID'),
          })
        }
        return
      }

      // If no model is configured yet, auto-generate model config for the user
      if (cfg.models.length === 0) {
        // Take the first 8 common/available models to auto-generate, avoiding a flood of hundreds of non-chat models at once
        const autoModels = ids.slice(0, 8).map((mid) => withKnownModelMeta(cfg, makeModelEntry(mid)))
        patchProvider(cfg.id, { models: autoModels })
        setStatus({
          kind: 'ok',
          msg: t('已成功获取 {0} 个模型，并自动生成了推荐配置！', ids.length),
        })
      } else {
        setStatus({
          kind: 'ok',
          msg: t('已成功获取 {0} 个可用模型，可从下方快捷添加', ids.length),
        })
      }
    } catch (err) {
      if (!silent) {
        setStatus({
          kind: 'fail',
          msg: err instanceof AiRequestError ? err.message : t('获取模型失败，请检查 API 地址与 Key'),
        })
      }
    } finally {
      setFetchingModels(false)
    }
  }

  /* ---- Connectivity test ---- */

  const runTest = async () => {
    if (!key || busy) return
    if (headers.error) {
      setStatus({ kind: 'fail', msg: headers.error })
      return
    }
    const model = modelsOf(cfg)[0]
    if (!model) {
      setStatus({ kind: 'fail', msg: t('请先配置至少一个模型，再测试连接') })
      return
    }
    setStatus({ kind: 'busy' })
    try {
      const text = await chatCompleteWith(resolveDraft(cfg, headers.value), model, {
        messages: [{ role: 'user', content: t('测试连接') }],
        temperature: 0.5,
        purpose: 'test',
      })
      setStatus({ kind: 'ok', msg: text ? t('连接成功！模型响应正常') : t('连接成功') })
    } catch (err) {
      setStatus({ kind: 'fail', msg: err instanceof AiRequestError ? err.message : t('连接测试失败') })
    }
  }

  const extraHeaderField = (preset?.form ?? []).find((f) => f.key === 'extraHeaders')

  return (
    <div className="flex flex-col gap-4">
      {/* Header hero area: official Logo, provider name, protocol badge and quick actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-card/70 p-4 shadow-2xs">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line/80 bg-paper shadow-2xs">
            <ProviderLogo id={cfg.id} protocol={protocol} size={26} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-[15px] font-semibold text-ink-strong">{labelOf(cfg)}</h3>
              <span className="rounded-full bg-line/60 px-2 py-0.5 text-[10.5px] font-medium text-ink-soft">
                {t(compatLabel(protocol))}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {preset?.consoleUrl && (
            <a
              href={preset.consoleUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
            >
              <span>{t('申请 Key')}</span>
              <ExternalLink size={11} />
            </a>
          )}
          <button
            type="button"
            onClick={runTest}
            disabled={!key || busy}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[11.5px] font-medium text-ink transition hover:border-seal/50 hover:bg-seal/5 hover:text-seal-deep disabled:pointer-events-none disabled:opacity-40"
          >
            {busy && status.kind === 'busy' ? (
              <Loader2 size={12} className="animate-spin text-seal" />
            ) : (
              <PlugZap size={12} className="text-seal" />
            )}
            {t('测试连接')}
          </button>
        </div>
      </div>

      {/* Status message */}
      {status.kind === 'ok' && (
        <div className="flex items-start gap-2 rounded-xl border border-ok-text/25 bg-ok-text/5 px-3.5 py-2 text-[12px] leading-relaxed text-ok-text">
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
          <span className="min-w-0">{t(status.msg)}</span>
        </div>
      )}
      {status.kind === 'fail' && (
        <div className="flex items-start gap-2 rounded-xl border border-seal/25 bg-seal/5 px-3.5 py-2 text-[12px] leading-relaxed text-seal-deep">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span className="min-w-0">{t(status.msg)}</span>
        </div>
      )}

      {/* Split tabs: basic config (beginner-friendly) vs advanced config */}
      <div className="flex border-b border-line">
        <button
          type="button"
          onClick={() => setActiveTab('basic')}
          className={`flex items-center gap-1.5 border-b-2 px-4 py-2 text-[12.5px] font-medium transition ${
            activeTab === 'basic'
              ? 'border-seal text-seal-deep'
              : 'border-transparent text-ink-soft hover:text-ink'
          }`}
        >
          <Sparkles size={13} />
          {t('基础配置')}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('advanced')}
          className={`flex items-center gap-1.5 border-b-2 px-4 py-2 text-[12.5px] font-medium transition ${
            activeTab === 'advanced'
              ? 'border-seal text-seal-deep'
              : 'border-transparent text-ink-soft hover:text-ink'
          }`}
        >
          <SlidersHorizontal size={13} />
          {t('高级配置')}
        </button>
      </div>

      {/* ==================== 1. Basic config ==================== */}
      {activeTab === 'basic' && (
        <div className="flex flex-col gap-4">
          {/* ① API Key & base URL */}
          <div className="rounded-xl border border-line bg-card/50 p-4">
            <div className="grid grid-cols-1 gap-3.5">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="moji-field-apiKey" className="text-[12px] font-medium text-ink-strong">
                    API Key
                  </label>
                  {preset?.authHint && (
                    <span className="text-[11px] text-ink-faint">
                      {t('鉴权格式：')}<span className="font-mono">{t(preset.authHint)}</span>
                    </span>
                  )}
                </div>
                <KeyField
                  id="moji-field-apiKey"
                  value={cfg.apiKey}
                  onChange={(v) => {
                    patchProvider(cfg.id, { apiKey: v })
                    setStatus({ kind: 'idle' })
                  }}
                  onBlur={() => {
                    // Once a key is filled and no model is configured yet, probe and fetch the model list automatically
                    if (cfg.apiKey.trim() && cfg.models.length === 0) {
                      void runFetchModels(true)
                    }
                  }}
                />
                <p className="mt-1.5 text-[11px] text-ink-faint">
                  {preset?.setupHint ? t(preset.setupHint) : t('API Key 仅安全保存在您的本地设备上。')}
                </p>
              </div>

              {/* Base URL */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="moji-field-baseUrl" className="text-[12px] font-medium text-ink-strong">
                    {t('接口地址（API Base URL）')}
                  </label>
                  {!custom && (
                    <span className="text-[11px] text-ink-faint">
                      {t('官方地址已内置，如走私有中转或反代可直接在此修改')}
                    </span>
                  )}
                </div>
                <input
                  id="moji-field-baseUrl"
                  value={cfg.baseUrl}
                  onChange={(e) => {
                    patchProvider(cfg.id, { baseUrl: e.target.value })
                    setStatus({ kind: 'idle' })
                  }}
                  placeholder={custom ? meta.defaultBaseUrl : (preset?.baseUrl ?? meta.defaultBaseUrl)}
                  spellCheck={false}
                  className={`${inputBase} w-full font-mono text-[12px]`}
                  {...NO_AUTOFILL}
                />
              </div>
            </div>
          </div>

          {/* ①′ Server-side tools (web search / read links): only shown for presets that declare support (DeepSeek) */}
          <ServerToolsFields cfg={cfg} preset={preset} patchProvider={patchProvider} />

          {/* ② Model list config (auto-fetch + simple selection) */}
          <div className="rounded-xl border border-line bg-card/50 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-[12.5px] font-medium text-ink-strong">{t('模型配置')}</h4>
                <p className="mt-0.5 text-[11px] text-ink-faint">
                  {t('排在第一位的模型将作为该提供商的默认模型')}
                </p>
              </div>

              <button
                type="button"
                onClick={() => runFetchModels(false)}
                disabled={fetchingModels || !key}
                className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11.5px] font-medium text-seal-deep transition hover:border-seal/40 hover:bg-seal/5 disabled:opacity-40"
              >
                <RefreshCw size={12} className={fetchingModels ? 'animate-spin' : ''} />
                <span>{t('获取提供商模型列表')}</span>
              </button>
            </div>

            {/* Quick-add bar for models fetched from the remote */}
            {fetched.length > 0 && (
              <div className="mb-3.5 flex flex-wrap items-center gap-2 rounded-lg border border-seal/30 bg-seal/[0.03] p-2.5 text-[11.5px]">
                <span className="text-seal-deep font-medium">
                  {t('发现 {0} 个远端模型：', fetched.length)}
                </span>
                <select
                  value={selectedFetched}
                  onChange={(e) => setSelectedFetched(e.target.value)}
                  className="rounded border border-line bg-card px-2 py-1 font-mono text-[11.5px] text-ink outline-none"
                >
                  <option value="">{t('-- 选择要添加的模型 --')}</option>
                  {fetched
                    .filter((m) => !entries.some((e) => e.id === m))
                    .map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedFetched}
                  onClick={() => {
                    if (selectedFetched) {
                      addModel(selectedFetched)
                      setSelectedFetched('')
                    }
                  }}
                  className="rounded bg-seal px-2 py-1 font-medium text-paper transition hover:bg-seal-deep disabled:opacity-30"
                >
                  {t('加入列表')}
                </button>
              </div>
            )}

            {/* Configured model list */}
            {entries.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-card/30 px-4 py-8 text-center">
                <p className="text-[12px] text-ink-soft">
                  {t('尚未配置任何模型')}
                </p>
                <p className="mt-1 text-[11px] text-ink-faint">
                  {key
                    ? t('点击上方「获取提供商模型列表」自动获取，或在下方手动输入模型 ID')
                    : t('请先在上方输入 API Key，然后点击「获取提供商模型列表」自动获取')}
                </p>
              </div>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {entries.map((m, i) => (
                  <li
                    key={`${m.id}-${i}`}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${
                      i === 0
                        ? 'border-seal/40 bg-seal/[0.04]'
                        : 'border-line bg-card hover:border-line-strong'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          i === 0 ? 'bg-seal text-paper' : 'bg-line/70 text-ink-soft'
                        }`}
                      >
                        {i === 0 ? t('默认主用') : `#${i + 1}`}
                      </span>
                      <span className="truncate font-mono text-[12px] font-medium text-ink-strong" title={m.id}>
                        {m.name ? `${m.name} (${m.id})` : m.id}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {i !== 0 && (
                        <button
                          type="button"
                          onClick={() => setAsDefaultModel(i)}
                          className="rounded px-2 py-0.5 text-[11px] text-ink-soft transition hover:bg-line/60 hover:text-ink"
                        >
                          {t('设为默认')}
                        </button>
                      )}
                      <button
                        type="button"
                        title={t('移除该模型')}
                        onClick={() => removeModel(i)}
                        className="flex h-6 w-6 items-center justify-center rounded text-ink-faint transition hover:bg-seal/10 hover:text-seal"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {/* Manual add-model input (minimal) */}
            <div className="mt-3 flex items-center gap-2">
              <input
                value={manualModelId}
                onChange={(e) => setManualModelId(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addModel()
                  }
                }}
                placeholder={t('手动输入模型 ID（如 deepseek-chat、gpt-4o）')}
                spellCheck={false}
                className={`${inputBase} min-w-0 flex-1 font-mono text-[12px]`}
                {...NO_AUTOFILL}
              />
              <button
                type="button"
                onClick={() => addModel()}
                disabled={!manualModelId.trim()}
                className="flex shrink-0 items-center gap-1 rounded-lg bg-ink px-3.5 py-1.5 text-[11.5px] font-medium text-paper transition hover:opacity-90 disabled:pointer-events-none disabled:opacity-35"
              >
                <Plus size={12} />
                <span>{t('添加模型')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 2. Advanced config ==================== */}
      {activeTab === 'advanced' && (
        <div className="flex flex-col gap-4">
          {/* ① Switch preset or custom */}
          <div className="rounded-xl border border-line bg-card/50 p-4">
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-[12px] font-medium text-ink-strong">{t('预设与协议')}</h4>
              <span className="text-[11px] text-ink-faint">
                {custom ? t('当前：无预设自定义配置') : t('当前：{0} 预设', preset?.label ?? cfg.id)}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PROVIDERS.map((p) => {
                const on = !custom && cfg.id === p.id
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => !on && switchPreset(p)}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] transition ${
                      on
                        ? 'border-seal/50 bg-seal/10 font-medium text-seal-deep shadow-2xs'
                        : 'border-line bg-card text-ink-soft hover:border-line-strong hover:text-ink'
                    }`}
                  >
                    <ProviderLogo id={p.id} size={14} />
                    <span>{t(p.label)}</span>
                  </button>
                )
              })}

              {/* No-preset custom option, same level as the presets */}
              <button
                type="button"
                onClick={() => !custom && switchToCustom()}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] transition ${
                  custom
                    ? 'border-seal/50 bg-seal/10 font-medium text-seal-deep shadow-2xs'
                    : 'border-line bg-card text-ink-soft hover:border-line-strong hover:text-ink'
                }`}
              >
                <SlidersHorizontal size={13} className={custom ? 'text-seal' : 'text-ink-faint'} />
                <span>{t('无预设自定义')}</span>
              </button>
            </div>

            {/* Protocol: custom and presets that allow multiple protocols can switch; others show only a badge */}
            {canSwitchProtocol ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line/70 pt-2.5">
                <span className="text-[11.5px] font-medium text-ink-strong">{t('协议格式：')}</span>
                {protocolOptions.map((c) => {
                  const on = protocol === c
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => switchProtocol(c)}
                      className={`rounded-lg border px-2.5 py-1 text-[11.5px] transition ${
                        on
                          ? 'border-seal/50 bg-seal/10 font-medium text-seal-deep'
                          : 'border-line bg-card text-ink-soft hover:border-line-strong hover:text-ink'
                      }`}
                    >
                      {t(compatLabel(c))}
                    </button>
                  )
                })}
                <span className="text-[11px] text-ink-faint">
                  {custom
                    ? t('（自定义配置可自由切换协议，默认 OpenAI 兼容）')
                    : t('（OpenAI 官方两种协议都可用；带工具调用的推理模型请选 Responses）')}
                </span>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line/70 pt-2.5 text-[11.5px]">
                <span className="text-ink-soft">{t('协议格式：')}</span>
                <span className="rounded bg-line/60 px-2 py-0.5 font-medium text-ink-strong">
                  {t(compatLabel(protocol))}
                </span>
                <span className="text-[11px] text-ink-faint">
                  {t('预设已内置协议，无需单独切换。如需自由切换协议，请选用「无预设自定义」。')}
                </span>
              </div>
            )}
          </div>

          {/* ② Custom display name & per-turn token limit */}
          <div className="rounded-xl border border-line bg-card/50 p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="moji-provider-name" className="mb-1.5 block text-[12px] font-medium text-ink-strong">
                  {t('显示别名')}
                </label>
                <input
                  id="moji-provider-name"
                  value={cfg.label}
                  onChange={(e) => patchProvider(cfg.id, { label: e.target.value })}
                  placeholder={preset?.label ?? t('例如：公司内网网关')}
                  className={`${inputBase} w-full text-[12px]`}
                  {...NO_AUTOFILL}
                />
              </div>

              <div>
                <label htmlFor="moji-field-maxTokens" className="mb-1.5 block text-[12px] font-medium text-ink-strong">
                  {t('单轮输出上限 (Max Tokens)')}
                </label>
                <input
                  id="moji-field-maxTokens"
                  type="number"
                  min={1}
                  value={cfg.maxTokens ?? ''}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    patchProvider(cfg.id, { maxTokens: n > 0 ? Math.floor(n) : undefined })
                  }}
                  placeholder={preset?.maxTokens ? String(preset.maxTokens) : t('默认交给服务端')}
                  className={`${inputBase} w-full font-mono text-[12px]`}
                  {...NO_AUTOFILL}
                />
              </div>
            </div>
          </div>

          {/* ③ Extra request headers */}
          <div className="rounded-xl border border-line bg-card/50 p-4">
            <label htmlFor="moji-field-extraHeaders" className="mb-1.5 block text-[12px] font-medium text-ink-strong">
              {extraHeaderField?.label ? t(extraHeaderField.label) : t('自定义额外请求头 (JSON)')}
            </label>
            <textarea
              id="moji-field-extraHeaders"
              value={headerText}
              onChange={(e) => {
                setHeaderText(e.target.value)
                const parsed = parseHeaders(e.target.value)
                if (!parsed.error) patchProvider(cfg.id, { extraHeaders: parsed.value })
              }}
              rows={3}
              placeholder={extraHeaderField?.placeholder ?? '{\n  "X-Custom-Header": "value"\n}'}
              spellCheck={false}
              className={`${inputBase} w-full resize-y font-mono text-[11.5px] leading-relaxed`}
              {...NO_AUTOFILL}
            />
            {headers.error && <p className="mt-1 text-[11px] text-seal-deep">{t(headers.error)}</p>}
            <p className="mt-1 text-[11px] text-ink-faint">
              {t('部分特定网关要求附带应用来源或版本标识头，选填。')}
            </p>
            <div className="mt-2 text-[11px] text-ink-faint">
              {t('实际请求端点：')}<span className="font-mono text-ink-soft">{actualUrl}</span>
            </div>
          </div>

          {/* ③′ Files API (optional, toggleable per provider; the DeepSeek preset defaults on) */}
          <FilesApiFields cfg={cfg} preset={preset} patchProvider={patchProvider} />

          {/* ④ Thinking & reasoning parameter controls */}
          <div className="rounded-xl border border-line bg-card/50 p-4">
            <h4 className="mb-1 text-[12px] font-medium text-ink-strong">{t('思考与推理参数控制')}</h4>
            <p className="mb-3 text-[11px] text-ink-faint">
              {t('各家平台关闭思考或控制思维链的方式不同。开启相应参数后，应用切到「None（非思考模式）」或执行翻译时会自动发送对应指令。')}
            </p>
            <div className="flex flex-col gap-2.5">
              <TemperatureOmitField cfg={cfg} preset={preset} patchProvider={patchProvider} />

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfg.quirks?.thinkingTypeParam ?? preset?.quirks?.thinkingTypeParam ?? (preset?.quirks?.thinkingStyle === 'thinking_type')}
                  onChange={(e) =>
                    patchProvider(cfg.id, {
                      quirks: {
                        ...(cfg.quirks ?? preset?.quirks),
                        thinkingTypeParam: e.target.checked,
                        thinkingStyle: e.target.checked ? 'thinking_type' : undefined,
                      },
                    })
                  }
                  className="mt-0.5 rounded border-line text-seal focus:ring-seal"
                />
                <div>
                  <span className="text-[12px] font-medium text-ink-strong">
                    {t('发送 thinking.type 参数（DeepSeek 官方 API 标准）')}
                  </span>
                  <p className="text-[11px] text-ink-faint">
                    {t('非思考模式发送 thinking: { type: "disabled" }，思考模式发送 thinking: { type: "enabled" }。')}
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfg.quirks?.enableThinkingParam ?? preset?.quirks?.enableThinkingParam ?? false}
                  onChange={(e) =>
                    patchProvider(cfg.id, {
                      quirks: { ...(cfg.quirks ?? preset?.quirks), enableThinkingParam: e.target.checked },
                    })
                  }
                  className="mt-0.5 rounded border-line text-seal focus:ring-seal"
                />
                <div>
                  <span className="text-[12px] font-medium text-ink-strong">
                    {t('发送 enable_thinking 参数（阿里云百炼 / 硅基流动 / 火山方舟）')}
                  </span>
                  <p className="text-[11px] text-ink-faint">
                    {t('非思考模式发送 enable_thinking: false，思考模式发送 enable_thinking: true。')}
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfg.quirks?.thinkingConfigParam ?? preset?.quirks?.thinkingConfigParam ?? false}
                  onChange={(e) =>
                    patchProvider(cfg.id, {
                      quirks: { ...(cfg.quirks ?? preset?.quirks), thinkingConfigParam: e.target.checked },
                    })
                  }
                  className="mt-0.5 rounded border-line text-seal focus:ring-seal"
                />
                <div>
                  <span className="text-[12px] font-medium text-ink-strong">
                    {t('发送 thinking_config 参数（Google Gemini）')}
                  </span>
                  <p className="text-[11px] text-ink-faint">
                    {t('非思考模式发送 thinking_config: { thinking_budget: 0 }。')}
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfg.quirks?.thinkParam ?? preset?.quirks?.thinkParam ?? false}
                  onChange={(e) =>
                    patchProvider(cfg.id, {
                      quirks: { ...(cfg.quirks ?? preset?.quirks), thinkParam: e.target.checked },
                    })
                  }
                  className="mt-0.5 rounded border-line text-seal focus:ring-seal"
                />
                <div>
                  <span className="text-[12px] font-medium text-ink-strong">
                    {t('发送 think 参数（Ollama 本地模型）')}
                  </span>
                  <p className="text-[11px] text-ink-faint">
                    {t('非思考模式发送 think: false，思考模式发送 think: true。')}
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* ⑤ Advanced model capability tweaks (context & multimodal) */}
          {entries.length > 0 && (
            <div className="rounded-xl border border-line bg-card/50 p-4">
              <h4 className="mb-2 text-[12px] font-medium text-ink-strong">{t('模型属性微调')}</h4>
              <div className="flex flex-col gap-2.5">
                {entries.map((m, i) => (
                  <div key={`adv-${m.id}-${i}`} className="rounded-lg border border-line bg-card p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[12px] font-medium text-ink-strong">{m.id}</span>
                      <span className="font-mono text-[11px] text-ink-faint">
                        {t('当前上下文：{0}', formatContext(m.contextWindow))}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-ink-faint">{t('快捷规格：')}</span>
                      {CONTEXT_PRESETS.map((c) => (
                        <button
                          key={c.label}
                          type="button"
                          onClick={() => updateModel(i, { contextWindow: c.value })}
                          className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] transition ${
                            m.contextWindow === c.value
                              ? 'border border-seal/40 bg-seal/10 text-seal-deep'
                              : 'border border-line bg-card text-ink-soft hover:border-seal/30'
                          }`}
                        >
                          {c.label}
                        </button>
                      ))}

                      <div className="ml-auto flex items-center gap-1.5">
                        <span className="text-[11px] text-ink-faint">{t('模态：')}</span>
                        {ALL_MODALITIES.map((mod) => {
                          const on = m.inputModalities.includes(mod)
                          const locked = mod === 'text'
                          return (
                            <button
                              key={mod}
                              type="button"
                              disabled={locked}
                              onClick={() => toggleModality(i, mod)}
                              className={`rounded border px-1.5 py-0.5 text-[10.5px] transition ${
                                on
                                  ? 'border-seal/40 bg-seal/10 text-seal-deep'
                                  : 'border-line bg-card text-ink-faint'
                              } ${locked ? 'cursor-default opacity-70' : 'hover:border-line-strong'}`}
                            >
                              {on ? '✓ ' : ''}
                              {t(MODALITY_LABEL[mod])}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ⑤ Danger zone */}
          <div className="flex items-center justify-between rounded-xl border border-seal/20 bg-seal/[0.02] p-4">
            <div>
              <div className="text-[12px] font-medium text-seal-deep">{t('删除此提供商')}</div>
              <div className="text-[11px] text-ink-faint">{t('删除后将从本地移除此配置及已配置的模型。')}</div>
            </div>
            <button
              type="button"
              onClick={() => onDelete(cfg.id)}
              className="flex items-center gap-1.5 rounded-lg border border-seal/30 bg-card px-3 py-1.5 text-[12px] font-medium text-seal transition hover:bg-seal/10 hover:text-seal-deep"
            >
              <Trash2 size={13} />
              <span>{t('确认删除')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
