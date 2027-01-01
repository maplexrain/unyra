/**
 * Agent roster side list, split into sections:
 * 1. 群聊 — independent group chats
 * 2. 目标 — goal-bound group chats
 * 3. 智能体 — agents not placed in a custom group
 * 4. user-created agent groups (in creation order)
 *
 * Built-in sections sit above user-created groups. Every section stays mounted and collapses
 * with a continuous grid-rows / opacity transition (no conditional unmount).
 *
 * The markup of each agent row is kept identical to the former flat list so existing
 * hooks (avatar settings entry, unread badge, pin, context menu) keep working.
 */
import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { Bot, ChevronDown, ChevronRight, Pin } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { t } from '../../../i18n'
import { AgentAvatarGlyph } from './AgentAvatarGlyph'
import { GoalGlyph, GroupChatGlyph } from './GroupChatGlyphs'
import type { GroupAvatarAgent } from './GroupAvatarStack'
import { RosterGroupEntries } from './RosterGroupEntries'
import type { RosterGroupChat } from './rosterGroupTypes'
import type { AgentTeamMode } from './conversationList'
import { customGroupOfAgent, type AgentGroupingState } from './agentGrouping'

export interface RosterAgentItem {
  id: AgentTeamMode
  label: string
  subtitle: string
  timeLabel: string
  /** Latest message/activity timestamp used to order agents inside the roster */
  lastMessageAt: number
  count?: number
  unread: number
  avatarId?: string
  fallbackIcon: LucideIcon
  avatarClass: string
  ringClass: string
  nameClass: string
  running: boolean
  hasAsk: boolean
}

