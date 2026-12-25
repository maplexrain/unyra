/**
 * 'Agent strategy' switch entry above the composer.
 *
 * Not a global writing strategy: the strategy lives on the current Agent's profile, chosen
 * per role / work layer. If an agent has no strategy at all, the whole entry does not
 * render — an empty entry only makes noise.
 *
 * The panel goes through a portal: it hangs above the composer, and the composer's column
 * has its own overflow, so absolutely positioning against the button clips its right half
 * (see the 'manage this agent's strategy…' in the screenshot). Positioning and open/close
 * animation therefore follow the ModelPicker scheme: fixed + unmount after the exit
 * animation; on layer switch the old panel slides out and the new one slides in.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, ChevronRight, Settings2, SlidersHorizontal } from 'lucide-react'
import { profileOf, updateAgentProfile } from '../../agent/agentProfile'
import { loadAgentSettings, subscribeAgentSettings } from '../../agent/settings'
import type { AgentStrategyClass, AgentStrategyLayer } from '../../agent/strategy'
import { strategyClassesOf } from '../../agent/strategy'
import { useHoverMenu } from '../../lib/hoverMenu'
import { t } from '../../i18n'

interface Props {
  /** Which agent entity the current conversation belongs to; defaults to voice when omitted by the caller */
  agentId: string
  /** Open this agent's settings side panel (strategy management is on the 'Strategy' page) */
  onOpenSettings?: () => void
  onToast?: (msg: string) => void
}

type Level = { kind: 'root' } | { kind: 'class'; layer: AgentStrategyLayer; id: string }
type Dir = 1 | -1

/** Same layer slide duration as ModelPicker; the old layer is dropped only after the animation ends */
const SLIDE_MS = 260
/** Exit duration, aligned with .moji-wipe-corner-out */
const PANEL_EXIT_MS = 170
const PANEL_MAX_H = 360
const PANEL_W = 260

