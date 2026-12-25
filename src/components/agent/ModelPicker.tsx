/**
 * 'Provider · model' picker: the button at the agent bar's bottom-right; opening it shows a
 * three-level menu.
 *
 * Levels are ordered by how often the user changes them:
 *   Level 1  thinking level (low / high / max) — changed most often; the slider edits in place,
 *            no next level
 *   Level 2  provider list            — switch provider
 *   Level 3  models of that provider  — switch the concrete model
 *
 * The two list levels transition with a 'slide out': going deeper the new panel slides in from
 * the left, the old slides out right; clicking the breadcrumb back reverses direction. The
 * hierarchy stays visible instead of a flat screen swap.
 *
 * The choice writes back to the 'global default' (see selectGlobal* in ai/settings), so one
 * change here also moves super-mentor, description generation, exam authoring/grading and any
 * future small AI feature — that is exactly what the requirement 'global provider / global model
 * as the base' intends.
 */

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronRight, Cpu, Server } from 'lucide-react'
import {
  globalEffort,
  globalModel,
  globalProvider,
  labelOf,
  loadAiSettings,
  modelEntriesOf,
  modelsOf,
  protocolOf,
  saveAiSettings,
  subscribeAiSettings,
  type AiSettings,
  type ProviderConfig,
} from '../../ai/settings'
import {
  REASONING_HINT,
  REASONING_LABEL,
  REASONING_NEON,
  compatLabel,
  type ReasoningEffort,
} from '../../ai/types'
import { useHoverMenu } from '../../lib/hoverMenu'
import { effortSwitched } from '../../learn/effortGuard'
import { t } from '../../i18n'
import EffortSlider from './EffortSlider'
import { ProviderLogo } from '../settings/ProviderLogo'

/** Level number of the three-level menu */
type Level = 1 | 2 | 3
/** 1 = go in one level, -1 = go back one level; decides slide direction */
type Dir = 1 | -1

/** Slide duration, kept in sync with the .moji-slide-* animations in index.css (slightly shorter; old panel unmounts after the animation) */
const SLIDE_MS = 260
/** Exit duration, aligned with .moji-bloom-up-out in index.css (slightly longer; unmount after the animation) */
const PANEL_EXIT_MS = 170
/** Panel content max height; beyond that it scrolls inside the panel */
const PANEL_MAX_H = 300

interface Props {
  /** Notify the outer layer to refresh after settings change (the outer layer updates derived state like hasKey) */
  onChanged: () => void
}

