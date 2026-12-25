/**
 * Settings → Plugins: list plugin directories under `{root}/plugins/{uuid}/`, with toggles and
 * reload.
 *
 * A list row opens PluginDetail; this page is also the drop target for `.uxt` installs — after
 * dropping an external plugin package onto the page, the main process unpacks, validates and
 * lays it down as a new uuid directory (disabled by default). The plugin's own config page is
 * not drawn here — it is rendered by the React component the plugin registered, opened from the
 * plugin list in the top bar (see components/plugins/PluginButton).
 */

import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  AlertTriangle,
  ChevronRight,
  FileCode2,
  FolderOpen,
  Plus,
  PlugZap,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'
import { pane } from '../Pane'
import Switch from '../Switch'
import {
  createPluginTemplate,
  installUxtPlugin,
  pluginById,
  pluginDir,
  pluginListError,
  pluginRevision,
  pluginStatuses,
  refreshPlugins,
  reloadUserPlugin,
  revealPluginDir,
  setPluginEnabled,
  subscribePlugins,
  writePluginTypes,
  type PluginStatus,
} from '../../lib/plugins'
import { native } from '../../lib/native'
import { t } from '../../i18n'
import { pluginHint } from './pluginHints'
import { PluginDetail } from './PluginDetail'

interface Props {
  onToast: (msg: string) => void
}

