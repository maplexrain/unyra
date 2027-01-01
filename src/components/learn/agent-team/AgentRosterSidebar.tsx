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
  FolderPlus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings2,
} from 'lucide-react'
import { DEFAULT_AGENT_NAME } from '../../../agent/agentProfile'
import {
  createExternalAgent,
  deleteExternalAgent,
  getExternalAgents,
  subscribeExternalAgents,
} from '../../../agent/externalAgentStore'
import type { LearningGoal } from '../../../learn/types'
import { purgeExternalAgentData } from '../../../learn/externalAgentCleanup'
import { t, useLocale } from '../../../i18n'
import ConfirmDialog from '../../ConfirmDialog'
import { AgentAvatarGlyph } from './AgentAvatarGlyph'
import type { GroupAvatarAgent } from './GroupAvatarStack'
import { RosterGroupEntries } from './RosterGroupEntries'
import { RosterSideSections } from './RosterSideSections'
import { AgentGroupDialog } from './AgentGroupDialog'
import { AgentGroupContextMenu, type AgentGroupMenuState } from './AgentGroupContextMenu'
import {
  DEFAULT_AGENT_GROUP_ID,
  addAgentGroup,
  assignAgentToGroup,
  customGroupOfAgent,
  loadAgentGrouping,
  removeAgentGroup,
  renameAgentGroup,
  saveAgentGrouping,
  type AgentGroupingState,
} from './agentGrouping'
import { CreateGoalGlyph, CreateGroupGlyph } from './GroupChatGlyphs'
import type { RosterGroupChat } from './rosterGroupTypes'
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
  /** Global group chats shown alongside the agents; the list stays the same across goal switches */
  groups?: readonly RosterGroupChat[]
  /** Group avatar card members (first three stacked) */
  groupAgents?: readonly GroupAvatarAgent[]
  /** Open one group chat; goal-bound groups also switch the active goal */
  onOpenGroupChat?: (groupId: string) => void
  /** Open one group chat and pop its settings drawer (clicking the group avatar) */
  onOpenGroupSettings?: (groupId: string) => void
  /** Delete one group chat (confirmed in the roster menu); goal-bound groups also delete their goal */
  onDeleteGroupChat?: (groupId: string) => void
  /** External agent deletion done: the upper layer closes its settings state and switches back to the voice if needed */
  onDeletedAgent?: (agentId: AgentTeamMode) => void
  /** Create a new learning goal (and its bound group chat) from the roster header */
  onCreateGoal?: () => void
  /** Create a new independent group chat from the roster header */
  onCreateGroupChat?: () => void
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
  groups = [],
  groupAgents,
  onOpenGroupChat,
  onOpenGroupSettings,
  onDeleteGroupChat,
  onDeletedAgent,
  onCreateGoal,
  onCreateGroupChat,
}: AgentRosterSidebarProps) {
  const locale = useLocale()
  const externalAgents = useSyncExternalStore(subscribeExternalAgents, getExternalAgents, getExternalAgents)
  const [collapsed, setCollapsed] = useState<boolean>(() => (persistCollapsed ? readCollapsed() : false))
  const [pinnedAgents, setPinnedAgents] = useState<Set<AgentTeamMode>>(() => loadPinnedAgents())
  const [agentGrouping, setAgentGrouping] = useState<AgentGroupingState>(() => loadAgentGrouping())
  const [groupDialog, setGroupDialog] = useState<
    { mode: 'create' } | { mode: 'rename'; groupId: string; initialName: string } | null
  >(null)
  const [groupMenu, setGroupMenu] = useState<AgentGroupMenuState | null>(null)
  const [contextMenu, setContextMenu] = useState<{ agentId: AgentTeamMode; x: number; y: number } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{ id: AgentTeamMode; name: string } | null>(null)
  const [listMenu, setListMenu] = useState<{ x: number; y: number } | null>(null)
  const [pendingCreate, setPendingCreate] = useState<'goal' | 'group' | null>(null)
  const [createBusy, setCreateBusy] = useState(false)
  /** React state takes another render round to take effect; within the same click / rapid clicks, a ref blocks re-entry first */
  const createBusyRef = useRef(false)
  const anyGroupActive = groups.some((group) => group.active)
  const activeGroup = groups.find((group) => group.active) ?? null
  const openGroupById = (groupId: string) => onOpenGroupChat?.(groupId)

  /** All create entries (buttons and menu items) go through a second confirmation first */
  const requestCreate = (kind: 'goal' | 'group') => {
    setListMenu(null)
    setPendingCreate(kind)
  }

  const updateAgentGrouping = (updater: (prev: AgentGroupingState) => AgentGroupingState) => {
    setAgentGrouping((prev) => {
      const next = updater(prev)
      saveAgentGrouping(next)
      return next
    })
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
      onToast?.(t('Created external agent "{0}"', created.name))
      onSelectMode(created.id as unknown as AgentTeamMode)
      onOpenSettings?.(created.id as unknown as AgentTeamMode)
    } finally {
      createBusyRef.current = false
      setCreateBusy(false)
    }
  }

  /** Delete an external agent: the directory is the whole config, then purge its runtime memory/schedules */
  const confirmDeleteAgent = async (): Promise<void> => {
    if (!deleteTarget) return
    const target = deleteTarget
    setDeleteTarget(null)
    const ok = await deleteExternalAgent(target.id as string)
    if (!ok) {
      onToast?.(t('Failed to delete external agent; try again'))
      return
    }
    purgeExternalAgentData(target.id as string)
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
      const lastMessageAt = st.activity?.at ?? st.lastTime ?? 0
      return {
        id,
        label: agentNames?.[id]?.trim() || t(DEFAULT_AGENT_NAME[id]),
        subtitle: st.hasAsk
          ? t('Waiting for confirmation')
          : activityText || (st.running ? t('Running…') : st.preview || idleSubtitle),
        timeLabel: formatConversationTime(lastMessageAt),
        lastMessageAt,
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
      const lastMessageAt = st.activity?.at ?? st.lastTime ?? 0
      raw.push({
        id,
        label: agentNames?.[id]?.trim() || agent.name,
        subtitle: st.hasAsk
          ? t('Waiting for confirmation')
          : activityText || (st.running ? t('Running…') : st.preview || agent.bio || t('External agent')),
        timeLabel: formatConversationTime(lastMessageAt),
        lastMessageAt,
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
    return sortAgentsByPinAndOrder(raw, pinnedAgents, (item) => item.lastMessageAt)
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
          role="menuitem"
          disabled={createBusy}
          onClick={() => void createAgent()}
          className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[12px] font-medium text-ink-strong transition hover:bg-line/35 disabled:opacity-50"
        >
          <Plus size={14} className="shrink-0 text-ink-soft" />
          <span className="min-w-0 truncate">{createBusy ? t('Creating…') : t('Create new agent')}</span>
        </button>
        {(onCreateGoal || onCreateGroupChat) && (
          <span aria-hidden="true" className="my-1 block h-px bg-line/60" />
        )}
        {onCreateGoal && (
          <button
            type="button"
            role="menuitem"
            data-list-menu-create-goal
            onClick={() => requestCreate('goal')}
            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[12px] font-medium text-ink-strong transition hover:bg-line/35"
          >
            <CreateGoalGlyph size={14} className="shrink-0 text-ink-soft" />
            <span className="min-w-0 truncate">{t('Create goal')}</span>
          </button>
        )}
        {onCreateGroupChat && (
          <button
            type="button"
            role="menuitem"
            data-list-menu-create-group
            onClick={() => requestCreate('group')}
            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[12px] font-medium text-ink-strong transition hover:bg-line/35"
          >
            <CreateGroupGlyph size={14} className="shrink-0 text-ink-soft" />
            <span className="min-w-0 truncate">{t('Create group')}</span>
          </button>
        )}
        <button
          type="button"
          role="menuitem"
          data-list-menu-create-agent-group
          onClick={() => {
            setListMenu(null)
            setGroupDialog({ mode: 'create' })
          }}
          className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[12px] font-medium text-ink-strong transition hover:bg-line/35"
        >
          <FolderPlus size={14} className="shrink-0 text-ink-soft" />
          <span className="min-w-0 truncate">{t('Create agent group')}</span>
        </button>
      </div>
    </>
  ) : null

  const agentGroupChoices = [
    { id: DEFAULT_AGENT_GROUP_ID, label: t('Agents') },
    ...agentGrouping.groups.map((group) => ({ id: group.id, label: group.name })),
  ]

  const createConfirmEl = pendingCreate ? (
    <ConfirmDialog
      z="z-[90]"
      title={pendingCreate === 'goal' ? t('Create goal?') : t('Create group chat?')}
      message={
        pendingCreate === 'goal'
          ? t('A new learning goal and its bound group chat will be created.')
          : t('A new independent group chat will be created with no agents.')
      }
      confirmLabel={t('Create')}
      onConfirm={() => {
        const kind = pendingCreate
        setPendingCreate(null)
        if (kind === 'goal') onCreateGoal?.()
        else onCreateGroupChat?.()
      }}
      onCancel={() => setPendingCreate(null)}
    />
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
          setGroupMenu(null)
          setContextMenu(null)
          setListMenu({ x: e.clientX, y: e.clientY })
        }}
        className="moji-scroll-x flex h-10 shrink-0 items-center gap-1.5 overflow-x-auto overscroll-x-contain border-b border-line/70 bg-paper/65 px-2"
      >
        <span className="shrink-0 pr-0.5 text-[11px] font-semibold tracking-wide text-ink-soft">
          {t('Agent roster')}
        </span>
        {onOpenGroupChat ? (
          <RosterGroupEntries
            variant="top"
            groups={groups}
            agents={groupAgents ?? []}
            onOpenGroup={openGroupById}
            onOpenGroupSettings={onOpenGroupSettings}
            onDeleteGroup={onDeleteGroupChat}
          />
        ) : null}
        <div role="tablist" className="flex shrink-0 items-center gap-1">
          {agents.map((item) => {
            const active = !anyGroupActive && mode === item.id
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
        {onCreateGoal ? (
          <button
            type="button"
            data-create-goal
            onClick={() => requestCreate('goal')}
            title={t('New goal')}
            aria-label={t('New goal')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-faint transition hover:bg-line/45 hover:text-ink"
          >
            <CreateGoalGlyph size={14} />
          </button>
        ) : null}
        {onCreateGroupChat ? (
          <button
            type="button"
            data-create-group-chat
            onClick={() => requestCreate('group')}
            title={t('New group chat')}
            aria-label={t('New group chat')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-faint transition hover:bg-line/45 hover:text-ink"
          >
            <CreateGroupGlyph size={14} />
          </button>
        ) : null}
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
            title={activeGroup ? activeGroup.preview : activeAgent.subtitle}
            className={
              'min-w-0 truncate text-[11px] ' +
              (activeGroup
                ? 'font-medium text-ink-strong'
                : activeAgent.hasAsk
                  ? 'font-medium text-amber-500'
                  : activeAgent.running
                    ? 'font-medium text-seal'
                    : 'text-ink-faint')
            }
          >
            {activeGroup ? activeGroup.preview : activeAgent.subtitle}
          </span>
          {!activeGroup && typeof activeAgent.count === 'number' && activeAgent.count > 0 && (
            <span className="shrink-0 rounded-full bg-line/65 px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums leading-none text-ink-faint">
              {activeAgent.count}
            </span>
          )}
        </span>
        {listMenuEl}
        {createConfirmEl}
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

          {onCreateGoal ? (
            <button
              type="button"
              data-create-goal
              onClick={() => requestCreate('goal')}
              title={t('New goal')}
              aria-label={t('New goal')}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft transition hover:bg-line/50 hover:text-ink"
            >
              <CreateGoalGlyph size={15} />
            </button>
          ) : null}
          {onCreateGroupChat ? (
            <button
              type="button"
              data-create-group-chat
              onClick={() => requestCreate('group')}
              title={t('New group chat')}
              aria-label={t('New group chat')}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft transition hover:bg-line/50 hover:text-ink"
            >
              <CreateGroupGlyph size={15} />
            </button>
          ) : null}

          <div className="flex flex-col items-center gap-1.5" role="tablist" aria-orientation="vertical">
            {onOpenGroupChat ? (
              <RosterGroupEntries
                variant="collapsed"
                groups={groups}
                agents={groupAgents ?? []}
                onOpenGroup={openGroupById}
                onOpenGroupSettings={onOpenGroupSettings}
                onDeleteGroup={onDeleteGroupChat}
              />
            ) : null}
            {agents.map((item) => {
              const active = !anyGroupActive && mode === item.id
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
          {(onCreateGoal || onCreateGroupChat) && (
            <div data-roster-create-actions className="flex items-center gap-0.5">
              {onCreateGoal ? (
                <button
                  type="button"
                  data-create-goal
                  onClick={() => requestCreate('goal')}
                  title={t('New goal')}
                  aria-label={t('New goal')}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
                >
                  <CreateGoalGlyph size={14} />
                </button>
              ) : null}
              {onCreateGroupChat ? (
                <button
                  type="button"
                  data-create-group-chat
                  onClick={() => requestCreate('group')}
                  title={t('New group chat')}
                  aria-label={t('New group chat')}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
                >
                  <CreateGroupGlyph size={14} />
                </button>
              ) : null}
            </div>
          )}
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
            data-collapse-roster
            onClick={() => toggleCollapsed(true)}
            title={t('Collapse agent list')}
            aria-label={t('Collapse agent list')}
            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
          >
            <PanelLeftClose size={14} />
          </button>
        </div>
      </header>

      {/* Roster sections: built-in group chats, goals, agents; user-created groups follow them */}
      <RosterSideSections
        mode={mode}
        anyGroupActive={anyGroupActive}
        agents={agents}
        pinnedAgents={pinnedAgents}
        groups={groups}
        groupAgents={groupAgents ?? []}
        grouping={agentGrouping}
        onOpenGroup={openGroupById}
        onOpenGroupSettings={onOpenGroupSettings}
        onDeleteGroup={onDeleteGroupChat}
        onSelectMode={onSelectMode}
        onOpenSettings={onOpenSettings}
        onAgentContextMenu={(agentId, x, y) => {
          setGroupMenu(null)
          setListMenu(null)
          setContextMenu({ agentId, x, y })
        }}
        onGroupContextMenu={(groupId, x, y) => {
          const group = agentGrouping.groups.find((item) => item.id === groupId)
          if (!group) return
          setContextMenu(null)
          setListMenu(null)
          setGroupMenu({ groupId, name: group.name, x, y })
        }}
      />
      {goalPicker ? <div className="shrink-0 border-t border-line/50 p-2.5">{goalPicker}</div> : null}
        </div>
      )}
      {/* Agent card context menu */}
      <AgentContextMenu
        menu={contextMenu}
        isPinned={contextMenu ? pinnedAgents.has(contextMenu.agentId) : false}
        isLocked={contextMenu ? isPinLocked(contextMenu.agentId) : false}
        onTogglePin={(agentId) => setPinnedAgents((prev) => toggleAgentPin(prev, agentId))}
        groups={agentGroupChoices}
        currentGroupId={
          contextMenu
            ? customGroupOfAgent(agentGrouping, contextMenu.agentId) ?? DEFAULT_AGENT_GROUP_ID
            : DEFAULT_AGENT_GROUP_ID
        }
        onAssignGroup={(agentId, groupId) =>
          updateAgentGrouping((prev) => assignAgentToGroup(prev, agentId, groupId))
        }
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
      <AgentGroupContextMenu
        menu={groupMenu}
        onRename={(groupId) => {
          const group = agentGrouping.groups.find((item) => item.id === groupId)
          if (group) setGroupDialog({ mode: 'rename', groupId, initialName: group.name })
        }}
        onDelete={(groupId) => updateAgentGrouping((prev) => removeAgentGroup(prev, groupId))}
        onClose={() => setGroupMenu(null)}
      />
      {listMenuEl}
      {groupDialog && (
        <AgentGroupDialog
          key={groupDialog.mode === 'rename' ? `rename:${groupDialog.groupId}` : 'create'}
          mode={groupDialog.mode}
          initialName={groupDialog.mode === 'rename' ? groupDialog.initialName : ''}
          existingNames={agentGrouping.groups
            .filter((group) => groupDialog.mode !== 'rename' || group.id !== groupDialog.groupId)
            .map((group) => group.name)}
          onConfirm={(name) => {
            if (groupDialog.mode === 'rename') {
              updateAgentGrouping((prev) => renameAgentGroup(prev, groupDialog.groupId, name))
            } else {
              updateAgentGrouping((prev) => addAgentGroup(prev, name))
            }
            setGroupDialog(null)
          }}
          onCancel={() => setGroupDialog(null)}
        />
      )}
      {createConfirmEl}
    </aside>
  )
}
