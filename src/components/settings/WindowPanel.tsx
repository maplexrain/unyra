/**
 * Settings → Window: close-behavior policy and tray residency control.
 */

import { useEffect, useState } from 'react'
import {
  AppWindow,
  Check,
  HelpCircle,
  Minimize2,
  Sparkles,
  XCircle,
} from 'lucide-react'
import {
  CLOSE_BEHAVIORS,
  CLOSE_BEHAVIOR_HINT,
  CLOSE_BEHAVIOR_LABEL,
  closeBehavior,
  hideToTray,
  loadCloseBehavior,
  onCloseBehaviorChange,
  setCloseBehavior,
  type CloseBehavior,
} from '../../lib/closeBehavior'
import { pane } from '../Pane'
import { t } from '../../i18n'

const BEHAVIOR_ICONS: Record<CloseBehavior, typeof HelpCircle> = {
  ask: HelpCircle,
  close: XCircle,
  tray: Minimize2,
}

export function WindowPanel({ onToast }: { onToast: (msg: string) => void }) {
  const [behavior, setBehavior] = useState<CloseBehavior>(closeBehavior)

  useEffect(() => {
    let alive = true
    void loadCloseBehavior().then((v) => {
      if (alive) setBehavior(v)
    })
    const off = onCloseBehaviorChange(setBehavior)
    return () => {
      alive = false
      off()
    }
  }, [])

  const pick = (value: CloseBehavior) => {
    void setCloseBehavior(value).then((v) => {
      setBehavior(v)
      onToast(t('On window close: {0}', t(CLOSE_BEHAVIOR_LABEL[value])))
    })
  }

  return (
    <div className={pane(5, true)}>
      {/* Header intro */}
      <div className="flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <AppWindow size={16} className="text-seal" />
            <h2 className="text-[14px] font-semibold text-ink-strong">{t('Window behavior')}</h2>
          </div>
          <p className="mt-1 text-[11.5px] text-ink-soft">
            {t('Manage window close behavior and system tray background residence.')}
          </p>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-ok/40 bg-ok/10 px-2.5 py-1 text-[11px] text-ok-deep">
          <Sparkles size={11} />
          <span>{t('Global settings · Per machine')}</span>
        </div>
      </div>

      {/* Close-behavior card group */}
      <section className="flex flex-col gap-2.5">
        <div className="text-[13px] font-medium text-ink-strong">
          {t('When closing the window')}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {CLOSE_BEHAVIORS.map((m) => {
            const isSelected = behavior === m
            const Icon = BEHAVIOR_ICONS[m]
            return (
              <button
                key={m}
                type="button"
                onClick={() => pick(m)}
                className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-seal/40 ${
                  isSelected
                    ? 'border-seal bg-seal/[0.04] shadow-sm ring-1 ring-seal/20'
                    : 'border-line bg-card hover:border-line-strong hover:bg-card/90'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div
                      className={`flex h-7 w-7 items-center justify-center rounded-lg border ${
                        isSelected
                          ? 'border-seal/40 bg-seal/10 text-seal'
                          : 'border-line bg-paper text-ink-soft'
                      }`}
                    >
                      <Icon size={15} />
                    </div>
                    {isSelected && (
                      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-seal text-white shadow-xs">
                        <Check size={10} className="stroke-[3]" />
                      </span>
                    )}
                  </div>
                  <div
                    className={`mt-2.5 text-[13px] font-semibold ${
                      isSelected ? 'text-seal-deep' : 'text-ink-strong'
                    }`}
                  >
                    {t(CLOSE_BEHAVIOR_LABEL[m])}
                  </div>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-ink-soft">
                  {t(CLOSE_BEHAVIOR_HINT[m])}
                </p>
              </button>
            )
          })}
        </div>
      </section>

      {/* Tray shortcut actions card */}
      <section className="rounded-xl border border-line bg-card/60 p-3.5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-seal">
              <Minimize2 size={15} />
            </div>
            <div>
              <div className="text-[13px] font-medium text-ink-strong">{t('System tray control')}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={hideToTray}
            className="flex shrink-0 items-center justify-center gap-1.5 px-1 py-1 text-[12px] font-medium text-ink transition hover:text-seal"
          >
            <Minimize2 size={13} className="text-seal" />
            <span>{t('Minimize to tray')}</span>
          </button>
        </div>
      </section>
    </div>
  )
}
