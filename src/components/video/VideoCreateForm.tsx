/**
 * Video tab · create-state form (split module of VideoStudyTab):
 * the single global new-video page (key v:new) — one input + create button. The input is
 * not necessarily a URL: loaded plugins each `match()` to claim it, then the claimed
 * plugin's `createFields` form shows, filled in and created. Plugin and input are fixed
 * at this moment; the user is not asked to refill afterward.
 *
 * Moved verbatim from the create-state block in VideoStudyTab.tsx (INPUT_KEY input
 * memory, matching, form values, create callback and the whole JSX, CreateField field
 * rendering, comments carried along); the `VideoCreateDraft` type is owned by this
 * file, facade VideoStudyTab re-exports it (caller import paths unchanged).
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Clapperboard, Plus, Puzzle } from 'lucide-react'
import { t } from '../../i18n'
import { matchVideoPlugin, videoSourcePlugins } from '../../lib/videoPlugins'
import type { PluginSettingField } from '../../lib/pluginApi'
import type { VideoResource } from '../../learn/types'

/** Input memory for the create state: next time new video opens, the last pasted link is still there */
const INPUT_KEY = 'moji.video.input'

const readLastInput = (): string => {
  try {
    return localStorage.getItem(INPUT_KEY) ?? ''
  } catch {
    return ''
  }
}

/** Workspace callback signature at creation: persistence and tab toggle both happen in the workspace (the tab itself does not know the store) */
export interface VideoCreateDraft {
  pluginId: string
  pluginName: string
  input: string
  fields: Record<string, string | number | boolean>
}

interface Props {
  /** Bound video resource; always empty in create state (only the input-memory initializer kept as-is) */
  video?: VideoResource | null
  /** Initial input (from the video node) */
  initialInput?: string
  /** Create (workspace persists, opens the bound tab, closes the create tab) */
  onCreate?: (draft: VideoCreateDraft) => void
}

