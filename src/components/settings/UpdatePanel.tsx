/**
 * Settings → Update: toggle, manual check, installer and download progress.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  ExternalLink,
  FlaskConical,
  Gauge,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import {
  checkForUpdates,
  clearMockUpdate,
  downloadUpdate,
  formatBandwidth,
  formatBytes,
  formatSpeed,
  installUpdate,
  isMockUpdateActive,
  loadAutoUpdate,
  loadChannel,
  mockUpdatePush,
  notesHtml,
  openReleasePage,
  setAutoUpdate,
  setChannel,
  testNetworkSpeed,
  updateCheckedText,
  updateFailText,
  useUpdateState,
  type UpdateChannel,
  type UpdateSpeedTestResult,
} from '../../lib/update'
import ChannelBadge from '../update/ChannelBadge'
import { isDevUnlocked } from '../../lib/devMode'
import { pane } from '../Pane'
import { t } from '../../i18n'

export function UpdatePanel() {
  const state = useUpdateState()
  const [busy, setBusy] = useState(false)
  const [auto, setAuto] = useState<boolean | null>(null)
  const [channel, setChannelState] = useState<UpdateChannel | null>(null)
  const [speedTesting, setSpeedTesting] = useState(false)
  const [speedResult, setSpeedResult] = useState<UpdateSpeedTestResult | null>(null)
  const html = useMemo(() => notesHtml(state?.notes), [state?.notes])

  useEffect(() => {
    void loadAutoUpdate().then(setAuto)
    void loadChannel().then(setChannelState)
  }, [])

  const check = () => {
    setBusy(true)
    void checkForUpdates().finally(() => setBusy(false))
  }

  const on = auto === true
  const toggleAuto = () => {
    const next = !on
    setAuto(next)
    void setAutoUpdate(next).then(setAuto)
  }

  /**
   * Switch policy: change the local selected state first (immediate feedback on click), then the
   * main process's persisted value wins. The main process also clears the newer version found
   * under the old policy and re-evaluates once under the new policy (see electron/update.ts), so
   * this page must not — and cannot — touch update state itself.
   */
  const pickChannel = (next: UpdateChannel) => {
    if (next === channel) return
    setChannelState(next)
    void setChannel(next).then(setChannelState)
  }

  const runSpeedTest = () => {
    if (speedTesting) return
    setSpeedTesting(true)
    setSpeedResult(null)
    void testNetworkSpeed()
      .then(setSpeedResult)
      .finally(() => setSpeedTesting(false))
  }

  const phase = state?.phase ?? 'idle'
  const checking = busy || phase === 'checking'
  const percent = typeof state?.percent === 'number' ? state.percent : 0
  const showPackage = phase === 'available' || phase === 'downloading' || phase === 'ready'

  let statusText: ReactNode
  let statusIcon: ReactNode = <CheckCircle2 size={18} className="text-ok-deep" />

  if (phase === 'disabled') {
    statusIcon = <RefreshCw size={18} className="text-ink-faint" />
    statusText = (
      <span className="text-ink-faint">
        {t('当前运行模式（开发环境或免安装绿色版）不参与自动检查更新。')}
      </span>
    )
  } else if (phase === 'checking') {
    statusIcon = <Loader2 size={18} className="animate-spin text-seal" />
    statusText = <span className="text-ink-soft">{t('正在检查最新版本…')}</span>
  } else if (phase === 'available') {
    statusIcon = <Sparkles size={18} className="text-seal" />
    statusText = (
      <span className="flex flex-wrap items-center gap-1.5 font-medium text-ink-strong">
        <span>{t('发现新版本 v{0}，准备就绪可开始下载。', state?.version ?? '')}</span>
        <ChannelBadge version={state?.version} size="sm" />
      </span>
    )
  } else if (phase === 'downloading') {
    statusIcon = <Download size={18} className="animate-bounce text-seal" />
    statusText = (
      <span className="flex flex-wrap items-center gap-1.5 font-medium text-ink-strong">
        <span>{t('正在后台下载新版本 v{0}…', state?.version ?? '')}</span>
        <ChannelBadge version={state?.version} size="sm" />
      </span>
    )
  } else if (phase === 'ready') {
    statusIcon = <CheckCircle2 size={18} className="text-seal" />
    statusText = (
      <span className="flex flex-wrap items-center gap-1.5 font-semibold text-seal-deep">
        <span>{t('新版本 v{0} 已下载完成，随时可以安装并重启。', state?.version ?? '')}</span>
        <ChannelBadge version={state?.version} size="sm" />
      </span>
    )
  } else if (phase === 'installing') {
    statusIcon = <Loader2 size={18} className="animate-spin text-seal" />
    statusText = <span className="text-ink-soft">{t('正在准备静默安装，应用即将关闭重启…')}</span>
  } else if (phase === 'error') {
    statusIcon = <AlertTriangle size={18} className="text-warn-deep" />
    statusText = <span className="text-warn-deep">{t(updateFailText(state?.reason, state?.detail))}</span>
  } else {
    statusIcon = <CheckCircle2 size={18} className="text-ok-deep" />
    statusText = (
      <span className="text-ink-soft">
        {state?.checkedAt ? t('当前已是最新版本，无需更新。') : t('尚未检查过更新。')}
      </span>
    )
  }

  return (
    <div className={pane(5, true)}>
      {/* Header intro and current-version badge */}
      <div className="flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <RefreshCw size={16} className="text-seal" />
            <h2 className="text-[14px] font-semibold text-ink-strong">{t('应用更新')}</h2>
          </div>
          <p className="mt-1 text-[11.5px] text-ink-soft">
            {t('查看当前版本、检测新版本发布并管理后台静默下载。')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <code className="rounded-lg border border-line bg-card px-2.5 py-1 font-mono text-[11.5px] font-semibold text-ink-strong shadow-2xs">
            v{state?.current ?? __APP_VERSION__}
          </code>
          <ChannelBadge version={state?.current ?? __APP_VERSION__} size="sm" />
          {state?.checkedAt && (
            <span className="text-[11px] text-ink-faint">
              {t(updateCheckedText(state.checkedAt))}
            </span>
          )}
        </div>
      </div>

      {/* Main status card */}
      <section className="rounded-xl border border-line bg-card/60 p-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-card shadow-2xs">
            {statusIcon}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] leading-snug">{statusText}</div>

            {/* Download progress bar and metrics */}
            {phase === 'downloading' && (
              <div className="mt-3">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                  <div
                    className="h-full rounded-full bg-seal transition-[width] duration-300"
                    style={{ width: `${Math.max(3, percent)}%` }}
                  />
                </div>
                <div className="mt-1.5 flex flex-wrap items-baseline justify-between text-[11px] text-ink-faint">
                  <span className="font-medium text-ink-strong">{percent}%</span>
                  <span>
                    {formatBytes(state?.transferred)} / {formatBytes(state?.size)}
                  </span>
                  {typeof state?.bytesPerSecond === 'number' && state.bytesPerSecond > 0 && (
                    <span>{formatSpeed(state.bytesPerSecond)}</span>
                  )}
                  <span>{t('下载期间不影响使用')}</span>
                </div>
              </div>
            )}

            {/* Ready notice */}
            {phase === 'ready' && (
              <p className="mt-1 text-[11px] leading-relaxed text-ink-faint">
                {t('安装包校验通过。点击下方按钮后，应用将关闭并静默安装，升级完毕自动唤醒。')}
              </p>
            )}
          </div>
        </div>

        {/* Main action button group */}
        <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-line/70 pt-3">
          {phase === 'ready' ? (
            <button
              type="button"
              onClick={() => void installUpdate()}
              className="flex items-center gap-1.5 rounded-lg bg-seal px-3.5 py-1.5 text-[12px] font-medium text-white shadow-xs transition hover:bg-seal-deep"
            >
              <CheckCircle2 size={13} />
              <span>{t('立即更新并重启')}</span>
            </button>
          ) : phase === 'available' ? (
            <button
              type="button"
              onClick={() => void downloadUpdate()}
              className="flex items-center gap-1.5 rounded-lg bg-seal px-3.5 py-1.5 text-[12px] font-medium text-white shadow-xs transition hover:bg-seal-deep"
            >
              <Download size={13} />
              <span>{t('下载 v{0}', state?.version ?? '')}</span>
            </button>
          ) : (
            phase !== 'disabled' &&
            phase !== 'installing' && (
              <button
                type="button"
                onClick={check}
                disabled={checking}
                className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[12px] font-medium text-ink transition hover:border-line-strong hover:bg-card/80 disabled:opacity-50"
              >
                {checking && <Loader2 size={13} className="animate-spin text-seal" />}
                <span>{checking ? t('正在检查…') : t('检查最新版本')}</span>
              </button>
            )
          )}

          {state?.releaseUrl && phase !== 'installing' && (
            <button
              type="button"
              onClick={() => void openReleasePage()}
              className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
            >
              <ExternalLink size={12} />
              <span>{t('查看发布页')}</span>
            </button>
          )}

          {isDevUnlocked() && phase !== 'installing' && (
            <button
              type="button"
              onClick={() => {
                if (isMockUpdateActive()) clearMockUpdate()
                else mockUpdatePush()
              }}
              title={t('开发者调试：模拟新版本下载完成推送')}
              className="flex items-center gap-1.5 rounded-lg border border-dashed border-seal/40 bg-seal/5 px-2.5 py-1.5 text-[11.5px] font-medium text-seal-deep transition hover:bg-seal/10"
            >
              <Sparkles size={12} />
              <span>{isMockUpdateActive() ? t('清除模拟更新') : t('模拟更新推送')}</span>
            </button>
          )}
        </div>
      </section>

      {/* Update channel choice card: stable / preview */}
      <section className="rounded-xl border border-line bg-card/60 p-3.5">
        <div className="text-[13px] font-medium text-ink-strong">{t('更新策略')}</div>
        <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
          {t('选择按哪一档接收新版本。切换后立即按新策略检查；已查到但未安装的版本会按新策略重新认定，也不会把当前版本降级。')}
        </p>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            aria-pressed={channel === 'stable'}
            onClick={() => pickChannel('stable')}
            className={`rounded-lg border p-3 text-left transition ${
              channel === 'stable'
                ? 'border-seal/60 bg-seal/10 shadow-xs'
                : 'border-line bg-paper/50 hover:border-line-strong'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <ShieldCheck size={14} className={channel === 'stable' ? 'text-seal' : 'text-ink-soft'} />
              <span className="text-[12.5px] font-medium text-ink-strong">{t('正式版')}</span>
              {channel === 'stable' && <CheckCircle2 size={12} className="ml-auto text-seal" />}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-soft">
              {t('只接收 vX.Y.Z 正式发行版，最稳定，更新节奏较慢。')}
            </p>
          </button>
          <button
            type="button"
            aria-pressed={channel === 'beta'}
            onClick={() => pickChannel('beta')}
            className={`rounded-lg border p-3 text-left transition ${
              channel === 'beta'
                ? 'border-seal/60 bg-seal/10 shadow-xs'
                : 'border-line bg-paper/50 hover:border-line-strong'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <FlaskConical size={14} className={channel === 'beta' ? 'text-seal' : 'text-ink-soft'} />
              <span className="text-[12.5px] font-medium text-ink-strong">{t('尝鲜版')}</span>
              {channel === 'beta' && <CheckCircle2 size={12} className="ml-auto text-seal" />}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-soft">
              {t('正式版与 vX.Y.Z-beta.N 尝鲜版都接收，更新频繁、新功能来得快，但可能不够稳定。')}
            </p>
          </button>
        </div>
      </section>

      {/* On-demand network speed test card */}
      <section className="rounded-xl border border-line bg-card/60 p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Gauge size={14} className="text-seal" />
              <span className="text-[13px] font-medium text-ink-strong">{t('网络测速')}</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
              {t('测试当前网络的下行与上行带宽，用于排查更新慢、线路不可用等网络问题；仅手动触发，不会自动运行。')}
            </p>
          </div>
          <button
            type="button"
            onClick={runSpeedTest}
            disabled={speedTesting}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[12px] font-medium text-ink transition hover:border-line-strong hover:bg-card/80 disabled:opacity-50"
          >
            {speedTesting ? (
              <Loader2 size={13} className="animate-spin text-seal" />
            ) : (
              <Gauge size={13} />
            )}
            <span>{speedTesting ? t('测速中…') : t('开始测速')}</span>
          </button>
        </div>

        {speedTesting && (
          <div className="mt-3 flex items-center gap-1.5 text-[11px] text-ink-faint">
            <Loader2 size={12} className="animate-spin text-seal" />
            <span>{t('正在测试上下行速度，请稍候…')}</span>
          </div>
        )}

        {speedResult && !speedTesting && (
          <div className="mt-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-line bg-paper/50 p-2.5">
                <div className="flex items-center gap-1.5 text-[11px] text-ink-soft">
                  <ArrowDown size={12} className="text-seal" />
                  <span>{t('下行')}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
                  <span className="text-[16px] font-semibold text-ink-strong">
                    {formatBandwidth(speedResult.downloadBps)}
                  </span>
                  {typeof speedResult.downloadBps === 'number' && speedResult.downloadBps > 0 && (
                    <span className="text-[10.5px] text-ink-faint">
                      {formatSpeed(speedResult.downloadBps)}
                    </span>
                  )}
                </div>
                {speedResult.downloadBps === undefined && (
                  <div
                    title={speedResult.downloadError}
                    className="mt-0.5 truncate text-[10.5px] text-ink-faint"
                  >
                    {speedResult.downloadError ?? t('测试失败')}
                  </div>
                )}
              </div>
              <div className="rounded-lg border border-line bg-paper/50 p-2.5">
                <div className="flex items-center gap-1.5 text-[11px] text-ink-soft">
                  <ArrowUp size={12} className="text-seal" />
                  <span>{t('上行')}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
                  <span className="text-[16px] font-semibold text-ink-strong">
                    {formatBandwidth(speedResult.uploadBps)}
                  </span>
                  {typeof speedResult.uploadBps === 'number' && speedResult.uploadBps > 0 && (
                    <span className="text-[10.5px] text-ink-faint">
                      {formatSpeed(speedResult.uploadBps)}
                    </span>
                  )}
                </div>
                {speedResult.uploadBps === undefined && (
                  <div
                    title={speedResult.uploadError}
                    className="mt-0.5 truncate text-[10.5px] text-ink-faint"
                  >
                    {speedResult.uploadError ?? t('测试失败')}
                  </div>
                )}
              </div>
            </div>
            {speedResult.error && (
              <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">
                {t('测速失败：{0}', speedResult.error)}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Auto-download toggle card */}
      <section className="rounded-xl border border-line bg-card/60 p-3.5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-[13px] font-medium text-ink-strong">{t('自动检查与静默下载')}</div>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
              {t('开启后：应用启动时检查一次，运行期间每 5 分钟在后台静默检查。发现新版本后在后台安静下载，下载完成后在顶栏显示更新提示。关闭后完全停止自动网络检查。')}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            disabled={auto === null}
            onClick={toggleAuto}
            className={`relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full transition-colors disabled:opacity-40 ${
              on ? 'bg-seal' : 'bg-line-strong/60'
            }`}
          >
            <span
              className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-all ${
                on ? 'left-[16px]' : 'left-[2px]'
              }`}
            />
          </button>
        </div>
      </section>

      {/* Release notes expandable area */}
      {showPackage && html && (
        <section className="rounded-xl border border-line bg-card/60 p-3.5">
          <div className="mb-2 text-[12.5px] font-medium text-ink-strong">
            {t('版本变更说明 (v{0})', state?.version ?? '')}
          </div>
          <div className="max-h-56 overflow-y-auto rounded-lg border border-line bg-paper/60 p-3 text-[12px]">
            <div className="moji-agent-md" dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        </section>
      )}

      {/* Data safety notice */}
      <div className="rounded-xl border border-line bg-card/60 p-3.5 text-[11px] leading-relaxed text-ink-soft">
        <div className="flex items-center gap-1.5 font-medium text-ink-strong">
          <ShieldCheck size={14} className="text-seal" />
          <span>{t('升级安全保证')}</span>
        </div>
        <p className="mt-1">
          {t('应用升级仅替换程序文件本身，绝对不会改动或覆盖你的用户数据目录（笔记、历史对话与配置完好保留）。')}
        </p>
      </div>
    </div>
  )
}
