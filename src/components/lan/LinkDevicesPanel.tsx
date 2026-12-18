/**
 * LAN link device panel: lists mobile devices exposing themselves on the LAN, lets the desktop
 * initiate a pairing (4-digit code shown here, entered on the phone) and manages paired devices.
 */
import { useEffect, useState } from 'react'
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Unlink,
} from 'lucide-react'
import QRCode from 'qrcode'
import { t } from '../../i18n'
import { useLinkServer } from '../../lib/linkSync'

interface Props {
  onToast?: (msg: string) => void
}

function platformLabel(platform: string): string {
  if (platform === 'ios') return 'iOS'
  if (platform === 'android') return 'Android'
  if (platform === 'web') return 'Web'
  return platform || 'Mobile'
}

export default function LinkDevicesPanel({ onToast }: Props) {
  const { status, searching, pairingBusy, search, startPairing, cancelPairing, unpair } = useLinkServer()
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [qrDataUrl, setQrDataUrl] = useState('')
  const pairing = status.pairing
  const pairingSessionId = pairing?.sessionId
  const pairQrUrl = status.pairQr?.url ?? ''

  useEffect(() => {
    void search()
  }, [search])

  useEffect(() => {
    let alive = true
    if (!status.running || !pairQrUrl) {
      return () => {
        alive = false
      }
    }
    void QRCode.toDataURL(pairQrUrl, { margin: 1, width: 320, color: { dark: '#0f172a', light: '#ffffff' } })
      .then((url) => {
        if (alive) setQrDataUrl(url)
      })
      .catch((err) => {
        console.error('Pairing QR generation failed:', err)
      })
    return () => {
      alive = false
    }
  }, [status.running, pairQrUrl])

  useEffect(() => {
    if (!pairingSessionId) return
    const kick = setTimeout(() => setNow(Date.now()), 0)
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => {
      clearTimeout(kick)
      clearInterval(timer)
    }
  }, [pairingSessionId])

  const pairedIds = new Set(status.pairedDevices.map((d) => d.deviceId))
  const address = status.port ? `http://${status.primaryIp}:${status.port}` : ''

  const handleCopyAddress = async () => {
    if (!address) return
    try {
      await navigator.clipboard.writeText(address)
      setCopied(true)
      onToast?.(t('已复制配对服务地址'))
      setTimeout(() => setCopied(false), 2000)
    } catch {
      onToast?.(t('复制失败，请手动选择复制'))
    }
  }

  const handleStart = async (deviceId: string) => {
    setError('')
    const res = await startPairing(deviceId)
    if (!res.ok) setError(res.error || t('发起连接失败'))
  }

  const secondsLeft = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / 1000)) : 0

  return (
    <div className="flex w-full flex-col gap-3 text-left">
      {status.running && pairQrUrl ? (
        <div className="flex flex-col items-center rounded-xl border border-sky-400/30 bg-sky-500/[0.04] px-3 py-3 text-center">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-strong">
            <QrCode size={14} className="text-sky-500" />
            {t('手机扫码快速连接')}
          </div>
          <div className="mt-2 flex h-[168px] w-[168px] items-center justify-center rounded-xl border border-line/60 bg-white p-2 shadow-sm">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt={t('手机扫码快速连接')} className="h-[152px] w-[152px] object-contain" />
            ) : (
              <Loader2 size={22} className="animate-spin text-sky-500" />
            )}
          </div>
          <p className="mt-2 text-[11px] text-ink-soft">{t('打开手机端 Unyra 首页右上角的扫码入口')}</p>
          <p className="mt-0.5 text-[10px] text-ink-soft/75">{t('二维码一次性有效，扫码成功后会自动刷新')}</p>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink-strong">
          <Search size={13} className={searching ? 'animate-pulse text-sky-500' : 'text-ink-soft'} />
          {t('附近暴露的设备')}
        </div>
        <button
          type="button"
          disabled={searching}
          onClick={() => void search()}
          className="flex items-center gap-1 rounded-lg border border-line bg-layer-1/50 px-2.5 py-1 text-[11px] text-ink-soft transition hover:text-ink disabled:opacity-50"
        >
          <RefreshCw size={11} className={searching ? 'animate-spin' : ''} />
          {t('搜索设备')}
        </button>
      </div>

      {status.error ? (
        <p className="rounded-lg border border-red-400/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-500">
          {t('配对服务未启动：{0}', status.error)}
        </p>
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-line/70 bg-layer-1/40 px-2.5 py-1.5 text-[11px] text-ink-soft">
          <span className="truncate font-mono text-[10px]" title={address}>
            {address || t('正在获取局域网地址...')}
          </span>
          {address && (
            <button
              type="button"
              onClick={() => void handleCopyAddress()}
              className="flex shrink-0 items-center gap-1 font-medium text-sky-500 hover:text-sky-600"
            >
              {copied ? <Check size={11} /> : <Copy size={11} />}
              {copied ? t('已复制') : t('复制地址')}
            </button>
          )}
        </div>
      )}

      {pairing && (
        <div className="rounded-xl border border-sky-400/40 bg-sky-500/8 px-3 py-3 text-center">
          <div className="flex items-center justify-center gap-1.5 text-[12px] font-semibold text-ink-strong">
            <KeyRound size={13} className="text-sky-500" />
            {t('请在手机端输入验证码')}
          </div>
          <p className="mt-0.5 text-[11px] text-ink-soft">
            {t('为 {0} 配对，剩余 {1} 秒', pairing.deviceName, String(secondsLeft))}
          </p>
          <div className="mt-2.5 flex items-center justify-center gap-2">
            {pairing.code.split('').map((digit, i) => (
              <span
                key={i}
                className="flex h-11 w-9 items-center justify-center rounded-lg border border-line-strong bg-paper font-mono text-[22px] font-bold text-ink-strong"
              >
                {digit}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void cancelPairing(pairing.sessionId)}
            className="mt-2.5 text-[11px] text-ink-soft underline-offset-2 hover:text-ink hover:underline"
          >
            {t('取消配对')}
          </button>
        </div>
      )}

      {error && <p className="text-[11px] text-red-500">{error}</p>}

      <div className="flex max-h-[260px] flex-col gap-1.5 overflow-y-auto pr-0.5">
        {status.devices.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line/70 py-7 text-center text-ink-soft">
            <Smartphone size={22} className="opacity-50" />
            <div className="space-y-1 text-[11px] leading-relaxed">
              <p>{t('暂未发现暴露的设备')}</p>
              <p className="text-ink-soft/75">
                {t('请先在手机上打开 Unyra，并确保手机与电脑连接同一 Wi-Fi')}
              </p>
            </div>
          </div>
        ) : (
          status.devices.map((device) => {
            const paired = device.paired || pairedIds.has(device.deviceId)
            return (
              <div
                key={device.deviceId}
                className="flex items-center gap-2.5 rounded-xl border border-line/70 bg-layer-1/40 px-2.5 py-2"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/10 text-sky-500">
                  <Smartphone size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[12px] font-medium text-ink-strong">{device.name}</span>
                    {paired && (
                      <span className="flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                        <ShieldCheck size={9} />
                        {t('已配对')}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[10px] text-ink-soft">
                    {platformLabel(device.platform)} · {device.ip}
                    {device.model ? ` · ${device.model}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {paired && (
                    <button
                      type="button"
                      title={t('解除配对')}
                      onClick={() => void unpair(device.deviceId)}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-soft transition hover:bg-red-500/10 hover:text-red-500"
                    >
                      <Unlink size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={pairingBusy || Boolean(pairing)}
                    onClick={() => void handleStart(device.deviceId)}
                    className="rounded-lg bg-sky-500 px-2.5 py-1.5 text-[11px] font-medium text-white shadow-sm transition hover:bg-sky-600 disabled:opacity-50"
                  >
                    {pairingBusy ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : paired ? (
                      t('重新配对')
                    ) : (
                      t('发起连接')
                    )}
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>

      <p className="text-center text-[10px] leading-relaxed text-ink-soft/75">
        {t('配对成功后手机会获得登录令牌，之后所有请求都需要令牌鉴权')}
      </p>
    </div>
  )
}