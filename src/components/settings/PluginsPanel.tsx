/**
 * 设置 → 插件：列出 `{root}/plugins/{uuid}/` 里的插件目录、开关与重载。
 *
 * 插件自己的配置页不在这里画——配置页由插件注册的 React 组件渲染，
 * 入口在顶栏「插件」列表里点开（见 components/plugins/PluginButton）。
 */

import { useEffect, useState, useSyncExternalStore } from 'react'
import { AlertTriangle, FileCode2, FolderOpen, Plus, PlugZap, RefreshCw, ShieldAlert } from 'lucide-react'
import { pane } from '../Pane'
import Switch from '../Switch'
import {
  createPluginTemplate,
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
import { t } from '../../i18n'
import { pluginHint } from './pluginHints'

interface Props {
  onToast: (msg: string) => void
}

export function PluginsPanel({ onToast }: Props) {
  useSyncExternalStore(subscribePlugins, pluginRevision, pluginRevision)
  const list = pluginStatuses()
  const listError = pluginListError()
  const [busy, setBusy] = useState('')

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
    onToast(on ? t('已启用并生效') : t('已停用并卸载'))
  }

  const reloadPlugin = async (p: PluginStatus) => {
    setBusy(p.id)
    const err = await reloadUserPlugin(p.id)
    setBusy('')
    onToast(err ? t(err) : t('已重新加载'))
  }

  const dir = pluginDir()

  const refresh = async () => {
    setBusy('*')
    const rows = await refreshPlugins()
    setBusy('')
    onToast(t('已刷新，共 {0} 个插件', String(rows.length)))
  }

  const createPlugin = async () => {
    setBusy('create')
    const res = await createPluginTemplate()
    setBusy('')
    if (res.error) {
      onToast(t(res.error))
      return
    }
    onToast(t('已创建插件模板（默认未启用），可在插件目录里继续编辑'))
  }

  const writeTypes = async (p: PluginStatus) => {
    setBusy(p.id)
    const err = await writePluginTypes(p.id)
    setBusy('')
    onToast(err ? t(err) : t('已写入 unyra.d.ts'))
  }

  return (
    <div className={pane(5, true)}>
      <div className="flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <PlugZap size={16} className="text-seal" />
            <h2 className="text-[14px] font-semibold text-ink-strong">{t('插件与扩展')}</h2>
            <span className="rounded border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-700 dark:text-amber-400">
              Beta
            </span>
          </div>
          <p className="mt-1 text-[11.5px] text-ink-soft">{t('管理以 uuid 目录安装的本地插件。')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void createPlugin()}
            disabled={busy === 'create'}
            className="flex items-center gap-1.5 rounded-lg border border-seal/35 bg-seal/10 px-2.5 py-1.5 text-[11.5px] font-medium text-seal-deep transition hover:border-seal/55 hover:bg-seal/15 disabled:opacity-40"
          >
            <Plus size={13} />
            <span>{t('创建插件')}</span>
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy === '*'}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11.5px] font-medium text-ink transition hover:border-line-strong hover:bg-card/80 disabled:opacity-40"
          >
            <RefreshCw size={13} className="text-seal" />
            <span>{t('刷新')}</span>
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
            <span>{t('打开插件目录')}</span>
          </button>
        </div>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-3.5 py-2.5 text-[11.5px] text-amber-900 dark:text-amber-200">
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="leading-relaxed">
          <span className="mr-1.5 font-semibold text-amber-800 dark:text-amber-300">{t('[实验性特性 · Beta]')}</span>
          <span>
            {t('插件目录名必须是 uuid，入口为 main.js / jsx / ts / tsx；可在 src/ 等子目录拆多个模块。插件可注册配置页与音视频来源。本地插件与应用同权，请只安装来源可靠的插件。')}
          </span>
        </div>
      </div>

      {listError ? (
        <div className="flex items-start gap-2 rounded-xl border border-seal/30 bg-seal/5 p-3 text-[11.5px] leading-relaxed text-seal-deep">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{t(listError)}</span>
        </div>
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-card/40 p-6 text-center text-[11.5px] leading-relaxed text-ink-faint">
          {t('插件目录里还没有 uuid 子目录。放入一个插件目录后点「刷新」。')}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {list.map((p) => (
            <div
              key={p.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-card/70 p-3.5 transition-all duration-150 hover:border-line-strong sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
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
                        {t('已就绪')}
                      </span>
                    ) : p.enabled ? (
                      <span className="flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-2 py-0.2 text-[10px] font-medium text-warn-deep">
                        <span className="h-1.5 w-1.5 rounded-full bg-warn" />
                        {t('装载失败')}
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
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  title={t('写入 unyra.d.ts（升级类型提示）')}
                  aria-label={t('写入 unyra.d.ts（升级类型提示）')}
                  disabled={busy === p.id}
                  onClick={() => void writeTypes(p)}
                  className="flex h-7 w-7 items-center justify-center border-0 bg-transparent text-ink-soft transition hover:text-ink disabled:opacity-40"
                >
                  <FileCode2 size={14} />
                </button>
                {p.enabled && (
                  <button
                    type="button"
                    title={t('重新加载（改动立即生效）')}
                    aria-label={t('重新加载（改动立即生效）')}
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
          {t('插件目录结构：manifest.json、main.js / jsx / ts / tsx、src/ 等模块、unyra.d.ts、cover.*、assets/、data.jsonl。目录：')}
          <span className="break-all font-mono text-ink-soft">{dir}</span>
        </div>
      )}

      <div className="rounded-xl border border-line bg-card/60 p-3.5 text-[11px] leading-relaxed text-ink-soft">
        <div className="flex items-center gap-1.5 font-medium text-seal-deep">
          <ShieldAlert size={14} />
          <span>{t('插件运行安全机制')}</span>
        </div>
        <p className="mt-1">
          {t('插件代码在应用内执行，可读取当前用户的数据与访问本地磁盘。请仅安装来源可靠、内容清晰的插件。')}
        </p>
      </div>
    </div>
  )
}
