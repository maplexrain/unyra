/**
 * Agent list sidebar: the roster of team roles (mentor / dispatcher / exam writer /
 * designer / researcher / maintainer). Two variants:
 * - side (default): left vertical rail, role roster on top; the work-context list
 *   moved to the bottom of the agent conversation list, so below the roster only
 *   the mentor's goal picker stays. The rail can collapse wholesale into a 48px
 *   track (locked unexpendable when forceCollapsed);
 * - top: a top horizontal bar switched to by AgentSlot when the container width <
 *   800 — role buttons in a row, current role's recent summary on the right, no
 *   collapse semantics (the row layout itself is the collapsed form).
 *
 * Role labels / fallback icons / palette live in agentRoster.ts's registry; name and
 * avatar come from each profile (agent independent settings). Each role-layer agent
 * has one conversation; what actually gets dispatched and needs to be seen is work,
 * shown at the bottom of the matching agent's conversation list. The settings entry
 * is on the roster card's **avatar**: clicking the avatar opens this role's
 * standalone settings (AgentSettingsView).
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Bot,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  Plus,
  Settings2,
} from 'lucide-react'
import { DEFAULT_AGENT_NAME, resetAgentProfile, updateAgentProfile } from '../../../agent/agentProfile'
import {
  createExternalAgent,
  deleteExternalAgent,
  getExternalAgents,
  subscribeExternalAgents,
} from '../../../agent/externalAgentStore'
import type { LearningGoal } from '../../../learn/types'
import { t, useLocale } from '../../../i18n'
import ConfirmDialog from '../../ConfirmDialog'
import { AgentAvatarGlyph } from './AgentAvatarGlyph'
import { GroupAvatarStack, type GroupAvatarAgent } from './GroupAvatarStack'
import { AgentContextMenu } from './AgentContextMenu'
import {
  isPinLocked,
  loadPinnedAgents,
  sortAgentsByPinAndOrder,
  toggleAgentPin,
} from './agentPinning'
import { AGENT_ROSTER_META, AGENT_ROSTER_ORDER, type AgentVoiceStats } from './agentRoster'
import {
  formatConversationTime,
  type AgentTeamMode,
} from './conversationList'

const LEFT_COLLAPSED_KEY = 'moji:agent-team:left-collapsed'

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(LEFT_COLLAPSED_KEY) === 'true'
  } catch {
    return false
  }
}

export interface AgentRosterSidebarProps {
  mode: AgentTeamMode
  onSelectMode: (mode: AgentTeamMode) => void
  activeGoalTitle: string | null
  /** Each voice's recent activity (run slot / form / preview / time / unread count), key = voice id */
  voiceStats: Record<string, AgentVoiceStats>
  /** Force collapsed and disable the expand button when container width < 800 (not written to global persistence) */
  forceCollapsed?: boolean
  /** Whether to persist the manual collapse state to localStorage; set false for temporary hosts such as the delivery bar, to avoid disturbing the original tabs */
  persistCollapsed?: boolean
  /** Variant: side = left vertical rail (default); top = top horizontal bar at narrow width (container <800) */
  variant?: 'side' | 'top'
  /* ---------- Roster bottom: mentor goal picker (the work list moved to the right status panel of the thinking page) ---------- */
  /** The mentor voice's scoped goal */
  activeGoalId?: string | null
  /** Goal not switchable in a pinned-goal tab */
  goalLocked?: boolean
  goals?: LearningGoal[]
  goalTitleOf?: (goalId: string) => string
  onSelectGoal?: (goalId: string) => void
  /** Open a voice's **own** settings tab (entry on the roster card avatar and header gear, see AgentSettingsView) */
  onOpenSettings?: (agentId: AgentTeamMode) => void
  /** Open **global** agent settings (the 'Global agents' section of the settings tab: cross-agent permissions, prompt file library) */
  onOpenGlobalSettings?: () => void
  /** Light hint on the roster (create external agent etc.) */
  onToast?: (msg: string) => void
  /** Each voice's custom display name (identity set in the agent's independent settings); empty string = default name */
  agentNames?: Partial<Record<AgentTeamMode, string>>
  /** Each voice's avatar id (AGENT_AVATARS catalog); missing = default voice icon */
  agentAvatars?: Partial<Record<AgentTeamMode, string>>
  /** Each voice's bio (profile.bio); empty = registry's duty line */
  agentBios?: Partial<Record<AgentTeamMode, string>>
  /** The extra fixed 'group chat' entry in the roster: group chat has only a conversation list, channel group */
  groupActive?: boolean
  groupName?: string
  /** Group avatar card members (first three stacked) */
  groupAgents?: readonly GroupAvatarAgent[]
  /** Group chat rename; empty string = restore default 'Group Chat' */
  onRenameGroup?: (name: string) => void
  groupPreview?: string
  onOpenGroup?: () => void
  /** External agent deletion done: the upper layer closes its settings state and switches back to the voice if needed */
  onDeletedAgent?: (agentId: AgentTeamMode) => void
}