function SectionHeader({
  title,
  count,
  icon,
  expanded,
  onToggle,
  onContextMenu,
}: {
  title: string
  count: number
  /** Built-in section glyph (user-created groups have none) */
  icon?: ReactNode
  expanded: boolean
  onToggle: () => void
  onContextMenu?: (e: ReactMouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <button
      type="button"
      data-agent-section-toggle
      aria-expanded={expanded}
      title={expanded ? t('Collapse group') : t('Expand group')}
      onClick={onToggle}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onContextMenu?.(e)
      }}
      className="flex w-full shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 pb-1 pt-2 text-left text-[10.5px] font-semibold tracking-wide text-ink-faint transition hover:bg-line/35 hover:text-ink-soft"
    >
      {expanded ? (
        <ChevronDown size={11} className="shrink-0" />
      ) : (
        <ChevronRight size={11} className="shrink-0" />
      )}
      {icon ? (
        <span data-agent-section-icon className="flex shrink-0 items-center justify-center">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span className="rounded-full bg-line/50 px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums leading-none">
        {count}
      </span>
    </button>
  )
}

/** Always-mounted section body: animates height (grid 0fr↔1fr) and opacity, blocks interaction when collapsed. */
function CollapsibleSectionBody({ expanded, children }: { expanded: boolean; children: ReactNode }) {
  return (
    <div
      data-agent-section-body
      aria-hidden={!expanded}
      inert={!expanded}
      style={{
        gridTemplateRows: expanded ? '1fr' : '0fr',
        opacity: expanded ? 1 : 0,
      }}
      className={
        'grid transition-[grid-template-rows,opacity] duration-200 ease-out ' +
        (expanded ? '' : 'pointer-events-none')
      }
    >
      <div className="min-h-0 overflow-hidden">
        <div className="flex flex-col gap-1 pb-0.5">{children}</div>
      </div>
    </div>
  )
}

function AgentRow({
  item,
  active,
  pinned,
  hasAvatarButton,
  onSelectMode,
  onOpenSettings,
  onContextMenu,
}: {
  item: RosterAgentItem
  active: boolean
  pinned: boolean
  hasAvatarButton: boolean
  onSelectMode: (mode: AgentTeamMode) => void
  onOpenSettings?: (agentId: AgentTeamMode) => void
  onContextMenu: (agentId: AgentTeamMode, x: number, y: number) => void
}) {
  const statusDot = (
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
  )
  const unreadDot = item.unread > 0 ? (
    <span
      aria-label={t('Has unread messages')}
      data-agent-unread={item.id}
      className="pointer-events-none absolute -right-0.5 -top-0.5 z-20 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-paper"
    />
  ) : null

  return (
    <div
      className="shrink-0"
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onContextMenu(item.id, e.clientX, e.clientY)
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
        {hasAvatarButton ? (
          <button
            type="button"
            data-agent-avatar={item.id}
            aria-label={t('This agent\'s settings')}
            title={t('This agent\'s settings')}
            onClick={(e) => {
              e.stopPropagation()
              onOpenSettings?.(item.id)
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
            {unreadDot}
            {statusDot}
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
            {unreadDot}
            {statusDot}
          </span>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-1.5">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className={'truncate text-[13px] font-semibold ' + item.nameClass}>{item.label}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {pinned && (
                  <span title={t('Pinned')} className="shrink-0 text-seal/80">
                    <Pin size={10} className="fill-seal/20 -rotate-45" />
                  </span>
                )}
                {item.timeLabel && (
                  <span className="text-[10px] tabular-nums text-ink-faint">{item.timeLabel}</span>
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
}

const COLLAPSED_KEY = 'moji:agent-team:collapsed-sections:v1'

function loadCollapsedSections(): Set<string> {
  const out = new Set<string>()
  try {
    const raw = localStorage.getItem(COLLAPSED_KEY)
    if (!raw) return out
    const list = JSON.parse(raw) as unknown
    if (Array.isArray(list)) {
      for (const item of list) if (typeof item === 'string' && item) out.add(item)
    }
  } catch {
    // ignore malformed storage
  }
  return out
}

function saveCollapsedSections(next: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]))
  } catch {
    // ignore storage errors
  }
}

export function RosterSideSections({
  mode,
  anyGroupActive,
  agents,
  pinnedAgents,
  groups,
  groupAgents,
  grouping,
  onOpenGroup,
  onOpenGroupSettings,
  onDeleteGroup,
  onSelectMode,
  onOpenSettings,
  onAgentContextMenu,
  onGroupContextMenu,
}: {
  mode: AgentTeamMode
  anyGroupActive: boolean
  agents: readonly RosterAgentItem[]
  pinnedAgents: ReadonlySet<AgentTeamMode>
  groups: readonly RosterGroupChat[]
  groupAgents: readonly GroupAvatarAgent[]
  grouping: AgentGroupingState
  onOpenGroup: (groupId: string) => void
  onOpenGroupSettings?: (groupId: string) => void
  onDeleteGroup?: (groupId: string) => void
  onSelectMode: (mode: AgentTeamMode) => void
  onOpenSettings?: (agentId: AgentTeamMode) => void
  onAgentContextMenu: (agentId: AgentTeamMode, x: number, y: number) => void
  onGroupContextMenu?: (groupId: string, x: number, y: number) => void
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => loadCollapsedSections())
  const toggleSection = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      saveCollapsedSections(next)
      return next
    })
  }
  const isExpanded = (key: string) => !collapsed.has(key)
  const independentGroups = groups
    .filter((group) => !group.goalId)
    .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
  const goalGroups = groups
    .filter((group) => group.goalId)
    .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
  const customAgents = new Map<string, RosterAgentItem[]>(grouping.groups.map((group) => [group.id, []]))
  const defaultAgents: RosterAgentItem[] = []
  for (const agent of agents) {
    const groupId = customGroupOfAgent(grouping, agent.id)
    if (groupId && customAgents.has(groupId)) customAgents.get(groupId)!.push(agent)
    else defaultAgents.push(agent)
  }

  const renderAgents = (items: readonly RosterAgentItem[]) =>
    items.map((item) => (
      <AgentRow
        key={item.id}
        item={item}
        active={!anyGroupActive && mode === item.id}
        pinned={pinnedAgents.has(item.id)}
        hasAvatarButton={Boolean(onOpenSettings)}
        onSelectMode={onSelectMode}
        onOpenSettings={onOpenSettings}
        onContextMenu={onAgentContextMenu}
      />
    ))

  return (
    <div
      role="tablist"
      aria-orientation="vertical"
      className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2 pb-1"
    >
      {independentGroups.length > 0 && (
        <section
          data-agent-section
          data-section-kind="chat"
          data-section-collapsed={isExpanded('chat') ? undefined : 'true'}
          className="shrink-0"
        >
          <SectionHeader
            title={t('Group chats')}
            count={independentGroups.length}
            icon={<GroupChatGlyph size={13} />}
            expanded={isExpanded('chat')}
            onToggle={() => toggleSection('chat')}
          />
          <CollapsibleSectionBody expanded={isExpanded('chat')}>
            <RosterGroupEntries
              variant="side"
              groups={independentGroups}
              agents={groupAgents}
              onOpenGroup={onOpenGroup}
              onOpenGroupSettings={onOpenGroupSettings}
              onDeleteGroup={onDeleteGroup}
            />
          </CollapsibleSectionBody>
        </section>
      )}
      {goalGroups.length > 0 && (
        <section
          data-agent-section
          data-section-kind="goal"
          data-section-collapsed={isExpanded('goal') ? undefined : 'true'}
          className="shrink-0"
        >
          <SectionHeader
            title={t('Goals')}
            count={goalGroups.length}
            icon={<GoalGlyph size={13} />}
            expanded={isExpanded('goal')}
            onToggle={() => toggleSection('goal')}
          />
          <CollapsibleSectionBody expanded={isExpanded('goal')}>
            <RosterGroupEntries
              variant="side"
              groups={goalGroups}
              agents={groupAgents}
              onOpenGroup={onOpenGroup}
              onOpenGroupSettings={onOpenGroupSettings}
              onDeleteGroup={onDeleteGroup}
            />
          </CollapsibleSectionBody>
        </section>
      )}
      <section
        data-agent-section
        data-section-kind="agents"
        data-section-collapsed={isExpanded('agents') ? undefined : 'true'}
        className="shrink-0"
      >
        <SectionHeader
          title={t('Agents')}
          count={defaultAgents.length}
          icon={<Bot size={13} />}
          expanded={isExpanded('agents')}
          onToggle={() => toggleSection('agents')}
        />
        <CollapsibleSectionBody expanded={isExpanded('agents')}>
          {renderAgents(defaultAgents)}
        </CollapsibleSectionBody>
      </section>
      {grouping.groups.map((group) => {
        const items = customAgents.get(group.id) ?? []
        const key = `custom:${group.id}`
        const expanded = isExpanded(key)
        return (
          <section
            key={group.id}
            data-agent-section
            data-section-kind="custom"
            data-agent-group-id={group.id}
            data-section-collapsed={expanded ? undefined : 'true'}
            className="shrink-0"
          >
            <SectionHeader
              title={group.name}
              count={items.length}
              expanded={expanded}
              onToggle={() => toggleSection(key)}
              onContextMenu={(e) => onGroupContextMenu?.(group.id, e.clientX, e.clientY)}
            />
            <CollapsibleSectionBody expanded={expanded}>
              {items.length > 0 ? (
                renderAgents(items)
              ) : (
                <div className="px-2 py-1.5 text-[10.5px] text-ink-faint">{t('No agents in this group')}</div>
              )}
            </CollapsibleSectionBody>
          </section>
        )
      })}
    </div>
  )
}