export default function StrategyPicker({ agentId, onOpenSettings, onToast }: Props) {
  const settings = useSyncExternalStore(subscribeAgentSettings, loadAgentSettings, loadAgentSettings)
  const profile = profileOf(settings, agentId)
  const { open, setOpen, mounted, wrapProps, panelProps } = useHoverMenu({
    exitMs: PANEL_EXIT_MS,
    outsideClick: true,
    listenOn: 'document',
  })
  const [level, setLevel] = useState<Level>({ kind: 'root' })
  const [leaving, setLeaving] = useState<{ level: Level; dir: Dir } | null>(null)
  const [dir, setDir] = useState<Dir>(1)
  const [bodyH, setBodyH] = useState<number | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const leaveTimer = useRef<number | null>(null)
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null)

  const roleClasses = useMemo(() => strategyClassesOf(profile, 'role'), [profile])
  const workClasses = useMemo(() => strategyClassesOf(profile, 'work'), [profile])
  const total = roleClasses.length + workClasses.length

  /** Align the panel's right edge with the button's right edge, then clamp inside the viewport; otherwise a narrow window would stick out on the left */
  useLayoutEffect(() => {
    if (!mounted || !wrapProps.ref.current) return
    const rect = wrapProps.ref.current.getBoundingClientRect()
    const maxLeft = Math.max(8, window.innerWidth - PANEL_W - 8)
    setPos({
      left: Math.min(Math.max(8, rect.right - PANEL_W), maxLeft),
      bottom: Math.max(8, window.innerHeight - rect.top + 6),
    })
  }, [mounted, open, wrapProps.ref])

  /** Panel height follows the current layer's content; on layer switch the container animates its height, so expand/collapse does not jump */
  useLayoutEffect(() => {
    const el = panelRef.current
    if (!mounted || !el) return
    const sync = () => {
      const h = Math.min(el.offsetHeight, PANEL_MAX_H)
      setBodyH((prev) => (prev === h ? prev : h))
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => ro.disconnect()
  }, [mounted, level, profile, leaving])

  useEffect(
    () => () => {
      if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current)
    },
    [],
  )

  // When strategies are all deleted, the entry itself disappears; also close any still-open panel, so it does not pop back up when a strategy is added again.
  useEffect(() => {
    if (!total && open) setOpen(false)
  }, [total, open, setOpen])

  if (!total) return null

  const selectedOf = (cls: AgentStrategyClass) =>
    cls.options.find((o) => o.id === cls.selected) ?? cls.options[0]

  const summary = selectedOf(roleClasses[0] ?? workClasses[0])

  const close = () => setOpen(false)

  const go = (next: Level) => {
    const same =
      next.kind === 'root'
        ? level.kind === 'root'
        : level.kind === 'class' && level.layer === next.layer && level.id === next.id
    if (same) return
    const d: Dir = next.kind === 'class' ? 1 : -1
    setDir(d)
    setLeaving({ level, dir: d })
    setLevel(next)
    if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current)
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = null
      setLeaving(null)
    }, SLIDE_MS)
  }

  const pick = (layer: AgentStrategyLayer, cls: AgentStrategyClass, optionId: string) => {
    const classes = strategyClassesOf(profile, layer).map((item) =>
      item.id === cls.id ? { ...item, selected: optionId } : item,
    )
    const strategies = {
      ...(profile.strategies ?? { role: [], work: [] }),
      [layer]: classes,
    }
    updateAgentProfile(agentId, { strategies })
    const picked = cls.options.find((o) => o.id === optionId)
    onToast?.(t('Switched to "{0}"', picked ? t(picked.label) : ''))
    close()
  }

  const renderClassRow = (layer: AgentStrategyLayer, cls: AgentStrategyClass) => {
    const selected = selectedOf(cls)
    return (
      <button
        key={`${layer}:${cls.id}`}
        type="button"
        onClick={() => go({ kind: 'class', layer, id: cls.id })}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition hover:bg-line/40"
      >
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-soft">{t(cls.label)}</span>
        <span className="max-w-[120px] truncate text-[11px] font-medium text-ink-strong">
          {selected ? t(selected.short || selected.label) : ''}
        </span>
        <ChevronRight size={12} className="shrink-0 text-ink-faint" />
      </button>
    )
  }

  const renderLevel = (lv: Level) => {
    if (lv.kind === 'class') {
      const cls = (lv.layer === 'role' ? roleClasses : workClasses).find((c) => c.id === lv.id)
      if (!cls) return null
      return (
        <>
          <div className="flex items-center gap-1 px-1 pb-1">
            <button
              type="button"
              onClick={() => go({ kind: 'root' })}
              className="rounded p-1 text-ink-faint transition hover:bg-line/50 hover:text-ink"
              title={t('Back')}
            >
              <ChevronLeft size={13} />
            </button>
            <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-ink-strong">
              {t(cls.label)}
            </span>
            <span className="text-[9.5px] text-ink-faint">{lv.layer === 'role' ? t('Role') : t('Work')}</span>
          </div>
          {cls.description && (
            <p className="px-2 pb-1 text-[10.5px] leading-4 text-ink-faint">{t(cls.description)}</p>
          )}
          {cls.options.map((opt) => {
            const selected = opt.id === cls.selected
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => pick(lv.layer, cls, opt.id)}
                className="flex w-full items-start gap-1.5 rounded-md px-2 py-1.5 text-left transition hover:bg-line/40"
              >
                <span className="mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                  {selected && <Check size={11} className="text-seal" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11.5px] font-medium text-ink-strong">
                    {t(opt.label)}
                  </span>
                  {opt.description && (
                    <span className="block text-[10.5px] leading-4 text-ink-faint">{t(opt.description)}</span>
                  )}
                </span>
              </button>
            )
          })}
        </>
      )
    }

    return (
      <>
        {roleClasses.length > 0 && (
          <>
            {workClasses.length > 0 && (
              <div className="px-2 pb-0.5 pt-1 text-[9.5px] font-medium uppercase tracking-wide text-ink-faint">
                {t('Role layer')}
              </div>
            )}
            {roleClasses.map((cls) => renderClassRow('role', cls))}
          </>
        )}
        {workClasses.length > 0 && (
          <>
            {roleClasses.length > 0 && (
              <div className="px-2 pb-0.5 pt-1 text-[9.5px] font-medium uppercase tracking-wide text-ink-faint">
                {t('Work layer')}
              </div>
            )}
            {workClasses.map((cls) => renderClassRow('work', cls))}
          </>
        )}
        <div className="mt-1 border-t border-line/60 pt-1">
          <button
            type="button"
            onClick={() => {
              close()
              onOpenSettings?.()
            }}
            className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11px] text-ink-soft transition hover:bg-line/40 hover:text-ink"
          >
            <Settings2 size={11} className="shrink-0" />
            <span className="truncate">{t('Manage this agent’s strategies')}</span>
          </button>
        </div>
      </>
    )
  }

  return (
    <div className="relative" data-strategy-picker {...wrapProps}>
      <button
        type="button"
        title={t('Switch agent strategy')}
        aria-label={t('Agent strategy')}
        aria-expanded={open}
        onClick={() => {
          if (open) close()
          else {
            setLevel({ kind: 'root' })
            setLeaving(null)
            setOpen(true)
          }
        }}
        className={
          'flex max-w-[170px] items-center gap-1 rounded-md px-2 py-1 text-[11px] transition ' +
          (open ? 'bg-seal/10 text-seal-deep' : 'text-ink-soft hover:bg-line/50 hover:text-ink')
        }
      >
        <SlidersHorizontal size={12} className="shrink-0" />
        <span className="truncate">{summary ? t(summary.short || summary.label) : t('Strategy')}</span>
        {total > 1 && <span className="shrink-0 text-[9.5px] text-ink-faint">{total}</span>}
      </button>

      {mounted &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="menu"
            onMouseDown={(e) => e.stopPropagation()}
            style={{ position: 'fixed', left: pos.left, bottom: pos.bottom, zIndex: 90 }}
            className={`max-h-[calc(100vh-24px)] w-[260px] max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-line-strong bg-card shadow-[0_16px_44px_rgba(31,27,23,0.22)] ${panelProps.className}`}
          >
            <div
              className="relative overflow-hidden transition-[height] duration-200 ease-out"
              style={bodyH === null ? undefined : { height: bodyH }}
            >
              {leaving && (
                <div
                  className={`absolute inset-x-0 top-0 ${
                    leaving.dir === 1 ? 'moji-slide-out-forward' : 'moji-slide-out-back'
                  }`}
                  aria-hidden="true"
                >
                  <div className="max-h-[360px] overflow-y-auto p-1.5">{renderLevel(leaving.level)}</div>
                </div>
              )}
              <div
                ref={panelRef}
                key={level.kind === 'root' ? 'root' : `${level.layer}:${level.id}`}
                className={`relative ${leaving ? (dir === 1 ? 'moji-slide-in-forward' : 'moji-slide-in-back') : ''}`}
              >
                <div className="max-h-[360px] overflow-y-auto p-1.5">{renderLevel(level)}</div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
