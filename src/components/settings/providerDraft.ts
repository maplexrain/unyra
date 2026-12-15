/**
 * This file owns provider-config draft helpers: parse one config into a request-ready form,
 * create a blank config, and the shared state types for the config page.
 */

import { baseUrlOf, labelOf, protocolOf, type ProviderConfig } from '../../ai/settings'
import { presetOf } from '../../ai/providers'
import { type ResolvedProvider } from '../../ai/client'

/** Config-page save / test state: shared by the provider config page and ConfigBody; the shell holds it too */
export type StatusState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; msg: string } | { kind: 'fail'; msg: string }

/** Parse one config into a request-ready form (same definition as resolveProvider in settings) */
export function resolveDraft(cfg: ProviderConfig, extraHeaders?: Record<string, string>): ResolvedProvider {
  const preset = cfg.kind === 'custom' ? undefined : presetOf(cfg.id)
  const quirks = preset?.quirks || cfg.quirks ? { ...preset?.quirks, ...cfg.quirks } : undefined
  const effortMap = preset?.effortMap || cfg.effortMap ? { ...preset?.effortMap, ...cfg.effortMap } : undefined
  return {
    id: cfg.id,
    label: labelOf(cfg),
    baseUrl: baseUrlOf(cfg),
    apiKey: cfg.apiKey.trim(),
    extraHeaders,
    quirks,
    effortMap,
    protocol: protocolOf(cfg),
    modelsPath: preset?.modelsPath,
    maxTokens: cfg.maxTokens ?? preset?.maxTokens,
    goPlanOnly: protocolOf(cfg) === 'commandcode',
    apiVersion: cfg.apiVersion ?? preset?.apiVersion,
  }
}

export function blankLocal(id: string, kind: ProviderConfig['kind'] = 'provider'): ProviderConfig {
  return { id, kind, label: '', baseUrl: '', apiKey: '', models: [] }
}
