/**
 * Settings → Plugins → details for a single plugin.
 *
 * Opening a row in the list lands here: the top half shows manifest / directory / registered
 * capabilities, the bottom half shows the local environment (node.exe, npm, package.json
 * scripts). Without node_modules it first offers 'install dependencies', and only after that
 * lists the scripts; each row has a 'run' button that executes only scripts that really exist
 * in package.json, and the main process re-validates them. A delete entry with a second
 * confirmation sits at the bottom of the page.
 */
import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  FileCode2,
  FolderOpen,
  Package,
  PackagePlus,
  Play,
  RefreshCw,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react'
import { pane } from '../Pane'
import Switch from '../Switch'
import {
  deletePlugin,
  installPluginDeps,
  pluginEnvironment,
  reloadUserPlugin,
  revealPluginDir,
  runPluginScript,
  setPluginEnabled,
  writePluginTypes,
  type PluginStatus,
} from '../../lib/plugins'
import { formatBytes } from '../../lib/update'
import type { PluginEnvironment } from '../../../shared/ipc'
import { t } from '../../i18n'
import PluginRuntimeLogs from './PluginRuntimeLogs'

interface Props {
  plugin: PluginStatus
  onBack: () => void
  onDeleted: () => void
  onToast: (msg: string) => void
}

function EnvDot({ on }: { on: boolean }) {
  return (
    <span
      className={
        'inline-block h-1.5 w-1.5 shrink-0 rounded-full ' + (on ? 'bg-ok' : 'bg-danger')
      }
    />
  )
}

function DetailLine({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-4 border-b border-line/60 py-1.5 last:border-b-0">
      <span className="shrink-0 text-[11px] text-ink-faint">{label}</span>
      <span className={'min-w-0 break-all text-right text-[11px] text-ink-soft ' + (mono ? 'font-mono' : '')}>
        {value || '—'}
      </span>
    </div>
  )
}

