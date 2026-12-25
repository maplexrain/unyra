/**
 * Settings → Developer: passcode unlock and developer tool debugging.
 */

import { useState } from 'react'
import { Bell, Bug, Check, Monitor, RefreshCw, ShieldCheck, Sparkles, Terminal, X } from 'lucide-react'
import { isDevUnlocked } from '../../lib/devMode'
import { native } from '../../lib/native'
import { clearMockUpdate, isMockUpdateActive, mockUpdatePush, useUpdateState } from '../../lib/update'
import DevUnlock from '../DevUnlock'
import { pane } from '../Pane'
import { t } from '../../i18n'
import { inputBase } from './fields'

export function DevPanel({ onUnlocked }: { onUnlocked: () => void }) {
  const [unlocked, setUnlocked] = useState(isDevUnlocked)
  const [notifyResult, setNotifyResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [consoleError, setConsoleError] = useState<string | null>(null)
  useUpdateState()
  const isMock = isMockUpdateActive()

  const openDevConsole = () => {
    setConsoleError(null)
    try {
      void native()
        .devConsole.open()
        .then((r) => {
          if (!r.ok) setConsoleError(r.error ?? t('Couldn\'t open the console'))
        })
    } catch (err) {
      setConsoleError(err instanceof Error ? err.message : String(err))
    }
  }

  const sendTestNotify = () => {
    try {
      void native()
        .window.notify({
          title: t('Unyra notification test'),
          body: t('This is a test notification — seeing it and hearing the alert sound means the system notification path works.'),
        })
        .then((r) => {
          setNotifyResult(
            r.ok
              ? {
                  ok: true,
                  text: t('The system accepted this notification. If nothing showed up on screen, Windows Focus Assist (Do Not Disturb) or the system notification settings most likely silenced it.'),
                }
              : { ok: false, text: r.error ?? t('Unknown error') }
          )
        })
    } catch (err) {
      setNotifyResult({ ok: false, text: err instanceof Error ? err.message : String(err) })
    }
  }

  if (!unlocked) {
    return (
      <div className={pane(5, true)}>
        <section className="flex flex-col items-center justify-center rounded-2xl border border-line bg-card/60 p-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-paper text-seal shadow-2xs">
            <Terminal size={24} />
          </div>

          <h2 className="mt-3 text-[15px] font-semibold text-ink-strong">
            {t('Unlock developer mode')}
          </h2>
          <p className="mt-1 max-w-md text-[11.5px] leading-relaxed text-ink-soft">
            {t('This page is hidden normally. Entering developer passphrase stores credentials locally to access debugging and diagnostics.')}
          </p>

          <div className="mt-4 flex flex-col items-center gap-2">
            <DevUnlock
              inputClass={`${inputBase} w-[240px] font-mono text-center`}
              onUnlocked={() => {
                setUnlocked(true)
                onUnlocked()
              }}
            />
          </div>

          <p className="mt-4 text-[10.5px] text-ink-faint">
            {t('The app stores only the SHA-256 hash of passphrase for validation, never plaintext.')}
          </p>
        </section>
      </div>
    )
  }

  return (
    <div className={pane(5, true)}>
      {/* Header intro and unlocked badge */}
      <div className="flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Terminal size={16} className="text-seal" />
            <h2 className="text-[14px] font-semibold text-ink-strong">{t('Developer & Diagnostics')}</h2>
          </div>
          <p className="mt-1 text-[11.5px] text-ink-soft">
            {t('Open Chromium DevTools console to diagnose native bridge, IPC, and notification flow.')}
          </p>
        </div>

        <div className="flex items-center gap-1.5 rounded-full border border-ok/40 bg-ok/10 px-2.5 py-1 text-[11px] text-ok-deep">
          <ShieldCheck size={11} />
          <span>{t('Developer mode activated')}</span>
        </div>
      </div>

      {/* Developer console card */}
      <section className="rounded-xl border border-line bg-card/60 p-3.5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-seal">
              <Monitor size={15} />
            </div>
            <div>
              <div className="text-[13px] font-medium text-ink-strong">{t('Developer console')}</div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-ink-faint">
                {t('Show main-process and renderer logs in a separate window for startup, IPC, and UI debugging.')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={openDevConsole}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[12px] font-medium text-ink transition hover:border-line-strong hover:bg-card/80"
          >
            <Monitor size={13} className="text-seal" />
            <span>{t('Open console')}</span>
          </button>
        </div>

        {consoleError && (
          <div className="mt-3 rounded-lg border border-warn/30 bg-warn/5 p-2.5 text-[11px] leading-relaxed text-warn-deep">
            {consoleError}
          </div>
        )}
      </section>

      {/* DevTools card */}
      <section className="rounded-xl border border-line bg-card/60 p-3.5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-seal">
              <Bug size={15} />
            </div>
            <div>
              <div className="text-[13px] font-medium text-ink-strong">{t('Chromium DevTools')}</div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-ink-faint">
                {t('Opens DevTools to inspect DOM, network requests, and console errors. Focuses existing window if already open.')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => native().window.devtools()}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[12px] font-medium text-ink transition hover:border-line-strong hover:bg-card/80"
          >
            <Bug size={13} className="text-seal" />
            <span>{t('Open DevTools')}</span>
          </button>
        </div>
      </section>

      {/* System notification test card */}
      <section className="rounded-xl border border-line bg-card/60 p-3.5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-seal">
              <Bell size={15} />
            </div>
            <div>
              <div className="text-[13px] font-medium text-ink-strong">{t('Native Notification Test')}</div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-ink-faint">
                {t('Sends a test notification to verify system notification channels for focus guard and warnings.')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={sendTestNotify}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[12px] font-medium text-ink transition hover:border-line-strong hover:bg-card/80"
          >
            <Bell size={13} className="text-seal" />
            <span>{t('Send a test notification')}</span>
          </button>
        </div>

        {notifyResult && (
          <div
            className={`mt-3 rounded-lg border p-2.5 text-[11px] leading-relaxed ${
              notifyResult.ok
                ? 'border-ok/30 bg-ok/5 text-ok-deep'
                : 'border-warn/30 bg-warn/5 text-warn-deep'
            }`}
          >
            {notifyResult.text}
          </div>
        )}
      </section>

      {/* Auto-update UI debug and simulated push card */}
      <section className="rounded-xl border border-line bg-card/60 p-3.5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-seal">
              <RefreshCw size={15} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-medium text-ink-strong">
                  {t('Mock update push')}
                </span>
                {isMock && (
                  <span className="rounded-full bg-seal/12 px-2 py-0.5 text-[10px] font-medium text-seal-deep">
                    {t('Mocking push...')}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-ink-faint">
                {t('Fakes a new version (v1.2.0) downloaded state. Topbar shows update pill button immediately, with hover changelog and click-to-install modal.')}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {isMock ? (
              <button
                type="button"
                onClick={clearMockUpdate}
                className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[12px] font-medium text-ink-soft transition hover:border-line-strong hover:text-ink"
              >
                <X size={13} />
                <span>{t('Clear mock state')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => mockUpdatePush()}
                className="flex items-center gap-1.5 rounded-lg bg-seal px-3 py-1.5 text-[12px] font-medium text-white shadow-2xs transition hover:bg-seal-deep active:scale-[0.98]"
              >
                <Sparkles size={13} />
                <span>{t('Mock new version push')}</span>
              </button>
            )}
          </div>
        </div>

        {isMock && (
          <div className="mt-3 flex items-center justify-between rounded-lg border border-ok/30 bg-ok/5 px-3 py-2 text-[11px] text-ok-deep">
            <span>{t('Mock update v1.2.0 activated! Check topbar update button or hover tooltip.')}</span>
            <button
              type="button"
              onClick={clearMockUpdate}
              className="text-[11px] underline underline-offset-2 opacity-80 hover:opacity-100"
            >
              {t('Click to reset')}
            </button>
          </div>
        )}
      </section>

      {/* Footer hint */}
      <div className="flex items-center gap-1.5 rounded-lg border border-line bg-card/50 px-3 py-2 text-[11px] text-ink-soft">
        <Check size={12} className="text-ok-deep stroke-[2.5]" />
        <span>{t('Developer features are for local debugging only and do not affect notes or documents.')}</span>
      </div>
    </div>
  )
}
