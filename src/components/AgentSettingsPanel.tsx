import { useState, type ReactNode } from 'react'
import TabButton from './TabButton'
import { BookOpen, Brain } from 'lucide-react'
import type { AgentSettings } from '../agent/settings'
import type { LearningGoal, MemoryStore } from '../learn/types'
import type { MemoryInput, MemoryPatch } from '../learn/memory'
import { MemoryTab } from './agent-settings/MemoryTab'
import { ApiDocsTab } from './agent-settings/ApiDocsTab'
import { t } from '../i18n'

/**
 * Super-mentor settings. A tab in the document area, data kept separate from global settings
 * (see agent/settings): global settings own 'model and API key', this one owns 'which
 * capabilities this Agent itself has'.
 *
 * Only three tabs remain — all **things actually used**:
 * - 'Memory': what the mentor remembers across conversations — working memory (goal-level) and
 *   long-term memory (cross-goal) (Memory).
 * - 'Execute API': the signature manual for the API set the agent can call.
 * - 'Permissions': real filesystem access whitelist and sandbox boundary authorization.
 *
 * Four tabs were removed earlier — 'chat (compression threshold) / external MCP service / tools
 * and context / developer mode': either knobs nobody configures once and never looks at again
 * (compression threshold), or whole features retired (external MCP service, context health
 * check and prefix gate), or debug switches parasitic here (developer mode) — all deleted, no
 * half-feature kept alive only in the settings page.
 */

interface Props {
  settings: AgentSettings
  hasKey: boolean
  /** 'Provider · model', showing who these settings apply to */
  model: string
  onChange: (next: AgentSettings) => void
  /** Learning goal list (used by the memory management page) */
  goals?: LearningGoal[]
  /** Memory store: long-term cross-goal + working per-goal (see learn/memory) */
  memory?: MemoryStore
  /** Current goal: default owner when creating a new working memory */
  activeGoalId?: string | null
  onMemoryCreate?: (input: MemoryInput) => void
  onMemoryUpdate?: (uuid: string, patch: MemoryPatch) => void
  onMemoryDelete?: (uuid: string) => void
  onMemoryClearWork?: (goalId: string) => void
  onToast?: (msg: string) => void
  /** The 'regular / agent' switch at the top of the left column (injected by SettingsPage) */
  sectionSwitch?: ReactNode
}

type TabKey = 'memory' | 'api-docs'

const TAB_KEY = 'moji:agent-settings:tab'

const TABS: Array<{ key: TabKey; label: string; icon: typeof Brain }> = [
  { key: 'memory', label: 'Memory manager', icon: Brain },
  { key: 'api-docs', label: 'Execute API', icon: BookOpen },
]

/** The heading line on each page (the body goes into finer detail per page) */
const TITLE: Record<TabKey, string> = {
  memory: 'Tutor memory (Memory)',
  'api-docs': 'Execute API Docs',
}

const savedTab = (): TabKey => {
  try {
    const v = localStorage.getItem(TAB_KEY)
    // Older versions stored now-deleted tabs (chat / serve / tools / dev): fall back to memory if unrecognized
    if (v === 'memory' || v === 'api-docs') return v
  } catch {
    // Fall back to the first page when localStorage is unavailable
  }
  return 'memory'
}

const rememberTab = (key: TabKey): void => {
  try {
    localStorage.setItem(TAB_KEY, key)
  } catch {
    // Ignore the error
  }
}

export default function AgentSettingsPanel({
  hasKey,
  model,
  goals = [],
  memory = { personal: {} },
  activeGoalId = null,
  onMemoryCreate = () => {},
  onMemoryUpdate = () => {},
  onMemoryDelete = () => {},
  onMemoryClearWork = () => {},
  onToast = () => {},
  sectionSwitch,
}: Props) {
  const [tab, setTab] = useState<TabKey>(savedTab)

  const select = (key: TabKey): void => {
    setTab(key)
    rememberTab(key)
  }

  /** Memory tab badge: each Agent entity's long-term and working memory */
  const totalMemoryCount = Object.values(memory.personal ?? {}).reduce(
    (acc, p) =>
      acc + (p.long?.length ?? 0) + Object.values(p.work ?? {}).reduce((n, items) => n + items.length, 0),
    0,
  )

  return (
    <div className="settings-flat flex h-full min-h-0 w-full min-w-0 bg-paper">
      {/* Left navigation bar */}
      <nav className="flex w-[196px] shrink-0 flex-col gap-1 border-r border-line bg-paper-deep px-3 py-3.5 overflow-y-auto select-none">
        {sectionSwitch ? <div className="mb-1.5 shrink-0">{sectionSwitch}</div> : null}
        {/* Tab nav item */}
        <div className="flex flex-col gap-1 pt-1">
          {TABS.map((tb) => {
            let badgeText: string | number | undefined
            if (tb.key === 'memory' && totalMemoryCount > 0) badgeText = totalMemoryCount

            return (
              <TabButton
                key={tb.key}
                icon={tb.icon}
                label={t(tb.label)}
                active={tab === tb.key}
                onClick={() => select(tb.key)}
                badge={
                  badgeText !== undefined ? (
                    <span
                      className={`rounded-full px-1.5 py-px text-[10px] font-medium ${
                        tab === tb.key
                          ? 'bg-seal/15 text-seal-deep font-semibold'
                          : 'bg-line/60 text-ink-faint'
                      }`}
                    >
                      {badgeText}
                    </span>
                  ) : undefined
                }
              />
            )
          })}
        </div>

        {/* Bottom current-active-model mini card */}
        <div className="mt-auto border-t border-line/60 pt-3">
          <div className="rounded-xl border border-line bg-card/60 p-2.5 shadow-2xs">
            <div className="flex items-center gap-1.5 text-[10px] font-medium text-ink-faint">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <span>{t('Active model')}</span>
            </div>
            <div className="mt-1 truncate text-[11.5px] font-semibold text-ink-strong" title={model || t('No model selected')}>
              {model || t('Model not configured')}
            </div>
            <p className="mt-0.5 text-[9.5px] text-ink-faint line-clamp-1">
              {hasKey ? t('API Key ready') : t('Configure Key in global settings')}
            </p>
          </div>
        </div>
      </nav>

      {/* Right content display area */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Header title and auto-save state */}
        <header className="flex shrink-0 items-center justify-between border-b border-line px-6 py-3.5 bg-paper">
          <div>
            <h2 className="text-[15px] font-bold text-ink-strong">{t(TITLE[tab])}</h2>
          </div>
        </header>

        {/* Content view routing */}
        <div className={`settings-page-body ${tab === 'api-docs' ? 'flex-1 min-h-0 overflow-hidden' : 'flex-1 min-h-0 overflow-y-auto'}`}>
          {tab === 'memory' ? (
            <MemoryTab
              goals={goals}
              memory={memory}
              activeGoalId={activeGoalId}
              onCreate={onMemoryCreate}
              onUpdate={onMemoryUpdate}
              onDelete={onMemoryDelete}
              onClearWork={onMemoryClearWork}
              onToast={onToast}
            />
          ) : tab === 'api-docs' ? (
            <ApiDocsTab />
          ) : null}
        </div>
      </div>
    </div>
  )
}
