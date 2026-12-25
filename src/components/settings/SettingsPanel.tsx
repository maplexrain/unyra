/**
 * Settings panel: a document-area tab (TabRef kind 'settings', see learn/types), no longer a
 * dialog.
 *
 * The shell therefore has only two columns — left tab list + right content — and fills the
 * document-area body cell height; 'close' is the × on the tab — this shell no longer carries its
 * own, and Esc does not close it either (tabs are resident, not modal). Panel components and
 * the tab list for each page live in this directory (tabs.ts / *Panel.tsx).
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import {
  allProviderBaseUrls,
  isConfigured,
  labelOf,
  loadAiSettings,
  makeModelEntry,
  modelsOf,
  newCustomProvider,
  saveAiSettings,
  type AiSettings,
  type ProviderConfig,
} from '../../ai/settings'
import { type ProviderPreset } from '../../ai/providers'
import { REASONING_LABEL } from '../../ai/types'
import { syncProxyHosts } from '../../ai/http'
import {
  setAppearance,
  useAppearance,
  type Appearance,
} from '../../lib/appearance'
import { t } from '../../i18n'
import { type SwitchRootResult } from '../../lib/boot'
import { AppearancePanel } from './AppearancePanel'
import { DesignPanel } from './DesignPanel'
import { ReminderNotifyPanel } from './ReminderNotifyPanel'
import { PerformancePanel } from './PerformancePanel'
import type { ScheduleSound } from '../../learn/schedule'
import InputPanel from '../InputPanel'
import TabButton from '../TabButton'
import { pane } from '../Pane'
import { isDevUnlocked } from '../../lib/devMode'
import { setAgentNotifySettings, useAgentNotifySettings } from '../../lib/agentNotify'
import { DEV_TAB, TABS, loadSavedTab, saveTab, type TabKey } from './tabs'
import { blankLocal, type StatusState } from './providerDraft'
import { WindowPanel } from './WindowPanel'
import { AboutPanel } from './AboutPanel'
import { UpdatePanel } from './UpdatePanel'
import { StoragePanel } from './StoragePanel'
import { MigrationPanel } from './MigrationPanel'
import { DevPanel } from './DevPanel'
import { PluginsPanel } from './PluginsPanel'
import { CapabilitiesPage } from './CapabilitiesPage'
import { ProviderListPage } from './ProviderListPage'
import { ProviderConfigPage } from './ProviderConfigPage'

interface Props {
  /** Switch user data directory: the whole data set swaps; handed to the upper layer to reload */
  onRootChanged: (dir?: string) => Promise<SwitchRootResult>
  onToast: (msg: string) => void
  /** Schedule ringtone (Settings → Reminders): data is the user-level schedule.sound, passed in by the workspace */
  scheduleSound?: ScheduleSound
  onScheduleSoundChange?: (patch: Partial<ScheduleSound>) => void
  /** The 'regular / agent' switch at the top of the left column (injected by SettingsPage) */
  sectionSwitch?: ReactNode
  /** Open an external TSX in the app's own file tab; the path is converted to absolute by the upper layer */
  onOpenFile?: (rel: string, title?: string) => void
}

type Page = { view: 'list' } | { view: 'config'; providerId: string }

/* ---------- Body ---------- */

/**
 * Model config panel: two-level page.
 *
 * Level 1 'provider list': shows only **user-created** providers + default provider/model +
 * thinking level.
 *   Presets no longer appear as 'built-in providers' — they are just templates at creation.
 * Level 2 'config page': pick preset (or custom compatible format) → name → key → model list.
 */
