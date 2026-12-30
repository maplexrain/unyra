import { useState, useSyncExternalStore } from 'react'
import { BellRing, CalendarClock, Check, Clock, Crop, Calculator, Smartphone, Terminal, Wrench } from 'lucide-react'
import { useHoverMenu } from '../../lib/hoverMenu'
import { toggleCalculator } from '../../lib/calculatorState'
import { useLanServer } from '../../lib/lanSync'
import {
  SCHEDULE_SNOOZE_CHOICES,
  timeTextOf,
  type ScheduleItem,
} from '../../learn/schedule'
import { t } from '../../i18n'
import { bindingOf, subscribeShortcutBindings } from '../../lib/shortcuts'

/** Delay this long after the pointer leaves before closing: there is a pt-1 gap between button and panel (same as schedule / focus) */
const HOVER_CLOSE_MS = 90
/** Exit duration, aligned with .moji-wipe-corner-out in index.css */
const PANEL_EXIT_MS = 160

export interface ToolsButtonProps {
  /** Trigger screenshot */
  onScreenshot: () => void
  /** Tip message (optional) */
  onToast?: (msg: string) => void
  /** Open the LAN interconnection transfer dialog (embedded as a row in this menu) */
  onOpenLan?: () => void
  /** Schedule wiring: today's schedule, the ringing schedule and actions */
  schedule?: {
    today: ScheduleItem[]
    now: number
    ringing: ScheduleItem | null
    onOpen: () => void
    onComplete: (id: string) => void
    onSnooze: (id: string, minutes: number) => void
  }
}