export default function ModelPicker({ onChanged }: Props) {
  // The popover waits for the exit animation before unmounting; open state is managed by useHoverMenu (no built-in hover open/close: this button opens on click)
  // The outside-click / Esc listener here is mounted on document (kept verbatim); same in StrategyPicker, while the top-bar ones are on window
  const { open, setOpen, mounted, wrapProps, panelProps } = useHoverMenu({
    exitMs: PANEL_EXIT_MS,
    outsideClick: true,
    listenOn: 'document',
  })
  const [level, setLevel] = useState<Level>(1)
  /** The level currently sliding out; emptied after the animation, overlapping the current level meanwhile */
  const [leaving, setLeaving] = useState<{ level: Level; dir: Dir } | null>(null)
  const [dir, setDir] = useState<Dir>(1)
  /** Panel area height: content changes per level; measured for the height transition so open/close does not jump */
  const [bodyH, setBodyH] = useState<number | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const leaveTimer = useRef<number | null>(null)
  const [pos, setPos] = useState<{ right: number; bottom: number } | null>(null)

  useLayoutEffect(() => {
    if (!mounted || !wrapProps.ref.current) return
    const rect = wrapProps.ref.current.getBoundingClientRect()
    setPos({
      right: Math.max(8, window.innerWidth - rect.right),
      bottom: Math.max(8, window.innerHeight - rect.top + 8),
    })
  }, [mounted, open, wrapProps.ref])
  /**
   * Subscribe to settings directly instead of taking a snapshot on mount:
   * after adding a provider/model in the settings panel, this component is not remounted (it is
   * the layer underneath the settings panel), and a stale snapshot would show 'configured, but
   * the model menu still has the old list'. loadAiSettings returns the cached object itself,
   * with a stable reference, suited for a snapshot.
   */
  const settings = useSyncExternalStore(subscribeAiSettings, loadAiSettings)

  // Take the value via globalProvider: it falls back by availability, so what is displayed here is always the actually active provider
  const provider = globalProvider(settings)
  const model = globalModel(settings)
  // The button prefers the model display name (if configured), otherwise the ID
  const modelLabel = provider ? modelEntriesOf(provider).find((m) => m.id === model)?.name || model : ''
  /*
   * The button keeps only the **model-name segment**: a name with a provider prefix like
   * 'deepseek/deepseek-v4' takes too much room in that bottom-right row, and which provider it
   * is shows on the first level of the opened menu. Menu rows still show the full name — the
   * prefix is useful there (distinguishing two same-named providers).
   */
  const shortLabel = modelLabel.includes('/') ? modelLabel.slice(modelLabel.lastIndexOf('/') + 1) : modelLabel
  const effort = globalEffort(settings)

  useEffect(
    () => () => {
      if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current)
    },
    [],
  )

  /**
   * Panel height follows content: the panel itself is absolutely positioned (to stack for
   * sliding); without a height set on the outer it collapses to 0. A ResizeObserver watches the
   * current panel — level switch and provider/model list changes re-measure, and state is written
   * back only when something actually changed.
   */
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
  }, [mounted, level, settings])

  /** Switch level: record the direction and 'the level leaving'; drop the old level only after the animation ends */
  const go = (next: Level) => {
    if (next === level) return
    const d: Dir = next > level ? 1 : -1
    setDir(d)
    setLeaving({ level, dir: d })
    setLevel(next)
    if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current)
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = null
      setLeaving(null)
    }, SLIDE_MS)
  }

  /** Write back to the global default (the settings module normalizes the result internally, e.g. model fallback); subscription brings a re-render */
  const apply = (patch: Partial<AiSettings['global']>) => {
    const cur = loadAiSettings()
    saveAiSettings({ ...cur, global: { ...cur.global, ...patch } })
    onChanged()
  }

  const pickEffort = (e: ReasoningEffort) => {
    const prev = effort
    apply({ effort: e })
    // The tier really changed: a conversation with existing context needs a heads-up (the next turn cannot hit the provider cache, see learn/effortGuard)
    if (e !== prev) effortSwitched(e, prev)
  }

  const pickProvider = (p: ProviderConfig) => {
    // On provider switch, clear the model so it falls back to that provider's first one
    apply({ providerId: p.id, model: '' })
    go(3)
  }

  const pickModel = (m: string) => {
    apply({ model: m })
    setOpen(false)
  }

  const noModels = !provider || modelsOf(provider).length === 0

  /** One level's content. Extracted as a function because during the transition both the 'incoming' and 'leaving' levels render */
  const renderPanel = (lv: Level) => {
    if (lv === 1) {
      return (
        <>
          <div className="px-2.5 pb-1 pt-2 text-[10.5px] tracking-wide text-ink-faint">{t('Reasoning effort')}</div>
          <div className="px-2.5 pb-1">
            <EffortSlider compact value={effort} onChange={pickEffort} />
          </div>
          <p className="px-2.5 pb-2 pt-1 text-[10.5px] leading-relaxed text-ink-faint">
            {t(REASONING_HINT[effort])}
          </p>
          <div className="my-1 border-t border-line" />
          <button
            type="button"
            onClick={() => go(2)}
            className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition hover:bg-line/50"
          >
            <ProviderLogo
              id={provider?.id}
              protocol={provider ? protocolOf(provider) : undefined}
              size={14}
              className="shrink-0"
              fallback={<Server size={13} className="text-ink-faint" />}
            />
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-strong">{t('Switch provider · model')}</span>
            <ChevronRight size={13} className="shrink-0 text-ink-faint" />
          </button>
        </>
      )
    }

    if (lv === 2) {
      return (
        <>
          <div className="px-2.5 py-1 text-[10.5px] tracking-wide text-ink-faint">{t('Providers')}</div>
          {settings.providers.length === 0 && (
            <p className="px-2.5 py-2 text-[11.5px] leading-relaxed text-ink-faint">
              {t('No provider configured yet — add one in Settings first.')}
            </p>
          )}
          {settings.providers.map((p) => {
            const ready = p.apiKey.trim() !== ''
            const count = modelsOf(p).length
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => pickProvider(p)}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition hover:bg-line/50"
              >
                <ProviderLogo
                  id={p.id}
                  protocol={protocolOf(p)}
                  size={16}
                  className="shrink-0"
                  fallback={
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${ready ? 'bg-ok' : 'bg-line-strong'}`}
                      title={ready ? t('Key configured') : t('No Key')}
                    />
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-ink-strong">{labelOf(p)}</span>
                  <span className="block text-[10.5px] text-ink-faint">
                    {compatLabel(protocolOf(p))} · {count ? t('{0} models', count) : t('No models yet')}
                  </span>
                </span>
                {p.id === provider?.id && <Check size={13} className="shrink-0 text-seal" />}
                <ChevronRight size={13} className="shrink-0 text-ink-faint" />
              </button>
            )
          })}
        </>
      )
    }

    return (
      <>
        <div className="truncate px-2.5 py-1 text-[10.5px] tracking-wide text-ink-faint">
          {t('Models of {0}', provider ? labelOf(provider) : t('This provider'))}
        </div>
        {noModels && (
          <p className="px-2.5 py-2 text-[11.5px] leading-relaxed text-ink-faint">
            {t('This provider has no usable models yet — add one in Settings.')}
          </p>
        )}
        {(provider ? modelEntriesOf(provider) : []).map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => pickModel(entry.id)}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition hover:bg-line/50"
          >
            <Cpu size={12} className="shrink-0 text-ink-faint" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] text-ink-strong">{entry.name || entry.id}</span>
              {entry.name && (
                <span className="block truncate font-mono text-[10px] text-ink-faint">{entry.id}</span>
              )}
            </span>
            {entry.id === model && <Check size={13} className="shrink-0 text-seal" />}
          </button>
        ))}
      </>
    )
  }

  return (
    <div className="relative" {...wrapProps}>
      <button
        type="button"
        onClick={() => {
          setOpen(!open)
          setLevel(1)
          setLeaving(null)
        }}
        title={t('Switch provider and model')}
        className="flex h-8 max-w-[240px] items-center gap-1.5 rounded-lg pl-2 pr-1 text-[11.5px] text-ink-soft transition hover:text-ink"
      >
        <ProviderLogo
          id={provider?.id}
          protocol={provider ? protocolOf(provider) : undefined}
          size={14}
          className="shrink-0"
          fallback={<Cpu size={12} className="shrink-0 text-ink-faint" />}
        />
        <span className="min-w-0 truncate font-mono leading-none" title={modelLabel || undefined}>
          {shortLabel || t('no model')}
        </span>
        <span className="inline-flex h-[18px] shrink-0 items-center gap-1 rounded bg-line/70 px-1.5 text-[10.5px] leading-none text-ink-soft">
          {/* The dot and slider share color: even collapsed you can tell which tier it is on; color transitions smoothly */}
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-300"
            style={{ backgroundColor: REASONING_NEON[effort] }}
          />
          <span className="leading-none">{REASONING_LABEL[effort]}</span>
        </span>
        <ChevronRight size={12} className={`shrink-0 text-ink-faint transition ${open ? 'rotate-90' : ''}`} />
      </button>

      {mounted && pos && typeof document !== 'undefined' &&
        createPortal(
          <div
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              right: pos.right,
              bottom: pos.bottom,
              zIndex: 90,
            }}
            className={`w-[290px] overflow-hidden rounded-xl border border-line-strong bg-card shadow-[0_16px_44px_rgba(31,27,23,0.22)] ${
              // Expands from the panel bottom-edge midpoint upward and to both sides (see .moji-bloom-up-* in index.css)
              panelProps.className
            }`}
          >
            {/* Breadcrumb: click back to the previous level (slide direction reverses accordingly) */}
            <div className="flex items-center gap-1 border-b border-line bg-paper-deep/60 px-2.5 py-2 text-[11px]">
              <button
                type="button"
                onClick={() => go(1)}
                className={level === 1 ? 'font-medium text-ink-strong' : 'text-ink-soft hover:text-ink'}
              >
                {t('Reasoning effort')}
              </button>
              {level >= 2 && (
                <>
                  <ChevronRight size={11} className="text-ink-faint" />
                  <button
                    type="button"
                    onClick={() => go(2)}
                    className={level === 2 ? 'font-medium text-ink-strong' : 'truncate text-ink-soft hover:text-ink'}
                  >
                    {t('Providers')}
                  </button>
                </>
              )}
              {level >= 3 && (
                <>
                  <ChevronRight size={11} className="text-ink-faint" />
                  <span className="truncate font-medium text-ink-strong">{t('Model')}</span>
                </>
              )}
            </div>

        {/*
          Two layers stacked for the slide: the current layer is in flow (holds the height), the
          leaving layer is absolutely positioned on top.
          The outer overflow-hidden clips the slid-out part; unmount after the slide finishes.
        */}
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
                  <div className="max-h-[300px] overflow-y-auto py-1">{renderPanel(leaving.level)}</div>
                </div>
              )}
              <div
                ref={panelRef}
                key={level}
                className={`relative ${
                  leaving ? (dir === 1 ? 'moji-slide-in-forward' : 'moji-slide-in-back') : ''
                }`}
              >
                <div className="max-h-[300px] overflow-y-auto py-1">{renderPanel(level)}</div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