export default function SettingsPanel({
  onRootChanged,
  onToast,
  scheduleSound,
  onScheduleSoundChange,
  sectionSwitch,
  onOpenFile,
}: Props) {
  const initial = loadAiSettings()
  const [tab, setTab] = useState<TabKey>(loadSavedTab)
  const [activeSubTab, setActiveSubTab] = useState<string>('theme')
  const [highlightSubTab, setHighlightSubTab] = useState<{ key: string; nonce: number } | null>(null)
  const highlightNonceRef = useRef(0)

  // Entries like 'manage in design' on the classroom page switch to the design tab via event; an already-open settings page receives it too.
  useEffect(() => {
    const handler = (event: Event) => {
      const key = (event as CustomEvent<TabKey>).detail
      if (!key) return
      setTab(key)
      saveTab(key)
    }
    window.addEventListener('moji:switch-settings-tab', handler)
    return () => window.removeEventListener('moji:switch-settings-tab', handler)
  }, [])

  /** Every tab switch goes through it: the choice persists, and reopening settings stays on this page next time */
  const selectTab = (key: TabKey) => {
    setTab(key)
    saveTab(key)
    if (key === 'ai' && page.view === 'config') {
      setPage({ view: 'list' })
    }
    const targetItem = tabs.find((t) => t.key === key)
    if (targetItem?.subTabs && targetItem.subTabs.length > 0) {
      setActiveSubTab(targetItem.subTabs[0].key)
    }
  }

  const handleSubTabClick = (subKey: string) => {
    setActiveSubTab(subKey)
    if (tab === 'ai' && page.view === 'config') {
      setPage({ view: 'list' })
    }
    highlightNonceRef.current += 1
    setHighlightSubTab({ key: subKey, nonce: highlightNonceRef.current })
    setTimeout(() => {
      const el = document.getElementById(`settings-section-${subKey}`)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }, 50)
  }
  const [draft, setDraft] = useState<AiSettings>(initial)
  const [page, setPage] = useState<Page>({ view: 'list' })

  useEffect(() => {
    try {
      localStorage.removeItem('moji:settings:plugin')
    } catch {}
    // Capability-onboarding jump (PDF OCR guide etc. send moji:open-caps): open 'Model → Capability onboarded' directly
    const onOpenCaps = () => {
      setTab('ai')
      saveTab('ai')
      setActiveSubTab('caps')
    }
    // Triple-clicking the top tab list still keeps the developer entry (formerly a hidden gesture on the left-bar switcher)
    const onDevEntry = (event: Event) => {
      if ((event as CustomEvent<string>).detail === 'general') setDevEntry(true)
    }
    window.addEventListener('moji:open-caps', onOpenCaps as EventListener)
    window.addEventListener('moji:settings:dev-entry', onDevEntry)
    return () => {
      window.removeEventListener('moji:open-caps', onOpenCaps as EventListener)
      window.removeEventListener('moji:settings:dev-entry', onDevEntry)
    }
  }, [])
  const [status, setStatus] = useState<StatusState>({ kind: 'idle' })
  // Subscribed to the appearance store so edits from the setting center (or agent bubbles) stay in sync
  const appearance = useAppearance()
  const agentNotify = useAgentNotifySettings()
  /**
   * Developer-tab entry state:
   * - devEntry: triple-clicked the top-left 'settings' this session;
   * - devUnlocked: unlock credentials exist in localStorage (read once when settings opens, so
   *   no triple-click is needed every time).
   * Either one shows the tab; the tab itself asks for the password first when still locked.
   */
  const [devEntry, setDevEntry] = useState(false)
  const [devUnlocked, setDevUnlocked] = useState(isDevUnlocked)
  const tabs = devUnlocked || devEntry ? [...TABS, DEV_TAB] : TABS

  const saveTimerRef = useRef<number | null>(null)
  const draftRef = useRef(draft)
  draftRef.current = draft

  const persistSettings = useCallback((next: AiSettings) => {
    const gp = next.providers.find((p) => p.id === next.global.providerId) ?? next.providers[0]
    const model = gp && modelsOf(gp).includes(next.global.model) ? next.global.model : ''
    saveAiSettings({ ...next, global: { ...next.global, providerId: gp?.id ?? '', model } })
    void syncProxyHosts(allProviderBaseUrls())
  }, [])

  const updateDraft = useCallback(
    (updater: (prev: AiSettings) => AiSettings, immediate = false) => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
      const next = updater(draftRef.current)
      draftRef.current = next
      setDraft(next)
      if (immediate) {
        persistSettings(next)
      } else {
        saveTimerRef.current = window.setTimeout(() => {
          persistSettings(next)
        }, 300)
      }
    },
    [persistSettings],
  )

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current)
      }
    }
  }, [])

  const patchProvider = (id: string, patch: Partial<ProviderConfig>) => {
    updateDraft((d) => {
      const exists = d.providers.some((p) => p.id === id)
      const providers = exists
        ? d.providers.map((p) => (p.id === id ? { ...p, ...patch } : p))
        : [...d.providers, { ...blankLocal(id), ...patch }]
      return { ...d, providers }
    })
  }

  /** Whole-item replacement (used when swapping preset / compatible format; old fields must be cleared together) */
  const replaceConfig = (fromId: string, next: ProviderConfig) => {
    updateDraft((d) => {
      const exists = d.providers.some((p) => p.id === fromId)
      const providers = exists ? d.providers.map((p) => (p.id === fromId ? next : p)) : [...d.providers, next]
      const global =
        d.global.providerId === fromId ? { ...d.global, providerId: next.id, model: '' } : d.global
      return { ...d, providers, global }
    }, true)
    setPage({ view: 'config', providerId: next.id })
  }

  const removeProvider = (id: string, opts?: { silent?: boolean }) => {
    updateDraft((d) => {
      const providers = d.providers.filter((p) => p.id !== id)
      if (!providers.length) return d
      const providerId = providers.some((p) => p.id === d.global.providerId) ? d.global.providerId : providers[0].id
      return { ...d, providers, global: { ...d.global, providerId, model: '' } }
    }, true)
    if (!opts?.silent) setPage({ view: 'list' })
  }

  /**
   * Create a provider from a preset: the preset already carries the address, only the key needs
   * filling. There should be one config per preset (the id is the preset id); if it already
   * exists, open it directly — otherwise two configs with the same id appear, and changing one
   * changes both at once.
   */
  const createFromPreset = (preset: ProviderPreset) => {
    const exists = draft.providers.find((p) => p.id === preset.id)
    if (exists) {
      setStatus({ kind: 'ok', msg: t('{0} is already in the list; opened its configuration', preset.label) })
      setPage({ view: 'config', providerId: exists.id })
      return
    }
    updateDraft(
      (d) => ({
        ...d,
        providers: [
          ...d.providers,
          {
            id: preset.id,
            kind: 'provider',
            label: '',
            baseUrl: '',
            apiKey: '',
            models: (preset.knownModels ?? []).map((km) =>
              makeModelEntry(km.id, {
                name: km.name ?? '',
                contextWindow: km.contextWindow,
                inputModalities: km.inputModalities,
                effortMap: km.effortMap,
              })
            ),
          },
        ],
      }),
      true,
    )
    setStatus({ kind: 'idle' })
    setPage({ view: 'config', providerId: preset.id })
  }

  const createCustom = () => {
    const created = newCustomProvider({ compat: 'openai', label: '', baseUrl: '' })
    updateDraft((d) => ({ ...d, providers: [...d.providers, created] }), true)
    setStatus({ kind: 'idle' })
    setPage({ view: 'config', providerId: created.id })
  }

  const applyAppearance = (patch: Partial<Appearance>) => {
    setAppearance({ ...appearance, ...patch })
  }

  const configured = draft.providers.filter(isConfigured)
  const gp = draft.providers.find((p) => p.id === draft.global.providerId) ?? configured[0] ?? draft.providers[0]
  const globalModelName = gp ? draft.global.model || modelsOf(gp)[0] || '' : ''

  return (
    <div className="settings-flat flex h-full min-h-0 w-full min-w-0 bg-paper">
      <nav className="flex w-[clamp(164px,17vw,196px)] shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-paper-deep px-3 py-3.5 select-none">
        {sectionSwitch ? <div className="mb-1.5 shrink-0">{sectionSwitch}</div> : null}
        {tabs.map((tb) => (
          <div key={tb.key} className="flex flex-col">
            <TabButton
              icon={tb.icon}
              label={t(tb.label)}
              badge={
                tb.badge ? (
                  <span className="rounded border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-700 dark:text-amber-400">
                    {tb.badge}
                  </span>
                ) : undefined
              }
              active={tab === tb.key}
              onClick={() => selectTab(tb.key)}
            />
            {tb.key === tab && tb.subTabs && tb.subTabs.length > 0 && (
              <div className="ml-3.5 my-1 flex flex-col gap-0.5 border-l border-line/80 pl-2">
                {tb.subTabs.map((sub) => {
                  const isSubActive = activeSubTab === sub.key
                  return (
                    <button
                      key={sub.key}
                      type="button"
                      onClick={() => handleSubTabClick(sub.key)}
                      className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] transition ${
                        isSubActive
                          ? 'bg-seal/10 font-semibold text-seal-deep shadow-2xs'
                          : 'text-ink-soft hover:bg-card/60 hover:text-ink'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full transition-transform ${
                          isSubActive ? 'bg-seal scale-110' : 'bg-line-strong/60'
                        }`}
                      />
                      <span className="truncate">{t(sub.label)}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        ))}
      </nav>

      <div className="settings-column flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-[46px] items-center justify-between gap-2 border-b border-line px-5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {tab === 'ai' && page.view === 'config' && (
              <button
                type="button"
                title={t('Back to provider list')}
                onClick={() => {
                  setPage({ view: 'list' })
                  setStatus({ kind: 'idle' })
                }}
                className="flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/70 hover:text-ink"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <h2 className="min-w-0 truncate text-[15px] font-semibold text-ink-strong">
              {tab === 'appearance'
                ? t('Appearance')
                : tab === 'doc-design'
                  ? t('Design')
                  : tab === 'notify'
                    ? t('Reminders & notifications')
                    : tab === 'performance'
                      ? t('Performance')
                      : tab === 'window'
                        ? t('Window')
                        : tab === 'storage'
                          ? t('Data Storage')
                          : tab === 'migration'
                            ? t('Data migration')
                            : tab === 'plugins'
                              ? t('Plugins')
                              : tab === 'update'
                                ? t('Updates')
                                : tab === 'about'
                                  ? t('About')
                                  : tab === 'dev'
                                    ? t('Developer')
                                    : page.view === 'list'
                                      ? t('Model settings')
                                      : t('Provider settings')}
            </h2>
          </div>

          {/* When the current Tab has second-level pages, show a horizontal secondary locate pill on the right of the Header */}
          {(() => {
            const currentItem = tabs.find((t) => t.key === tab)
            if (!currentItem?.subTabs || currentItem.subTabs.length === 0) return null
            return (
              <div className="flex min-w-0 max-w-[55%] shrink-0 items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-line/70 bg-paper-deep/50 p-0.5">
                {currentItem.subTabs.map((sub) => {
                  const isSubActive = activeSubTab === sub.key
                  return (
                    <button
                      key={sub.key}
                      type="button"
                      onClick={() => handleSubTabClick(sub.key)}
                      className={`rounded-md px-2.5 py-0.5 text-[11px] transition whitespace-nowrap ${
                        isSubActive
                          ? 'bg-card font-medium text-seal-deep shadow-xs ring-1 ring-seal/20'
                          : 'text-ink-soft hover:bg-card/40 hover:text-ink'
                      }`}
                    >
                      {t(sub.label)}
                    </button>
                  )
                })}
              </div>
            )
          })()}
        </header>

        {tab === 'ai' ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className={pane(4, true)}>
              {activeSubTab === 'caps' ? (
                <CapabilitiesPage onToast={onToast} />
              ) : page.view === 'list' ? (
                <ProviderListPage
                  draft={draft}
                  configured={configured}
                  onOpen={(id) => {
                    setStatus({ kind: 'idle' })
                    setPage({ view: 'config', providerId: id })
                  }}
                  onPickPreset={createFromPreset}
                  onAddCustom={createCustom}
                  onEffort={(effort) => updateDraft((d) => ({ ...d, global: { ...d.global, effort } }), true)}
                  onPickDefault={(providerId, model) =>
                    updateDraft((d) => ({ ...d, global: { ...d.global, providerId, model } }), true)
                  }
                  onDelete={removeProvider}
                  onUpdateSearch={(search) => updateDraft((d) => ({ ...d, search }), true)}
                />
              ) : (
                <ProviderConfigPage
                  draft={draft}
                  providerId={page.providerId}
                  status={status}
                  setStatus={setStatus}
                  patchProvider={patchProvider}
                  replaceConfig={replaceConfig}
                  onDelete={removeProvider}
                />
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-2.5">
              <p className="min-w-0 truncate text-[11px] text-ink-faint">
                {t('Default: ')}{gp ? labelOf(gp) : t('none yet')} · {globalModelName || t('no model')} ·{' '}
                {t(REASONING_LABEL[draft.global.effort])}
              </p>
            </div>
          </div>
        ) : tab === 'appearance' ? (
          <AppearancePanel
            appearance={appearance}
            onChange={applyAppearance}
            onToast={onToast}
            activeSubTab={activeSubTab}
            highlightSubTab={highlightSubTab}
            onSubTabChange={setActiveSubTab}
          />
        ) : tab === 'doc-design' ? (
          <DesignPanel onToast={onToast} onOpenFile={onOpenFile} />
        ) : tab === 'input' ? (
          <InputPanel onToast={onToast} />
        ) : tab === 'notify' ? (
          <ReminderNotifyPanel
            sound={scheduleSound ?? { preset: 'chime', volume: 0.7 }}
            onSoundChange={onScheduleSoundChange ?? (() => {})}
            notify={agentNotify}
            onNotifyChange={setAgentNotifySettings}
            onToast={onToast}
          />
        ) : tab === 'performance' ? (
          <PerformancePanel onToast={onToast} />
        ) : tab === 'window' ? (
          <WindowPanel onToast={onToast} />
        ) : tab === 'storage' ? (
          <StoragePanel onRootChanged={onRootChanged} onToast={onToast} />
        ) : tab === 'migration' ? (
          <MigrationPanel onToast={onToast} />
        ) : tab === 'plugins' ? (
          <PluginsPanel onToast={onToast} />
        ) : tab === 'update' ? (
          <UpdatePanel />
        ) : tab === 'about' ? (
          <AboutPanel onToast={onToast} />
        ) : (
          <DevPanel onUnlocked={() => setDevUnlocked(true)} />
        )}
      </div>
    </div>
  )
}
