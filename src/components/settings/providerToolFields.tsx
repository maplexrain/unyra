/**
 * The two capability switch groups on the provider config page (see ProviderPreset.serverTools /
 * files in ai/providers):
 *
 * - **Server tools** (ServerToolsFields, basic config): web search deepseek_web_search and link
 *   reading deepseek_read_url — both run on the DeepSeek server side, declared in the request
 *   body's tools array (see serverToolDecls in ai/client). This component renders only for
 *   providers whose preset declares serverTools (currently DeepSeek only); at runtime
 *   `enableServerTools` is passed to the work layer only, so role / free chat never leaks the
 *   web capability.
 * - **Files API** (FilesApiFields, advanced config): optional cloud file upload / reference
 *   capability — not every provider offers it, so the switch renders for **all** providers (off
 *   by default) for the user to judge; the DeepSeek preset defaults to on (works out of the
 *   box), and once the user turns it off explicitly the user's choice wins.
 */

import { t } from '../../i18n'
import type { ProviderConfig } from '../../ai/settings'
import type { ProviderPreset } from '../../ai/providers'

function SwitchRow({
  checked,
  onChange,
  title,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  title: string
  hint?: string
}) {
  return (
    <label className="flex items-start gap-2.5 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-seal"
      />
      <span className="min-w-0">
        <span className="block text-[12px] text-ink-strong">{title}</span>
      </span>
    </label>
  )
}

/** Basic config: the two server-tool toggles (mounted only when preset.serverTools exists) */
export function ServerToolsFields({
  cfg,
  preset,
  patchProvider,
}: {
  cfg: ProviderConfig
  preset: ProviderPreset | undefined
  patchProvider: (id: string, patch: Partial<ProviderConfig>) => void
}) {
  if (!preset?.serverTools) return null
  // Defaults share the same source as resolveProvider synthesis: when the user sets nothing explicitly, fall back to the preset (DeepSeek all on)
  const current = cfg.serverTools ?? preset.serverTools
  const patch = (p: Partial<typeof current>) => patchProvider(cfg.id, { serverTools: { ...current, ...p } })
  return (
    <div className="rounded-xl border border-line bg-card/50 p-4">
      <h4 className="mb-2 text-[12px] font-medium text-ink-strong">{t('Server-side tools')}</h4>
      <div className="flex flex-col gap-2.5">
        <SwitchRow
          checked={current.webSearch}
          onChange={(v) => patch({ webSearch: v })}
          title={t('Web search')}
          hint={t('Only applies in the work layer: searches when the model needs fresh info, with results shown in the trace; not injected into role')}
        />
        <SwitchRow
          checked={current.readUrl}
          onChange={(v) => patch({ readUrl: v })}
          title={t('Read links')}
          hint={t('URLs in the message are fetched by the server before answering (deepseek_read_url)')}
        />
      </div>
    </div>
  )
}

/** Advanced config: Files API toggle (rendered for all providers; DeepSeek preset defaults on) */
export function FilesApiFields({
  cfg,
  preset,
  patchProvider,
}: {
  cfg: ProviderConfig
  preset: ProviderPreset | undefined
  patchProvider: (id: string, patch: Partial<ProviderConfig>) => void
}) {
  const current = cfg.files ?? preset?.files ?? { enabled: false }
  return (
    <div className="rounded-xl border border-line bg-card/50 p-4">
      <h4 className="mb-2 text-[12px] font-medium text-ink-strong">{t('Files API (cloud files)')}</h4>
      <SwitchRow
        checked={current.enabled}
        onChange={(v) => patchProvider(cfg.id, { files: { enabled: v } })}
        title={t('Enable Files API')}
        hint={t('Upload / list / delete files on the provider side (DeepSeek /files endpoint; works out of the box)')}
      />
    </div>
  )
}