export default function VideoCreateForm({ video = null, onCreate, initialInput = '' }: Props) {
  /** Create-state input (bound state does not use it — the page has no input component; this component mounts only in create state) */
  const [input, setInput] = useState(() => video?.input ?? (initialInput || readLastInput()))

  // The !bound in the original condition always holds in this component (mounted only in create state); behavior unchanged.
  useEffect(() => {
    if (initialInput && !input) {
      setInput(initialInput)
    }
  }, [initialInput, input])

  /**
   * Create-state match result: pure function, recomputed whenever the input changes.
   */
  const matched = useMemo(() => {
    const text = input.trim()
    if (!text) return null
    return matchVideoPlugin(text)
  }, [input])

  const createFields = useMemo<PluginSettingField[]>(() => matched?.plugin.createFields ?? [], [matched])

  const [createOverrides, setCreateOverrides] = useState<{
    pluginId: string
    values: Record<string, string | number | boolean>
  } | null>(null)

  const createValues = useMemo(() => {
    const seed: Record<string, string | number | boolean> = {}
    for (const f of createFields) {
      if (f.default !== undefined) seed[f.key] = f.default
      else if (f.type === 'boolean') seed[f.key] = false
      else seed[f.key] = ''
    }
    const pluginId = matched?.plugin.pluginId ?? ''
    const overrides = createOverrides?.pluginId === pluginId ? createOverrides.values : {}
    return { ...seed, ...overrides }
  }, [createFields, createOverrides, matched?.plugin.pluginId])

  const setCreateValue = useCallback(
    (key: string, value: string | number | boolean) => {
      const pluginId = matched?.plugin.pluginId ?? ''
      setCreateOverrides((prev) => ({
        pluginId,
        values: { ...(prev?.pluginId === pluginId ? prev.values : {}), [key]: value },
      }))
    },
    [matched?.plugin.pluginId],
  )

  const missingRequired = createFields.some((f) => f.required && !String(createValues[f.key] ?? '').trim())

  const create = useCallback(() => {
    if (!matched || missingRequired) return
    const text = input.trim()
    if (!text) return
    try {
      localStorage.setItem(INPUT_KEY, text)
    } catch {
      // Fine even if it cannot be remembered.
    }
    onCreate?.({
      pluginId: matched.plugin.pluginId,
      pluginName: matched.plugin.name ?? matched.plugin.pluginId,
      input: text,
      fields: createValues,
    })
  }, [matched, missingRequired, input, createValues, onCreate])

  const installed = videoSourcePlugins()
  const ready = !!matched && !missingRequired

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-y-auto bg-paper">
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-3 px-5 pt-[12vh]">
        <div className="flex items-center gap-2">
          <Clapperboard size={20} className="text-seal" />
          <span className="text-[15px] font-semibold text-ink-strong">{t('New video')}</span>
        </div>
        <p className="text-[12px] leading-relaxed text-ink-faint">
          {t('Paste a link or enter an ID for the plugin to claim. The video binds the plugin and input, playing on tab open.')}
        </p>

        <div className="mt-1 flex items-center gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && ready) create()
            }}
            placeholder={t('Link or id (e.g. a Bilibili link / BV id)')}
            className="min-w-0 flex-1 rounded-lg border border-line bg-card px-3 py-2 text-[13px] text-ink outline-none transition placeholder:text-ink-faint focus:border-seal/50 focus:ring-2 focus:ring-seal/10"
          />
          <button
            type="button"
            onClick={create}
            disabled={!ready}
            className="flex h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-pink-600 px-3.5 text-[12px] font-medium text-white transition hover:bg-pink-700 disabled:pointer-events-none disabled:opacity-35 cursor-pointer shadow-sm"
          >
            <Plus size={13} />
            {t('Confirm as video resource')}
          </button>
        </div>

        {input.trim() && !matched && (
          <div className="rounded-xl border border-dashed border-line bg-card/50 px-3.5 py-3 text-[11.5px] leading-relaxed text-ink-soft">
            {installed.length
              ? t('No plugin claims this input. Installed: {0}', installed.map((p) => p.name ?? p.id).join('、'))
              : t('No video source plugins installed: install and enable one in Settings → Plugins → Video / Audio Sources.')}
          </div>
        )}
        {matched && (
          <div className="flex flex-col gap-2.5 rounded-xl border border-seal/30 bg-seal/5 px-3.5 py-3">
            <div className="flex items-center gap-1.5">
              <Puzzle size={13} className="text-seal" />
              <span className="text-[12px] font-medium text-ink-strong">
                {matched.plugin.name ?? matched.plugin.id}
              </span>
              {matched.plugin.version && (
                <span className="text-[10.5px] text-ink-faint">v{matched.plugin.version}</span>
              )}
            </div>
            {createFields.length > 0 && (
              <div className="flex flex-col gap-2">
                {createFields.map((f) => (
                  <CreateField
                    key={f.key}
                    field={f}
                    value={createValues[f.key]}
                    onChange={(v) => setCreateValue(f.key, v)}
                  />
                ))}
              </div>
            )}
            <p className="text-[10.5px] leading-relaxed text-ink-faint">
              {t('Fields above are per-video; plugin-wide settings such as credentials are in Settings → Plugins.')}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Form fields in the create state (rendering of the plugin's createFields).
 */
function CreateField({
  field,
  value,
  onChange,
}: {
  field: PluginSettingField
  value: string | number | boolean | undefined
  onChange: (v: string | number | boolean) => void
}) {
  return (
    <label className="flex flex-col gap-1">
      {field.type !== 'static' && (
        <span className="text-[11.5px] font-medium text-ink">
          {field.label}
          {field.required && <span className="ml-0.5 text-seal">*</span>}
        </span>
      )}
      {field.type === 'static' ? (
        <p className="text-[11px] leading-relaxed text-ink-faint">{field.label}</p>
      ) : field.type === 'boolean' ? (
        <button
          type="button"
          onClick={() => onChange(value !== true)}
          className={
            'flex h-7 w-11 items-center rounded-full px-0.5 transition ' +
            (value === true ? 'justify-end bg-seal' : 'justify-start bg-line-strong')
          }
          aria-pressed={value === true}
        >
          <span className="h-6 w-6 rounded-full bg-card shadow" />
        </button>
      ) : field.type === 'select' ? (
        <select
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          className="rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink outline-none focus:border-seal/50"
        >
          {(field.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : field.type === 'textarea' ? (
        <textarea
          value={String(value ?? '')}
          placeholder={field.placeholder}
          rows={3}
          onChange={(e) => onChange(e.target.value)}
          className="rounded-lg border border-line bg-card px-2 py-1.5 font-mono text-[11.5px] text-ink outline-none placeholder:text-ink-faint focus:border-seal/50"
        />
      ) : (
        <input
          type={field.type === 'password' ? 'password' : field.type === 'number' ? 'number' : 'text'}
          value={String(value ?? '')}
          placeholder={field.placeholder}
          onChange={(e) => onChange(field.type === 'number' ? Number(e.target.value) : e.target.value)}
          className="rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink outline-none placeholder:text-ink-faint focus:border-seal/50"
        />
      )}
      {field.help && <span className="text-[10.5px] leading-relaxed text-ink-faint">{field.help}</span>}
    </label>
  )
}