export default function ToolsButton({ onScreenshot, schedule, onOpenLan }: ToolsButtonProps) {
  const { open, setOpen, mounted, wrapProps, buttonProps, panelProps } = useHoverMenu({
    closeMs: HOVER_CLOSE_MS,
    exitMs: PANEL_EXIT_MS,
    buttonOpens: true,
  })

  const { status: lanStatus } = useLanServer()
  const lanOnline = lanStatus.devices.length
  const lanTitle = !lanStatus.running
    ? t('LAN sharing (service off)')
    : lanOnline > 0
      ? t('LAN sharing: {0} connected devices', String(lanOnline))
      : t('LAN sharing: scan QR code to connect a phone')
  const lanSubtitle = !lanStatus.running
    ? t('Service off')
    : lanOnline > 0
      ? t('Connected devices: {0}', String(lanOnline))
      : t('Scan QR code to pair a phone and transfer files')

  const [snoozeOpen, setSnoozeOpen] = useState(false)
  const screenshotCombo = useSyncExternalStore(
    subscribeShortcutBindings,
    () => bindingOf('tools.screenshot'),
    () => bindingOf('tools.screenshot'),
  )

  const ringing = schedule?.ringing ?? null
  const pendingCount = schedule ? schedule.today.filter((it) => !it.doneAt).length : 0

  return (
    <div className="no-drag relative shrink-0" {...wrapProps}>
      <button
        type="button"
        title={
          ringing
            ? t('Schedule reminder: {0}', ringing.title)
            : t('Toolbox: screenshot, schedule, calculator, terminal')
        }
        {...buttonProps}
        aria-expanded={open || Boolean(ringing)}
        className={
          'group relative flex h-8 items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 text-[12px] font-medium transition-all duration-150 ' +
          (ringing ? 'text-seal font-semibold' : open ? 'text-ink' : 'text-ink-soft hover:text-ink')
        }
      >
        <span className="relative flex items-center justify-center">
          <Wrench
            size={14}
            className={
              ringing
                ? 'animate-pulse text-seal'
                : open
                ? 'text-ink'
                : 'text-ink-faint group-hover:text-ink'
            }
          />
          {/* Pending-schedule small badge or ringing pulse */}
          {!ringing && pendingCount > 0 && (
            <span className="absolute -top-1.5 -right-2 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-seal px-0.5 text-[8.5px] font-semibold leading-none text-white">
              {pendingCount > 9 ? '9+' : pendingCount}
            </span>
          )}
          {ringing && (
            <span className="absolute -top-0.5 -right-0.5 flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-seal opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-seal" />
            </span>
          )}
        </span>
        <span className="shrink-0 text-[12px]">{t('tool')}</span>
      </button>

      {/* Hover dropdown tip: utility tools list (border radius shrunk to rounded-lg) */}
      {mounted && !ringing && (
        <div className="absolute right-0 top-full z-30 pt-1.5">
          <div
            className={`w-[260px] rounded-lg border border-line-strong/70 bg-card/95 p-2 shadow-2xl backdrop-blur-md ${panelProps.className}`}
          >
            <div className="mb-1.5 flex items-center justify-between px-2 py-0.5 text-[11px] font-medium text-ink-faint">
              <span>{t('Utilities')}</span>
            </div>

            <div className="flex flex-col gap-1">
              {/* 1. Screenshot option (invoked by the global shortcut) */}
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  onScreenshot()
                }}
                title={t('Screenshot (press {0})', screenshotCombo)}
                className="group/item flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition hover:bg-line/60"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-seal/10 text-seal transition group-hover/item:bg-seal group-hover/item:text-white">
                  <Crop size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium text-ink-strong">{t('Screenshot')}</span>
                    <kbd className="rounded border border-line-strong/60 bg-paper-deep/70 px-1.5 py-0.5 font-mono text-[10px] text-ink-soft shadow-xs">
                      {screenshotCombo}
                    </kbd>
                  </div>
                  <div className="truncate text-[11px] text-ink-faint">
                    {t('Region capture, color picker, and annotations')}
                  </div>
                </div>
              </button>

              {/* 2. Schedule option (folded into the tools menu) */}
              {schedule && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    schedule.onOpen()
                  }}
                  title={t('Schedule (click to view today\'s items and schedule)')}
                  className="group/item flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition hover:bg-line/60"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 transition group-hover/item:bg-amber-600 group-hover/item:text-white">
                    <CalendarClock size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-medium text-ink-strong">{t('Schedule')}</span>
                      {pendingCount > 0 && (
                        <span className="rounded-full bg-seal/15 px-1.5 py-0.2 text-[10px] font-semibold text-seal">
                          {t('Todo {0}', pendingCount)}
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[11px] text-ink-faint">
                      {t('Today\'s schedule and reminders')}
                    </div>
                  </div>
                </button>
              )}

              {/* 3. Calculator option (floating window) */}
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  toggleCalculator()
                }}
                title={t('Calculator (:calc to toggle)')}
                className="group/item flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition hover:bg-line/60"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-400 transition group-hover/item:bg-sky-600 group-hover/item:text-white">
                  <Calculator size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium text-ink-strong">{t('Calculator')}</span>
                    <kbd className="rounded border border-line-strong/60 bg-paper-deep/70 px-1.5 py-0.5 font-mono text-[10px] text-ink-soft shadow-xs">
                      :calc
                    </kbd>
                  </div>
                  <div className="truncate text-[11px] text-ink-faint">
                    {t('Standard / scientific / programmer modes')}
                  </div>
                </div>
              </button>

              {/* 4. Terminal console (opened as a workspace tab) */}
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  window.dispatchEvent(new CustomEvent('moji:open-tab', { detail: { kind: 'terminal' } }))
                }}
                title={t('Terminal console')}
                className="group/item flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition hover:bg-line/60"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 transition group-hover/item:bg-emerald-600 group-hover/item:text-white">
                  <Terminal size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-ink-strong">{t('Terminal console')}</div>
                  <div className="truncate text-[11px] text-ink-faint">
                    {t('Run commands in a workspace tab')}
                  </div>
                </div>
              </button>

              {/* 5. LAN interconnection transfer (moved here from the top bar) */}
              {onOpenLan && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    onOpenLan()
                  }}
                  title={lanTitle}
                  className="group/item flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition hover:bg-line/60"
                >
                  <span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-sky-500/10 text-sky-600 transition group-hover/item:bg-sky-600 group-hover/item:text-white dark:text-sky-400">
                    <Smartphone size={15} />
                    {lanStatus.running && (
                      <span
                        aria-hidden="true"
                        className={
                          'absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border border-card ' +
                          (lanOnline > 0 ? 'bg-emerald-500' : 'bg-sky-400')
                        }
                      />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-ink-strong">
                      {t('LAN interconnect')}
                    </div>
                    <div className="truncate text-[11px] text-ink-faint">{lanSubtitle}</div>
                  </div>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Schedule due reminder popover: not hover-controlled, stays mounted while ringing (border radius shrunk to rounded-lg) */}
      {ringing && schedule && (
        <div className="absolute right-0 top-full z-40 pt-1.5">
          <div className="moji-in-down w-[344px] rounded-lg border border-seal/45 bg-card/97 p-3.5 shadow-[0_16px_44px_rgba(31,27,23,0.28)] backdrop-blur-md">
            <div className="flex items-center gap-1.5">
              <span className="flex h-5 w-5 animate-pulse items-center justify-center rounded-md bg-seal/15 text-seal">
                <BellRing size={12} />
              </span>
              <span className="text-[12.5px] font-semibold text-seal-deep">{t('Schedule reminder')}</span>
              <span className="ml-auto flex items-center gap-1 text-[10.5px] tabular-nums text-ink-faint">
                <Clock size={10} />
                {timeTextOf(ringing.startAt)}
              </span>
            </div>

            <p className="mt-2 break-words text-[15px] font-semibold leading-snug text-ink-strong">
              {ringing.title}
            </p>
            {ringing.note && (
              <p className="mt-1 line-clamp-3 text-[12px] leading-relaxed text-ink-soft">
                {ringing.note}
              </p>
            )}

            <div className="mt-3.5 flex items-center justify-end gap-1.5">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setSnoozeOpen(!snoozeOpen)}
                  className="rounded-md border border-line px-2 py-1 text-[11.5px] font-medium text-ink-soft transition hover:bg-line/60 hover:text-ink"
                >
                  {t('Remind me later')}
                </button>
                {snoozeOpen && (
                  <div className="absolute bottom-full right-0 mb-1 z-50 w-28 rounded-md border border-line-strong bg-card py-1 shadow-lg text-[11.5px]">
                    {SCHEDULE_SNOOZE_CHOICES.map((min) => (
                      <button
                        key={min}
                        type="button"
                        onClick={() => {
                          setSnoozeOpen(false)
                          schedule.onSnooze(ringing.id, min)
                        }}
                        className="flex w-full items-center px-3 py-1 text-left text-ink hover:bg-seal/10 hover:text-seal transition"
                      >
                        {t('In {0} min', min)}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => schedule.onComplete(ringing.id)}
                className="flex items-center gap-1 rounded-md bg-seal px-3 py-1 text-[11.5px] font-medium text-white transition hover:bg-seal-deep shadow-xs"
              >
                <Check size={12} />
                <span>{t('Got it')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