export function AgentRosterSidebar({
  mode,
  onSelectMode,
  activeGoalTitle,
  voiceStats,
  forceCollapsed = false,
  persistCollapsed = true,
  variant = 'side',
  activeGoalId,
  goalLocked,
  goals,
  goalTitleOf,
  onSelectGoal,
  onOpenSettings,
  onOpenGlobalSettings,
  onToast,
  agentNames,
  agentAvatars,
  agentBios,
  groupActive = false,
  groupName,
  groupAgents,
  onRenameGroup,
  groupPreview,
  onOpenGroup,
  onDeletedAgent,
}: AgentRosterSidebarProps) {
  const locale = useLocale()
  const externalAgents = useSyncExternalStore(subscribeExternalAgents, getExternalAgents, getExternalAgents)
  const [collapsed, setCollapsed] = useState<boolean>(() => (persistCollapsed ? readCollapsed() : false))
  const [pinnedAgents, setPinnedAgents] = useState<Set<AgentTeamMode>>(() => loadPinnedAgents())
  const [contextMenu, setContextMenu] = useState<{ agentId: AgentTeamMode; x: number; y: number } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{ id: AgentTeamMode; name: string } | null>(null)
  const [listMenu, setListMenu] = useState<{ x: number; y: number } | null>(null)
  const [createBusy, setCreateBusy] = useState(false)
  /** React state takes another render round to take effect; within the same click / rapid clicks, a ref blocks re-entry first */
  const createBusyRef = useRef(false)
  const [renamingGroup, setRenamingGroup] = useState(false)
  const [groupDraft, setGroupDraft] = useState('')
  const displayGroupName = groupName?.trim() || t('Group')
  const startRenameGroup = () => {
    if (!onRenameGroup) return
    setGroupDraft(groupName?.trim() || '')
    setRenamingGroup(true)
  }
  const commitGroupName = (name: string) => {
    onRenameGroup?.(name)
    setRenamingGroup(false)
  }

  /** Right-click empty list area → create new agent: catalog + default profile land together, then go straight into its settings page */
  const createAgent = async (): Promise<void> => {
    if (createBusyRef.current) return
    createBusyRef.current = true
    setCreateBusy(true)
    setListMenu(null)
    try {
      const created = await createExternalAgent(t('New agent'))
      if (!created) {
        onToast?.(t('Failed to create external agent; try again'))
        return
      }
      updateAgentProfile(created.id, {
        name: created.name,
        external: true,
      })
      onToast?.(t('Created external agent "{0}"', created.name))
      onSelectMode(created.id as unknown as AgentTeamMode)
      onOpenSettings?.(created.id as unknown as AgentTeamMode)
    } finally {
      createBusyRef.current = false
      setCreateBusy(false)
    }
  }

  /** Delete an external agent: clear catalog and profile together, then notify the upper layer to exit its settings state */
  const confirmDeleteAgent = async (): Promise<void> => {
    if (!deleteTarget) return
    const target = deleteTarget
    setDeleteTarget(null)
    const ok = await deleteExternalAgent(target.id as string)
    if (!ok) {
      onToast?.(t('Failed to delete external agent; try again'))
      return
    }
    resetAgentProfile(target.id as string)
    onToast?.(t('Deleted external agent "{0}"', target.name))
    onDeletedAgent?.(target.id)
  }

  const toggleCollapsed = (next: boolean) => {
    setCollapsed(next)
    if (!persistCollapsed) return
    try {
      localStorage.setItem(LEFT_COLLAPSED_KEY, next ? 'true' : 'false')
    } catch {
      // ignore storage errors
    }
  }

  const statsOf = useCallback(
    (id: AgentTeamMode): AgentVoiceStats => voiceStats[id] ?? { running: false, hasAsk: false },
    [voiceStats],
  )

  const agents = useMemo(() => {
    const raw = AGENT_ROSTER_ORDER.map((id) => {
      const meta = AGENT_ROSTER_META[id]
      const st = statsOf(id)
      const bio = agentBios?.[id]?.trim()
      // If the user wrote a bio, show it first; the mentor falls back to the current goal, other voices to the registry's one-line duty
      const idleSubtitle = bio || (id === 'tutor' ? activeGoalTitle || t(meta.blurb) : t(meta.blurb))
      const activityText = st.activity?.text?.trim()
      return {
        id,
        label: agentNames?.[id]?.trim() || t(DEFAULT_AGENT_NAME[id]),
        subtitle: st.hasAsk
          ? t('Waiting for confirmation')
          : activityText || (st.running ? t('Running…') : st.preview || idleSubtitle),
        timeLabel: formatConversationTime(st.activity?.at ?? st.lastTime ?? 0),
        count: st.count,
        unread: Math.max(0, st.unread ?? 0),
        avatarId: agentAvatars?.[id],
        fallbackIcon: meta.fallbackIcon,
        avatarClass: meta.avatarClass,
        ringClass: meta.ringClass,
        nameClass: meta.nameClass,
        running: st.running,
        hasAsk: st.hasAsk,
      }
    })
    // External agents: same roster chain, appended dynamically per agent.json in the user data directory; base and built-in tutor share the same surface
    const baseMeta = AGENT_ROSTER_META.tutor
    for (const agent of externalAgents) {
      const id = agent.id as unknown as AgentTeamMode
      if (AGENT_ROSTER_ORDER.includes(id)) continue
      const st = statsOf(id)
      const activityText = st.activity?.text?.trim()
      raw.push({
        id,
        label: agentNames?.[id]?.trim() || agent.name,
        subtitle: st.hasAsk
          ? t('Waiting for confirmation')
          : activityText || (st.running ? t('Running…') : st.preview || agent.bio || t('External agent')),
        timeLabel: formatConversationTime(st.activity?.at ?? st.lastTime ?? 0),
        count: st.count,
        unread: Math.max(0, st.unread ?? 0),
        avatarId: agentAvatars?.[id],
        fallbackIcon: Bot,
        avatarClass: baseMeta.avatarClass,
        ringClass: baseMeta.ringClass,
        nameClass: baseMeta.nameClass,
        running: st.running,
        hasAsk: st.hasAsk,
      })
    }
    return sortAgentsByPinAndOrder(raw, pinnedAgents)
  }, [activeGoalTitle, agentAvatars, agentNames, agentBios, pinnedAgents, statsOf, externalAgents, locale])

  /**
   * In top-bar variant no goal switch is shown; the sidebar bottom keeps a compact
   * goal picker: the work-context list moved to the bottom of the agent conversation
   * list (see AgentPanel/useMessageList), and no work list hangs below the roster
   * anymore, but the mentor's goal scope still needs an entry.
   */
  const goalPicker =
    mode === 'tutor' && !goalLocked && (goals?.length ?? 0) > 1 && onSelectGoal ? (
      <select
        aria-label={t('Select learning goal')}
        value={activeGoalId ?? ''}
        onChange={(e) => {
          if (e.target.value) onSelectGoal(e.target.value)
        }}
        className="w-full truncate rounded-lg border border-line/70 bg-card/60 px-1.5 py-1 text-[11px] text-ink-soft outline-none transition hover:border-line-strong focus:border-seal/60"
      >
        {!activeGoalId && <option value="">{t('Choose a learning goal')}</option>}
        {(goals ?? []).map((g) => (
          <option key={g.id} value={g.id}>
            {goalTitleOf?.(g.id) ?? g.id}
          </option>
        ))}
      </select>
    ) : null

  const effectiveCollapsed = Boolean(forceCollapsed || collapsed)
  const topBarRef = useRef<HTMLElement | null>(null)

  const listMenuEl = listMenu ? (
    <>
      <button
        type="button"
        aria-label={t('Close menu')}
        className="fixed inset-0 z-[79] cursor-default bg-transparent"
        onClick={() => setListMenu(null)}
        onContextMenu={(e) => {
          e.preventDefault()
          setListMenu(null)
        }}
      />
      <div
        data-agent-list-menu
        style={{ left: listMenu.x, top: listMenu.y }}
        className="fixed z-[80] w-52 overflow-hidden rounded-xl border border-line/80 bg-paper py-1 shadow-xl"
      >
        <button
          type="button"
          disabled={createBusy}
          onClick={() => void createAgent()}
          className="flex w-full items-start gap-2 px-3 py-2 text-left transition hover:bg-line/35 disabled:opacity-50"
        >
          <Plus size={14} className="mt-0.5 shrink-0 text-ink-soft" />
          <span className="min-w-0">
            <span className="block text-[12px] font-medium text-ink-strong">
              {createBusy ? t('Creating…') : t('Create new agent')}
            </span>
            <span className="mt-0.5 block text-[10.5px] leading-snug text-ink-faint">
              {t('External agent stored with user data; shares base prompts and built-in APIs with built-in agents')}
            </span>
          </span>
        </button>
        <button
          type="button"
          disabled
          title={t('Not implemented yet')}
          className="flex w-full items-start gap-2 px-3 py-2 text-left opacity-45"
        >
          <Download size={14} className="mt-0.5 shrink-0 text-ink-soft" />
          <span className="min-w-0">
            <span className="block text-[12px] font-medium text-ink-strong">{t('Import agent')}</span>
            <span className="mt-0.5 block text-[10.5px] leading-snug text-ink-faint">{t('Not implemented yet')}</span>
          </span>
        </button>
      </div>
    </>
  ) : null

  // The top bar shows no scrollbar: vertical wheel becomes horizontal scroll within the bar; trackpad horizontal gestures stay as-is.
  // wheel needs non-passive to preventDefault; React's synthetic events do not guarantee that, so a native listener is mounted.
  useEffect(() => {
    if (variant !== 'top') return
    const el = topBarRef.current
    if (!el) return
    const onWheel = (ev: WheelEvent) => {
      if (ev.ctrlKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return
      ev.preventDefault()
      el.scrollLeft += ev.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [variant])

  // Top-bar variant (switched at container width < 800): row of voice buttons + current voice's recent activity.
  // No collapse semantics — the row itself is the collapsed form (data-roster-top for styles and tests to identify).
  if (variant === 'top') {
    const activeAgent = agents.find((item) => item.id === mode) ?? agents[0]!
    return (
      <aside
        ref={topBarRef}
        aria-label={t('Agent roster')}
        data-roster-top="true"
        onContextMenu={(e) => {
          e.preventDefault()
          setListMenu({ x: e.clientX, y: e.clientY })
        }}
        className="moji-scroll-x flex h-10 shrink-0 items-center gap-1.5 overflow-x-auto overscroll-x-contain border-b border-line/70 bg-paper/65 px-2"
      >
        <span className="shrink-0 pr-0.5 text-[11px] font-semibold tracking-wide text-ink-soft">
          {t('Agent roster')}
        </span>
        {onOpenGroup ? (
          <button
            type="button"
            data-agent-group-top="true"
            aria-pressed={groupActive}
            title={displayGroupName}
            onClick={onOpenGroup}
            className={
              'flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] transition ' +
              (groupActive
                ? 'border-line-strong bg-card text-ink-strong shadow-xs'
                : 'border-transparent text-ink-soft hover:bg-line/45 hover:text-ink')
            }
          >
            <GroupAvatarStack agents={groupAgents ?? []} size={22} />
            <span className="font-medium">{displayGroupName}</span>
          </button>
        ) : null}
        <div role="tablist" className="flex shrink-0 items-center gap-1">
          {agents.map((item) => {
            const active = !groupActive && mode === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                title={`${item.label} · ${item.subtitle}`}
                onClick={() => onSelectMode(item.id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setContextMenu({ agentId: item.id, x: e.clientX, y: e.clientY })
                }}
                className={
                  'relative flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] transition ' +
                  (active
                    ? 'border-line-strong bg-card text-ink-strong shadow-xs'
                    : 'border-transparent text-ink-soft hover:bg-line/45 hover:text-ink')
                }
              >
                <span className="relative inline-flex shrink-0">
                  <AgentAvatarGlyph
                    avatarId={item.avatarId}
                    fallback={item.fallbackIcon}
                    size={13}
                    imgSize={18}
                    imgClassName="h-[18px] w-[18px] rounded-md"
                  />
                  {item.unread > 0 ? (
                    <span
                      aria-label={t('Has unread messages')}
                      data-agent-unread={item.id}
                      className="pointer-events-none absolute -right-1 -top-1 z-20 h-1.5 w-1.5 rounded-full bg-rose-500 ring-1 ring-paper"
                    />
                  ) : null}
                </span>
                <span className={'font-medium ' + item.nameClass}>{item.label}</span>
                {item.hasAsk ? (
                  <span aria-hidden="true" className="absolute right-0.5 top-0.5 h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
                ) : item.running ? (
                  <span aria-hidden="true" className="absolute right-0.5 top-0.5 h-1.5 w-1.5 animate-pulse rounded-full bg-seal" />
                ) : null}
              </button>
            )
          })}
        </div>
        {onOpenGlobalSettings && (
          <button
            type="button"
            data-agent-global-settings
            aria-label={t('Global agent settings')}
            title={t('Global agent settings')}
            onClick={onOpenGlobalSettings}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-faint transition hover:bg-line/45 hover:text-ink"
          >
            <Settings2 size={14} />
          </button>
        )}
        {onOpenSettings && (
          <button
            type="button"
            data-agent-settings={mode}
            aria-label={t('This agent\'s settings')}
            title={t('This agent\'s settings')}
            onClick={() => onOpenSettings(mode)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-faint transition hover:bg-line/45 hover:text-ink"
          >
            <Settings2 size={14} />
          </button>
        )}
        {/* Current voice's recent activity: preview and unread count, truncated inline (the info slot under narrow widths) */}
        <span className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1.5">
          <span
            title={groupActive ? groupPreview : activeAgent.subtitle}
            className={
              'min-w-0 truncate text-[11px] ' +
              (groupActive
                ? 'font-medium text-ink-strong'
                : activeAgent.hasAsk
                  ? 'font-medium text-amber-500'
                  : activeAgent.running
                    ? 'font-medium text-seal'
                    : 'text-ink-faint')
            }
          >
            {groupActive ? groupPreview ?? '' : activeAgent.subtitle}
          </span>
          {!groupActive && typeof activeAgent.count === 'number' && activeAgent.count > 0 && (
            <span className="shrink-0 rounded-full bg-line/65 px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums leading-none text-ink-faint">
              {activeAgent.count}
            </span>
          )}
        </span>
        {listMenuEl}
      </aside>
    )
  }

  return (
    <aside
      aria-label={t('Agent roster')}
      data-roster-collapsed={effectiveCollapsed ? 'true' : undefined}
      data-roster-locked={effectiveCollapsed && forceCollapsed ? 'true' : undefined}
      onContextMenu={(e) => {
        e.preventDefault()
        setListMenu({ x: e.clientX, y: e.clientY })
      }}
      className={
        'flex h-full shrink-0 flex-col overflow-hidden border-r border-line/70 bg-paper/65 transition-[width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ' +
        (effectiveCollapsed ? 'w-12 items-center py-2.5 gap-2' : 'w-[clamp(232px,24vw,300px)]')
      }
    >
      {effectiveCollapsed ? (
        <>
          <button
            type="button"
            disabled={forceCollapsed}
            onClick={() => {
              if (!forceCollapsed) toggleCollapsed(false)
            }}
            title={forceCollapsed ? t('Roster stays collapsed below 800px width') : t('Expand agent list')}
            aria-label={t('Expand agent list')}
            className={
              'flex h-8 w-8 items-center justify-center rounded-lg transition ' +
              (forceCollapsed
                ? 'cursor-not-allowed text-ink-faint/45 opacity-45'
                : 'text-ink-soft hover:bg-line/50 hover:text-ink')
            }
          >
            <PanelLeftOpen size={15} />
          </button>

          <span aria-hidden="true" className="w-6 border-t border-line/60" />

          {onOpenGlobalSettings ? (
            <button
              type="button"
              onClick={onOpenGlobalSettings}
              title={t('Global agent settings')}
              aria-label={t('Global agent settings')}
              data-agent-global-settings
              className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft transition hover:bg-line/50 hover:text-ink"
            >
              <Settings2 size={15} />
            </button>
          ) : null}

          <div className="flex flex-col items-center gap-1.5" role="tablist" aria-orientation="vertical">
            {onOpenGroup ? (
              <button
                type="button"
                data-agent-group-collapsed="true"
                aria-pressed={groupActive}
                title={displayGroupName}
                onClick={onOpenGroup}
                className={
                  'flex h-10 w-10 items-center justify-center rounded-full border transition ' +
                  (groupActive
                    ? 'border-line-strong bg-card text-ink-strong shadow-xs'
                    : 'border-transparent text-ink-soft hover:bg-line/45 hover:text-ink')
                }
              >
                <GroupAvatarStack agents={groupAgents ?? []} size={30} />
              </button>
            ) : null}
            {agents.map((item) => {
              const active = !groupActive && mode === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  title={`${item.label} · ${item.subtitle}`}
                  onClick={() => onSelectMode(item.id)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setContextMenu({ agentId: item.id, x: e.clientX, y: e.clientY })
                  }}
                  className={
                    'relative flex h-10 w-10 items-center justify-center rounded-full border transition ' +
                    (active
                      ? 'border-line-strong bg-card text-ink-strong shadow-xs'
                      : 'border-transparent text-ink-soft hover:bg-line/45 hover:text-ink')
                  }
                >
                  <AgentAvatarGlyph
                    avatarId={item.avatarId}
                    fallback={item.fallbackIcon}
                    size={18}
                    imgSize={40}
                    imgClassName="h-10 w-10 rounded-full"
                  />
                  {item.unread > 0 ? (
                    <span
                      aria-label={t('Has unread messages')}
                      data-agent-unread={item.id}
                      className="pointer-events-none absolute -right-0.5 -top-0.5 z-20 h-1.5 w-1.5 rounded-full bg-rose-500 ring-1 ring-paper"
                    />
                  ) : null}
                  {item.hasAsk ? (
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-0.5 -right-0.5 z-20 h-2 w-2 animate-pulse rounded-full bg-amber-500"
                    />
                  ) : item.running ? (
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-0.5 -right-0.5 z-20 h-2 w-2 animate-pulse rounded-full bg-seal"
                    />
                  ) : null}
                </button>
              )
            })}
          </div>
        </>
      ) : (
        <div className="flex h-full w-full min-w-0 flex-col">
      <header className="flex shrink-0 items-center justify-between border-b border-line/50 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-semibold tracking-wide text-ink-soft">
            {t('Agent roster')}
          </span>
          <span className="rounded-full bg-line/60 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-ink-faint">
            {agents.length}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          {onOpenGlobalSettings ? (
            <button
              type="button"
              onClick={onOpenGlobalSettings}
              title={t('Global agent settings')}
              aria-label={t('Global agent settings')}
              data-agent-global-settings
              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
            >
              <Settings2 size={14} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => toggleCollapsed(true)}
            title={t('Collapse agent list')}
            aria-label={t('Collapse agent list')}
            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
          >
            <PanelLeftClose size={14} />
          </button>
        </div>
      </header>

      {/* Voice roster: only roster cards live here; each voice's working context hangs at the bottom of the conversation list */}
      <div
        role="tablist"
        aria-orientation="vertical"
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2 pb-1"
      >
        {onOpenGroup ? (
          <div
            data-agent-group="true"
            aria-current={groupActive ? 'true' : undefined}
            role="button"
            tabIndex={0}
            onClick={onOpenGroup}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onOpenGroup()
              }
            }}
            className={
              'group flex w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-2xl border px-2 py-1.5 text-left transition ' +
              (groupActive
                ? 'border-line-strong/85 bg-card text-ink-strong shadow-xs'
                : 'border-transparent text-ink-soft hover:border-line/60 hover:bg-card/55 hover:text-ink')
            }
          >
            <GroupAvatarStack agents={groupAgents ?? []} size={60} />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1">
                {renamingGroup ? (
                  <input
                    autoFocus
                    value={groupDraft}
                    maxLength={40}
                    aria-label={t('Group chat name')}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setGroupDraft(e.target.value)}
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={() => commitGroupName(groupDraft)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        commitGroupName(groupDraft)
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        commitGroupName(groupName?.trim() || '')
                      }
                    }}
                    className="min-w-0 flex-1 rounded-md border border-seal/40 bg-card px-1.5 py-0.5 text-[13px] font-semibold text-ink-strong outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onDoubleClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      startRenameGroup()
                    }}
                    className="min-w-0 flex-1 truncate text-left text-[13px] font-semibold text-ink-strong"
                    title={t('Double-click to rename group chat')}
                  >
                    {displayGroupName}
                  </button>
                )}
                {onRenameGroup && !renamingGroup ? (
                  <button
                    type="button"
                    aria-label={t('Rename group chat')}
                    title={t('Rename group chat')}
                    onClick={(e) => {
                      e.stopPropagation()
                      startRenameGroup()
                    }}
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-faint opacity-0 transition hover:bg-line/50 hover:text-ink group-hover:opacity-100"
                  >
                    <Pencil size={11} />
                  </button>
                ) : null}
              </div>
              {groupPreview ? (
                <div className="mt-0.5 truncate text-[11px] text-ink-faint">{groupPreview}</div>
              ) : null}
            </div>
          </div>
        ) : null}
        {agents.map((item) => {
          const active = !groupActive && mode === item.id
          return (
            <div
              key={item.id}
              className="shrink-0"
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setContextMenu({ agentId: item.id, x: e.clientX, y: e.clientY })
              }}
            >
              <div
                role="tab"
                aria-selected={active}
                tabIndex={0}
                onClick={() => onSelectMode(item.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelectMode(item.id)
                  }
                }}
                className={
                  'group relative flex w-full cursor-pointer items-center gap-2.5 rounded-2xl border px-2 py-1.5 transition ' +
                  (item.running ? 'moji-agent-live ' : '') +
                  (active
                    ? 'border-line-strong/85 bg-card text-ink-strong shadow-xs'
                    : 'border-transparent text-ink-soft hover:border-line/60 hover:bg-card/55 hover:text-ink')
                }
              >
                {/* Avatar is the settings entry: clicking it opens this agent's own settings bubble in the message list (separate data from the 'global agents' tab in the settings page) */}
                {onOpenSettings ? (
                  <button
                    type="button"
                    data-agent-avatar={item.id}
                    aria-label={t('This agent\'s settings')}
                    title={t('This agent\'s settings')}
                    onClick={(e) => {
                      e.stopPropagation()
                      onOpenSettings(item.id)
                    }}
                    className={
                      'relative flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-full border transition hover:ring-2 hover:ring-seal/35 ' +
                      item.avatarClass
                    }
                  >
                    <AgentAvatarGlyph
                      avatarId={item.avatarId}
                      fallback={item.fallbackIcon}
                      size={24}
                      imgSize={60}
                      imgClassName="h-[60px] w-[60px] rounded-full"
                    />
                    {item.unread > 0 ? (
                      <span
                        aria-label={t('Has unread messages')}
                        data-agent-unread={item.id}
                        className="pointer-events-none absolute -right-0.5 -top-0.5 z-20 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-paper"
                      />
                    ) : null}
                    <span
                      aria-hidden="true"
                      className={
                        'absolute -bottom-0.5 -right-0.5 z-20 h-2.5 w-2.5 rounded-full ring-2 ring-paper transition ' +
                        (item.hasAsk
                          ? 'animate-pulse bg-amber-500'
                          : item.running
                            ? 'animate-pulse bg-seal'
                            : 'bg-emerald-500')
                      }
                    />
                  </button>
                ) : (
                  <span
                    className={
                      'relative flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-full border ' +
                      item.avatarClass
                    }
                  >
                    <AgentAvatarGlyph
                      avatarId={item.avatarId}
                      fallback={item.fallbackIcon}
                      size={24}
                      imgSize={60}
                      imgClassName="h-[60px] w-[60px] rounded-full"
                    />
                    {item.unread > 0 ? (
                      <span
                        aria-label={t('Has unread messages')}
                        data-agent-unread={item.id}
                        className="pointer-events-none absolute -right-0.5 -top-0.5 z-20 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-paper"
                      />
                    ) : null}
                    <span
                      aria-hidden="true"
                      className={
                        'absolute -bottom-0.5 -right-0.5 z-20 h-2.5 w-2.5 rounded-full ring-2 ring-paper transition ' +
                        (item.hasAsk
                          ? 'animate-pulse bg-amber-500'
                          : item.running
                            ? 'animate-pulse bg-seal'
                            : 'bg-emerald-500')
                      }
                    />
                  </span>
                )}
                <div className="flex min-w-0 flex-1 items-center gap-3 text-left">
              {/* Contact info: name, role tag, last time and message preview */}
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-1.5">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className={'truncate text-[13px] font-semibold ' + item.nameClass}>
                      {item.label}
                    </span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    {pinnedAgents.has(item.id) && (
                      <span
                        title={t('Pinned')}
                        className="text-seal/80 shrink-0"
                      >
                        <Pin size={10} className="fill-seal/20 -rotate-45" />
                      </span>
                    )}
                    {item.timeLabel && (
                      <span className="text-[10px] tabular-nums text-ink-faint">
                        {item.timeLabel}
                      </span>
                    )}
                  </span>
                </span>

                <span className="mt-0.5 flex items-center justify-between gap-1.5">
                  <span
                    title={item.subtitle}
                    className={
                      'min-w-0 truncate text-[11px] leading-snug ' +
                      (item.hasAsk
                        ? 'font-medium text-amber-500'
                        : item.running
                          ? 'font-medium text-seal'
                          : 'text-ink-faint')
                    }
                  >
                    {item.subtitle}
                  </span>
                  {typeof item.count === 'number' && item.count > 0 && (
                    <span className="shrink-0 rounded-full bg-line/65 px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums leading-none text-ink-faint">
                      {item.count}
                    </span>
                  )}
                </span>
                </span>
                </div>
              </div>
            </div>
          )
        })}
      </div>
      {goalPicker ? <div className="shrink-0 border-t border-line/50 p-2.5">{goalPicker}</div> : null}
        </div>
      )}
      {/* Agent card context menu */}
      <AgentContextMenu
        menu={contextMenu}
        isPinned={contextMenu ? pinnedAgents.has(contextMenu.agentId) : false}
        isLocked={contextMenu ? isPinLocked(contextMenu.agentId) : false}
        onTogglePin={(agentId) => setPinnedAgents((prev) => toggleAgentPin(prev, agentId))}
        onOpenSettings={onOpenSettings}
        canDelete={Boolean(contextMenu && externalAgents.some((agent) => agent.id === contextMenu.agentId))}
        onDelete={(agentId) => {
          const found = externalAgents.find((agent) => agent.id === agentId)
          setDeleteTarget({ id: agentId, name: found?.name || t('External agent') })
        }}
        onClose={() => setContextMenu(null)}
      />
      {deleteTarget && (
        <ConfirmDialog
          title={t('Delete external agent')}
          message={t(
            'Delete "{0}"?\nIts agent.json, prompts/, and assets/ will be removed permanently.',
            deleteTarget.name,
          )}
          confirmLabel={t('Delete')}
          onConfirm={() => void confirmDeleteAgent()}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
      {listMenuEl}
    </aside>
  )
}