export function PluginDetail({ plugin, onBack, onDeleted, onToast }: Props) {
  const [env, setEnv] = useState<PluginEnvironment | null>(null)
  const [envError, setEnvError] = useState('')
  const [envBusy, setEnvBusy] = useState(true)
  const [running, setRunning] = useState('')
  const [busy, setBusy] = useState('')
  const [output, setOutput] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const inspect = async () => {
    setEnvBusy(true)
    setEnvError('')
    const res = await pluginEnvironment(plugin.id)
    setEnvBusy(false)
    if (!res.ok) {
      setEnv(null)
      setEnvError(res.error)
      return
    }
    setEnv(res.env)
  }

  useEffect(() => {
    let alive = true
    void pluginEnvironment(plugin.id).then((res) => {
      if (!alive) return
      setEnvBusy(false)
      if (!res.ok) {
        setEnvError(res.error)
        return
      }
      setEnv(res.env)
    })
    return () => {
      alive = false
    }
  }, [plugin.id])

  const toggle = async (on: boolean) => {
    setBusy('toggle')
    const err = await setPluginEnabled(plugin.id, on)
    setBusy('')
    onToast(t(err ?? (on ? '已启用并生效' : '已停用并卸载')))
  }

  const reload = async () => {
    setBusy('reload')
    const err = await reloadUserPlugin(plugin.id)
    setBusy('')
    onToast(t(err ?? '已重新加载'))
  }

  const types = async () => {
    setBusy('types')
    const err = await writePluginTypes(plugin.id)
    setBusy('')
    onToast(t(err ?? '已写入 unyra.d.ts'))
  }

  const reveal = async () => {
    const err = await revealPluginDir(plugin.id)
    if (err) onToast(t(err))
  }

  const run = async (name: string) => {
    setRunning(name)
    setOutput('')
    const res = await runPluginScript(plugin.id, name)
    setRunning('')
    setOutput(res.output || res.error || '')
    onToast(res.ok ? t('「{0}」执行完成', name) : t('「{0}」执行失败', name))
  }

  const install = async () => {
    setBusy('install')
    setOutput('')
    const res = await installPluginDeps(plugin.id)
    setOutput(res.output || res.error || '')
    if (res.ok) await inspect()
    setBusy('')
    onToast(res.ok ? t('依赖已安装') : t('安装依赖失败'))
  }

  const remove = async () => {
    setBusy('delete')
    const res = await deletePlugin(plugin.id)
    setBusy('')
    if (!res.ok) {
      onToast(t(res.error))
      return
    }
    onToast(t('已删除插件'))
    onDeleted()
  }

  return (
    <div className={pane(5, true)}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-1 border-0 bg-transparent p-0 text-[12px] text-ink-soft transition hover:text-ink"
        >
          <ArrowLeft size={14} />
          {t('返回插件列表')}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void reveal()}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11px] font-medium text-ink transition hover:border-line-strong"
          >
            <FolderOpen size={13} className="text-seal" />
            {t('打开插件目录')}
          </button>
          <button
            type="button"
            onClick={() => void types()}
            disabled={busy === 'types'}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11px] font-medium text-ink transition hover:border-line-strong disabled:opacity-40"
          >
            <FileCode2 size={13} className="text-seal" />
            {t('写入类型')}
          </button>
          {plugin.enabled && (
            <button
              type="button"
              onClick={() => void reload()}
              disabled={busy === 'reload'}
              className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11px] font-medium text-ink transition hover:border-line-strong disabled:opacity-40"
            >
              <RefreshCw size={13} className="text-seal" />
              {t('重新加载')}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        {plugin.cover ? (
          <img src={plugin.cover} alt="" className="h-16 w-16 shrink-0 rounded-lg border border-line object-cover" />
        ) : (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-[18px] font-semibold text-ink-soft">
            {plugin.name.trim().slice(0, 1).toUpperCase() || 'P'}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[16px] font-semibold text-ink-strong">{plugin.name}</h2>
            {plugin.version && (
              <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-ink-faint">
                v{plugin.version}
              </span>
            )}
            {plugin.active ? (
              <span className="rounded-full border border-ok/40 bg-ok/10 px-2 py-0.5 text-[10px] text-ok-deep">
                {t('已就绪')}
              </span>
            ) : plugin.enabled ? (
              <span className="rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-[10px] text-warn-deep">
                {t('装载失败')}
              </span>
            ) : (
              <span className="rounded-full border border-line px-2 py-0.5 text-[10px] text-ink-faint">
                {t('未启用')}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-ink-soft">
            {plugin.description || t('没有 manifest 描述')}
          </p>
          {plugin.error && (
            <div className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-seal-deep">
              <XCircle size={12} className="mt-0.5 shrink-0" />
              <span>{t(plugin.error)}</span>
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-[11px] text-ink-faint">{plugin.enabled ? t('已启用') : t('已停用')}</span>
          <Switch
            bare
            on={plugin.enabled}
            disabled={busy === 'toggle' || !!plugin.error}
            onChange={(next) => {
              void toggle(next)
            }}
            label=""
          />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-card/60 p-3.5">
          <div className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-seal-deep">
            <Package size={14} />
            {t('插件信息')}
          </div>
          <DetailLine label={t('插件 id')} value={plugin.id} mono />
          <DetailLine label={t('版本')} value={plugin.version ?? ''} />
          <DetailLine label={t('API 版本')} value={plugin.apiVersion ?? t('兼容（未声明）')} />
          <DetailLine
            label={t('权限')}
            value={plugin.permissions?.length ? plugin.permissions.join('、') : t('无额外权限')}
          />
          <DetailLine label={t('作者')} value={plugin.author ?? ''} />
          <DetailLine label={t('入口')} value={plugin.main ?? t('没有可用入口')} mono />
          <DetailLine label={t('入口大小')} value={plugin.bytes ? formatBytes(plugin.bytes) : ''} />
          <DetailLine
            label={t('入口修改时间')}
            value={plugin.mtime ? new Date(plugin.mtime).toLocaleString() : ''}
          />
          <DetailLine label={t('目录')} value={plugin.dir} mono />
          <DetailLine label={t('已注册')} value={plugin.summary.join(' · ')} />
        </section>

        <section className="rounded-xl border border-line bg-card/60 p-3.5">
          <div className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-seal-deep">
            <Terminal size={14} />
            {t('本机开发环境')}
            <button
              type="button"
              onClick={() => void inspect()}
              disabled={envBusy}
              className="ml-auto flex h-6 w-6 items-center justify-center border-0 bg-transparent text-ink-soft transition hover:text-ink disabled:opacity-40"
              title={t('重新检测')}
              aria-label={t('重新检测')}
            >
              <RefreshCw size={12} />
            </button>
          </div>

          {envError ? (
            <div className="flex items-start gap-1.5 text-[11px] text-seal-deep">
              <XCircle size={12} className="mt-0.5 shrink-0" />
              <span>{t(envError)}</span>
            </div>
          ) : !env ? (
            <div className="text-[11px] text-ink-faint">{envBusy ? t('检测中…') : '—'}</div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-[11.5px]">
                <EnvDot on={env.node.available} />
                <span className="font-mono">node.exe</span>
                <span className="text-ink-faint">
                  {env.node.available ? env.node.version || t('可用') : t('不可用')}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11.5px]">
                <EnvDot on={env.npm.available} />
                <span className="font-mono">npm</span>
                <span className="text-ink-faint">
                  {env.npm.available ? env.npm.version || t('可用') : t('不可用')}
                </span>
              </div>
              <div className="flex items-start gap-2 text-[11.5px]">
                {env.packageJson.exists ? (
                  <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-ok" />
                ) : (
                  <XCircle size={12} className="mt-0.5 shrink-0 text-danger" />
                )}
                <span className="min-w-0 break-all font-mono text-[10.5px] text-ink-soft">
                  {env.packageJson.path}
                </span>
              </div>
              {env.packageJson.error && (
                <div className="text-[11px] text-seal-deep">{t(env.packageJson.error)}</div>
              )}

              {env.packageJson.exists && !env.nodeModules && (
                <div className="mt-1 flex flex-col gap-2 rounded-lg border border-line bg-paper p-2.5">
                  <div className="text-[11px] leading-relaxed text-ink-soft">
                    {t('插件目录还没有 node_modules，先安装依赖才能运行 package.json 脚本。')}
                  </div>
                  <button
                    type="button"
                    onClick={() => void install()}
                    disabled={busy === 'install' || !env.npm.available}
                    className="flex w-fit items-center gap-1.5 rounded-lg border border-seal/35 bg-seal/10 px-2.5 py-1.5 text-[11px] font-medium text-seal-deep transition hover:border-seal/55 hover:bg-seal/15 disabled:opacity-40"
                  >
                    <PackagePlus size={12} />
                    {busy === 'install' ? t('安装中…') : t('安装依赖')}
                  </button>
                </div>
              )}

              {env.packageJson.exists && env.nodeModules && (
                <div className="mt-1 flex flex-col gap-1.5">
                  <div className="text-[11px] text-ink-faint">
                    {env.packageJson.scripts.length ? t('package.json 脚本') : t('没有 scripts')}
                  </div>
                  {env.packageJson.scripts.map((script) => (
                    <div
                      key={script.name}
                      className="flex items-center justify-between gap-3 border-b border-line/60 py-1.5 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] text-ink-strong">{script.name}</div>
                        <div className="truncate font-mono text-[10px] text-ink-faint">{script.command}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void run(script.name)}
                        disabled={running !== '' || busy === 'install' || !env.npm.available}
                        className="flex shrink-0 items-center gap-1 rounded border border-line px-2 py-1 text-[10.5px] text-ink transition hover:border-seal/50 hover:text-seal-deep disabled:opacity-40"
                      >
                        <Play size={10} />
                        {running === script.name ? t('执行中…') : t('运行')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {output && (
            <pre className="mt-3 max-h-48 overflow-auto rounded-lg border border-line bg-paper p-2 font-mono text-[10.5px] leading-relaxed text-ink-soft">
              {output}
            </pre>
          )}
        </section>
      </div>

      <PluginRuntimeLogs pluginId={plugin.id} />

      <section className="rounded-xl border border-danger/30 bg-danger/5 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-danger">
              <Trash2 size={14} />
              {t('删除插件')}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
              {t('删除后插件目录会被永久移除，已启用的插件会立即卸载。')}
            </p>
          </div>
          {!confirmDelete && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              disabled={busy === 'delete'}
              className="flex items-center gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-[11px] font-medium text-danger transition hover:border-danger/60 hover:bg-danger/15 disabled:opacity-40"
            >
              <Trash2 size={12} />
              {t('删除插件')}
            </button>
          )}
        </div>

        {confirmDelete && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/30 bg-paper px-3 py-2.5">
            <span className="text-[11px] leading-relaxed text-danger">
              {t('确认删除「{0}」？此操作不可恢复。', plugin.name)}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                disabled={busy === 'delete'}
                className="rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11px] text-ink transition hover:border-line-strong disabled:opacity-40"
              >
                {t('取消')}
              </button>
              <button
                type="button"
                onClick={() => void remove()}
                disabled={busy === 'delete'}
                className="rounded-lg border border-danger/50 bg-danger/15 px-2.5 py-1.5 text-[11px] font-medium text-danger transition hover:bg-danger/20 disabled:opacity-40"
              >
                {busy === 'delete' ? t('删除中…') : t('确认删除')}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
