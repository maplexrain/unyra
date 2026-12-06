/**
 * 设置面板：文档区的一枚页签（TabRef kind 'settings'，见 learn/types），不再是弹窗。
 *
 * 外壳因此只有「左侧分页 + 右侧内容」两栏，高度撑满文档区正文那一格；
 * 「关闭」就是页签上那颗 ×——这里不再自带，Esc 也不关它（页签是驻留的，不是模态的）。
 * 各分页的面板组件与分页清单见本目录（tabs.ts / *Panel.tsx）。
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
  loadAppearance,
  setAppearance,
  type Appearance,
} from '../../lib/appearance'
import { t } from '../../i18n'
import { type SwitchRootResult } from '../../lib/boot'
import { AppearancePanel } from './AppearancePanel'
import { DesignPanel } from './DesignPanel'
import { ReminderPanel } from './ReminderPanel'
import { NotifyPanel } from './NotifyPanel'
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
  /** 换用户数据目录：整份数据换一套，交给上层重新载入 */
  onRootChanged: (dir?: string) => Promise<SwitchRootResult>
  onToast: (msg: string) => void
  /** 日程铃声（设置 → 提醒）：数据是用户级的 schedule.sound，由工作区传进来 */
  scheduleSound?: ScheduleSound
  onScheduleSoundChange?: (patch: Partial<ScheduleSound>) => void
  /** 左栏顶部的「常规 / 智能体」切换（由 SettingsPage 注入） */
  sectionSwitch?: ReactNode
  /** 用应用自己的文件页签打开外部 TSX；路径由上层转成绝对路径 */
  onOpenFile?: (rel: string, title?: string) => void
}

type Page = { view: 'list' } | { view: 'config'; providerId: string }

/* ---------- 主体 ---------- */

/**
 * 模型配置面板：两级页面。
 *
 * 一级「提供商列表」：只显示**用户已创建的**提供商 + 默认提供商/模型 + 思考程度。
 *   预设不再以「已内置的提供商」形式出现——它们只是创建时的模板。
 * 二级「配置页」：选预设（或自定义兼容格式）→ 名称 → Key → 模型列表。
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

  // 课堂页「在设计中管理」等入口通过事件切到设计分页；已打开的设置页也能收到。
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

  /** 换分页一律走它：选择跟着落盘，下次打开设置还停在这一页 */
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
    // 能力接入的跳转（PDF 的 OCR 引导等发 moji:open-caps）：直开「模型 → 能力接入」
    const onOpenCaps = () => {
      setTab('ai')
      saveTab('ai')
      setActiveSubTab('caps')
    }
    // 顶部分页三击仍保留开发者入口（原先是左栏切换器上的隐藏手势）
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
  const [appearance, setAppearanceState] = useState(loadAppearance)
  const agentNotify = useAgentNotifySettings()
  /**
   * 开发者分页的入口状态：
   * - devEntry：这次会话里对左上角「设置」三击过；
   * - devUnlocked：localStorage 里有解锁凭据（打开设置时同步读一次，免得每次都要三击）。
   * 两者任一成立就显示分页；分页自身在未解锁时先要求输入口令。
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

  /** 整条替换（换预设/兼容格式时用，旧字段要一起清掉） */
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
   * 用预设创建一家提供商：预设已内置地址，只需填 Key。
   * 同一个预设只该有一条配置（id 就是预设 id），已经建过就直接打开它——
   * 否则会出现两条同 id 的配置，改一条等于同时改两条。
   */
  const createFromPreset = (preset: ProviderPreset) => {
    const exists = draft.providers.find((p) => p.id === preset.id)
    if (exists) {
      setStatus({ kind: 'ok', msg: t('{0} 已经在列表中，已打开它的配置', preset.label) })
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
    const next = { ...appearance, ...patch }
    setAppearanceState(next)
    setAppearance(next)
  }

  const configured = draft.providers.filter(isConfigured)
  const gp = draft.providers.find((p) => p.id === draft.global.providerId) ?? configured[0] ?? draft.providers[0]
  const globalModelName = gp ? draft.global.model || modelsOf(gp)[0] || '' : ''

  return (
    <div className="settings-flat flex h-full min-h-0 w-full min-w-0 bg-paper">
      <nav className="flex w-[196px] shrink-0 flex-col gap-1 border-r border-line bg-paper-deep px-3 py-3.5 overflow-y-auto select-none">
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
        <header className="flex items-center justify-between border-b border-line px-5 py-2.5 min-h-[46px]">
          <div className="flex items-center gap-2">
            {tab === 'ai' && page.view === 'config' && (
              <button
                type="button"
                title={t('返回提供商列表')}
                onClick={() => {
                  setPage({ view: 'list' })
                  setStatus({ kind: 'idle' })
                }}
                className="flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/70 hover:text-ink"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <h2 className="text-[15px] font-semibold text-ink-strong">
              {tab === 'appearance'
                ? t('外观')
                : tab === 'doc-design'
                  ? t('设计')
                  : tab === 'reminder'
                  ? t('提醒')
                  : tab === 'notify'
                    ? t('通知')
                : tab === 'performance'
                  ? t('性能')
                : tab === 'window'
                  ? t('窗口')
                  : tab === 'storage'
                    ? t('数据存储')
                    : tab === 'migration'
                      ? t('数据迁移')
                      : tab === 'plugins'
                        ? t('插件')
                      : tab === 'update'
                      ? t('更新')
                    : tab === 'about'
                      ? t('关于')
                      : tab === 'dev'
                        ? t('开发者')
                      : page.view === 'list'
                        ? t('模型设置')
                        : t('提供商配置')}
            </h2>
          </div>

          {/* 当前 Tab 具有二级分页时，在 Header 右侧呈现横向二级定位胶囊 */}
          {(() => {
            const currentItem = tabs.find((t) => t.key === tab)
            if (!currentItem?.subTabs || currentItem.subTabs.length === 0) return null
            return (
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-line/70 bg-paper-deep/50 p-0.5">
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
                {t('默认：')}{gp ? labelOf(gp) : t('未创建')} · {globalModelName || t('未选模型')} ·{' '}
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
        ) : tab === 'reminder' ? (
          <ReminderPanel
            sound={scheduleSound ?? { preset: 'chime', volume: 0.7 }}
            onChange={onScheduleSoundChange ?? (() => {})}
          />
        ) : tab === 'notify' ? (
          <NotifyPanel settings={agentNotify} onChange={setAgentNotifySettings} onToast={onToast} />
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