export function PluginsPanel({ onToast }: Props) {
  useSyncExternalStore(subscribePlugins, pluginRevision, pluginRevision)
  const list = pluginStatuses()
  const listError = pluginListError()
  const [busy, setBusy] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const selected = selectedId ? pluginById(selectedId) : undefined

  useEffect(() => {
    void refreshPlugins()
  }, [])

  const toggle = async (id: string, on: boolean) => {
    setBusy(id)
    const err = await setPluginEnabled(id, on)
    setBusy('')
    if (err) {
      onToast(t(err))
      return
    }
    onToast(on ? t('Enabled and active') : t('Disabled and unloaded'))
  }

  const reloadPlugin = async (p: PluginStatus) => {
    setBusy(p.id)
    const err = await reloadUserPlugin(p.id)
    setBusy('')
    onToast(err ? t(err) : t('Reloaded'))
  }

  const dir = pluginDir()

  const refresh = async () => {
    setBusy('*')
    const rows = await refreshPlugins()
    setBusy('')
    onToast(t('Refreshed — {0} plugins', String(rows.length)))
  }

  const dropUxt = async (files: FileList) => {
    if (busy === 'install') return
    const picked = [...files].filter((file) => file.name.toLowerCase().endsWith('.uxt'))
    if (!picked.length) {
      onToast(t('Only .uxt plugin packages are supported'))
      return
    }
    setBusy('install')
    let installed = 0
    for (const file of picked) {
      const filePath = native().pathForFile(file)
      if (!filePath) {
        onToast(t('Could not read the local path of "{0}"', file.name))
        continue
      }
      const res = await installUxtPlugin(filePath)
      if (!res.ok) {
        onToast(t('Could not install "{0}": {1}', file.name, res.error))
        continue
      }
      installed += 1
    }
    setBusy('')
    await refreshPlugins()
    if (installed) onToast(t('Installed {0} plugins (disabled by default)', String(installed)))
  }

  const createPlugin = async () => {
    setBusy('create')
    const res = await createPluginTemplate()
    setBusy('')
    if (res.error) {
      onToast(t(res.error))
      return
    }
    onToast(t('Plugin template created (disabled by default); edit it in the plugin folder'))
  }

  const writeTypes = async (p: PluginStatus) => {
    setBusy(p.id)
    const err = await writePluginTypes(p.id)
    setBusy('')
    onToast(err ? t(err) : t('unyra.d.ts written'))
  }

  if (selected) {
    return (
      <PluginDetail
        plugin={selected}
        onBack={() => setSelectedId(null)}
        onDeleted={() => {
          setSelectedId(null)
          void refreshPlugins()
        }}
        onToast={onToast}
      />
    )
  }

  return (
    <div
      className={'relative ' + pane(5, true)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        void dropUxt(e.dataTransfer.files)
      }}
    >
      {dragOver && (
        <div className="pointer-events-none absolute inset-2 z-10 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-seal/50 bg-paper/90 text-center">
          <PlugZap size={22} className="text-seal" />
          <div className="text-[12px] font-medium text-seal-deep">{t('Release to install the .uxt package')}</div>
        </div>
      )}
      <div className="flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <PlugZap size={16} className="text-seal" />
            <h2 className="text-[14px] font-semibold text-ink-strong">{t('Plugins & Extensions')}</h2>
          </div>
          <p className="mt-1 text-[11.5px] text-ink-soft">{t('Drop a .uxt package anywhere on this page to install it.')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void createPlugin()}
            disabled={busy === 'create'}
            className="flex items-center gap-1.5 rounded-lg border border-seal/35 bg-seal/10 px-2.5 py-1.5 text-[11.5px] font-medium text-seal-deep transition hover:border-seal/55 hover:bg-seal/15 disabled:opacity-40"
          >
            <Plus size={13} />
            <span>{t('Create plugin')}</span>
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy === '*'}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11.5px] font-medium text-ink transition hover:border-line-strong hover:bg-card/80 disabled:opacity-40"
          >
            <RefreshCw size={13} className="text-seal" />
            <span>{t('Reload')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void revealPluginDir().then((err) => {
                if (err) onToast(t(err))
              })
            }}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11.5px] font-medium text-ink transition hover:border-line-strong hover:bg-card/80"
          >
            <FolderOpen size={13} className="text-seal" />
            <span>{t('Open plugins folder')}</span>
          </button>
        </div>
      </div>

      {listError ? (
        <div className="flex items-start gap-2 rounded-xl border border-seal/30 bg-seal/5 p-3 text-[11.5px] leading-relaxed text-seal-deep">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{t(listError)}</span>
        </div>
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-card/40 p-6 text-center text-[11.5px] leading-relaxed text-ink-faint">
          {t('No uuid subdirectories in the plugin folder. Add one, then click Refresh.')}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {list.map((p) => (
            <div
              key={p.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-card/70 p-3.5 transition-all duration-150 hover:border-line-strong sm:flex-row sm:items-center"
            >
              <div
                className="flex min-w-0 flex-1 cursor-pointer items-start gap-3"
                role="button"
                tabIndex={0}
                onClick={() => setSelectedId(p.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setSelectedId(p.id)
                  }
                }}
              >
                {p.cover ? (
                  <img src={p.cover} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                ) : (
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-paper text-[13px] font-semibold text-ink-soft">
                    {p.name.trim().slice(0, 1).toUpperCase() || 'P'}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-ink-strong">{p.name}</span>
                    {p.active ? (
                      <span className="flex items-center gap-1 rounded-full border border-ok/40 bg-ok/10 px-2 py-0.2 text-[10px] font-medium text-ok-deep">
                        <span className="h-1.5 w-1.5 rounded-full bg-ok" />
                        {t('Ready')}
                      </span>
                    ) : p.enabled ? (
                      <span className="flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-2 py-0.2 text-[10px] font-medium text-warn-deep">
                        <span className="h-1.5 w-1.5 rounded-full bg-warn" />
                        {t('Failed to load')}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">{pluginHint(p)}</p>
                  <p className="mt-1 break-all font-mono text-[10px] text-ink-faint">{p.id}</p>
                  {p.error && (
                    <div className="mt-1.5 flex items-start gap-1 text-[11px] leading-relaxed text-seal-deep">
                      <AlertTriangle size={11} className="mt-0.5 shrink-0" />
                      <span>{t(p.error)}</span>
                    </div>
                  )}
                </div>
                <ChevronRight size={14} className="mt-1 shrink-0 text-ink-faint" />
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  title={t('Write unyra.d.ts (refresh type hints)')}
                  aria-label={t('Write unyra.d.ts (refresh type hints)')}
                  disabled={busy === p.id}
                  onClick={() => void writeTypes(p)}
                  className="flex h-7 w-7 items-center justify-center border-0 bg-transparent text-ink-soft transition hover:text-ink disabled:opacity-40"
                >
                  <FileCode2 size={14} />
                </button>
                {p.enabled && (
                  <button
                    type="button"
                    title={t('Reload (changes apply immediately)')}
                    aria-label={t('Reload (changes apply immediately)')}
                    disabled={busy === p.id}
                    onClick={() => void reloadPlugin(p)}
                    className="flex h-7 w-7 items-center justify-center border-0 bg-transparent text-ink-soft transition hover:text-ink disabled:opacity-40"
                  >
                    <RefreshCw size={14} />
                  </button>
                )}
                <Switch
                  bare
                  on={p.enabled}
                  disabled={busy === p.id || !!p.error}
                  onChange={(next) => {
                    void toggle(p.id, next)
                  }}
                  label=""
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {dir && (
        <div className="rounded-lg border border-line bg-card/40 px-3 py-2 text-[11px] leading-relaxed text-ink-faint">
          {t('Plugin folder layout: manifest.json, main.js / jsx / ts / tsx, src/ modules, unyra.d.ts, cover.*, assets/, data.jsonl. Path:')}
          <span className="break-all font-mono text-ink-soft">{dir}</span>
        </div>
      )}

      <div className="rounded-xl border border-line bg-card/60 p-3.5 text-[11px] leading-relaxed text-ink-soft">
        <div className="flex items-center gap-1.5 font-medium text-seal-deep">
          <ShieldAlert size={14} />
          <span>{t('Plugin security mechanism')}</span>
        </div>
        <p className="mt-1">
          {t('Plugin code runs in-app and can read user data and access local disk. Install only trusted, clear-sourced plugins.')}
        </p>
      </div>
    </div>
  )
}
