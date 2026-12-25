/**
 * This file owns the second-level model settings page: find the draft config by id and hand
 * it to ConfigBody for rendering.
 */

import { type AiSettings, type ProviderConfig } from '../../ai/settings'
import { t } from '../../i18n'
import { ConfigBody } from './ConfigBody'
import type { StatusState } from './providerDraft'

/* ---------- Second level: provider config page ---------- */

export function ProviderConfigPage({
  draft,
  providerId,
  status,
  setStatus,
  patchProvider,
  replaceConfig,
  onDelete,
}: {
  draft: AiSettings
  providerId: string
  status: StatusState
  setStatus: (s: StatusState) => void
  patchProvider: (id: string, patch: Partial<ProviderConfig>) => void
  replaceConfig: (fromId: string, next: ProviderConfig) => void
  onDelete: (id: string, opts?: { silent?: boolean }) => void
}) {
  const cfg = draft.providers.find((p) => p.id === providerId)

  if (!cfg) {
    return (
      <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[12px] text-ink-faint">
        {t('This provider configuration no longer exists.')}
      </p>
    )
  }
  return (
    <ConfigBody
      // key is bound to the config id: switching presets rebuilds the component, so local state (header text, etc.) resets with it
      key={cfg.id}
      cfg={cfg}
      takenIds={draft.providers.filter((p) => p.id !== cfg.id).map((p) => p.id)}
      status={status}
      setStatus={setStatus}
      patchProvider={patchProvider}
      replaceConfig={replaceConfig}
      onDelete={onDelete}
    />
  )
}
