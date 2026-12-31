/**
 * Group chat session ledger.
 *
 * A group chat is an independent entity (not owned by a goal): the user and bound agents all
 * speak in it. A group chat may optionally bind one goal (bidirectional with GoalRecord.groupChatId),
 * and an independent group has no goal at all.
 *
 * Group metadata (name / goalId / agentIds) lives in this ledger's `groups` table so it travels
 * with the messages. Agent membership is one-way: `agentIds` on the group; each bound agent gets
 * a group conversation (`Conversation.groupId`) in the learning store.
 *
 * Local persistence pattern: whole-file read/write, trailing debounce, useSyncExternalStore.
 */
import { readJson, userRel, writeJson } from '../lib/storage'
import { settingsUid } from '../lib/userSettings'
import type { ChannelMessage } from '../agent/types'
import { normalizeChannels } from '../agent/roleWork/registry'
import { livePageByTab } from './web/embeddedWebPages'

const FILE = 'group-chat.json'
const CAP = 400

export interface GroupChatRecord {
  id: string
  /** Custom group name; absent = UI uses its localized default */
  name?: string
  /** Bound goal (mirrors GoalRecord.groupChatId); null / absent = independent group */
  goalId?: string | null
  /** Agents currently in the group. One-way binding: groups own membership, agents do not store group lists */
  agentIds: string[]
  /** Custom group avatar: user-relative image path under groups/<groupId>/ */
  avatar?: string
  createdAt: number
  updatedAt: number
}

/**
 * Group channel id: `group:<groupId>`. Legacy goal-bound groups use the goal id as their group id,
 * so existing `group:<goalId>` channel and thread ids remain valid.
 */
export function groupChannelIdOf(groupId: string): string {
  return 'group:' + groupId
}

/** Comment thread index for one group message: `group:<groupId>><root message id>` */
export function groupThreadIdOf(groupId: string, rootMessageId: string): string {
  return groupChannelIdOf(groupId) + '>' + rootMessageId
}

/** Take the root message id back out of the thread index; null if the format is wrong */
export function threadRootIdOf(threadId: string): string | null {
  const at = threadId.indexOf('>')
  if (at <= 0 || at >= threadId.length - 1) return null
  return threadId.slice(at + 1)
}

/** Whether this group message is a reply in the comment section (level-1 main post leaves threadRootId empty) */
export function isThreadComment(message: ChannelMessage): boolean {
  return Boolean(message.threadRootId)
}

interface GroupChatFile {
  version: 2
  messages: ChannelMessage[]
  /** groupId -> record. Missing on legacy files; legacy goals materialize records lazily. */
  groups?: Record<string, GroupChatRecord>
  /** Legacy name table kept readable for old files; new writes mirror record names here as well. */
  groupNames?: Record<string, string>
  /** Last local day (YYYY-MM-DD) each group showed its ephemeral sponsorship request, keyed by groupId. */
  tipRequestDays?: Record<string, string>
}

let messages: ChannelMessage[] = []
let groups: Record<string, GroupChatRecord> = {}
let groupsSnapshot: GroupChatRecord[] | null = null
let groupNames: Record<string, string> = {}
let tipRequestDays: Record<string, string> = {}
let pending: { uid: string; file: GroupChatFile } | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

export function subscribeGroupChat(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** All group chat messages (oldest to newest; the UI filters by groupId itself) */
export function getGroupChatMessages(): ChannelMessage[] {
  return messages
}

/** All materialized group records, insertion order (stable snapshot for useSyncExternalStore). */
export function getGroupChats(): GroupChatRecord[] {
  if (!groupsSnapshot) groupsSnapshot = Object.values(groups)
  return groupsSnapshot
}

export function getGroupChat(groupId: string): GroupChatRecord | undefined {
  return groups[groupId]
}

export function findGroupChatByGoal(goalId: string): GroupChatRecord | undefined {
  return Object.values(groups).find((g) => g.goalId === goalId)
}

function emit(): void {
  groupsSnapshot = null
  for (const fn of listeners) fn()
}

async function saveNow(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  if (!pending) return
  const { uid, file } = pending
  pending = null
  const ok = await writeJson(userRel(uid, FILE), file)
  if (!ok) console.warn('[groupChat] Failed to write to disk:', FILE)
}

function scheduleSave(): void {
  const uid = settingsUid()
  if (!uid) return
  pending = { uid, file: { version: 2, messages, groups, groupNames, tipRequestDays } }
  if (saveTimer) return
  saveTimer = setTimeout(() => void saveNow(), 1200)
}

function commit(next: ChannelMessage[]): void {
  messages = next.slice(-CAP)
  scheduleSave()
  emit()
}

/** Append one group chat stream entry (both user posts and role posts go through it) */
export function appendGroupMessage(message: ChannelMessage): void {
  commit([...messages, message])
}

/** In-place update of one group chat stream entry (ask state, expanded state, etc.); silently ignored if not found. */
export function patchGroupMessage(id: string, patch: Partial<ChannelMessage>): void {
  let touched = false
  const next = messages.map((m) => {
    if (m.id !== id) return m
    touched = true
    return { ...m, ...patch }
  })
  if (touched) commit(next)
}

/**
 * Remove one message from the visible group feed (the right-click → Delete action).
 *
 * Only this group chat layer is touched: role channels and their mind histories (the model
 * context) keep their own records, so deleting a historical message never rewrites what the
 * agents remember. Deleting a top-level root also drops its comment thread — the replies would
 * otherwise stay as unreachable orphans. Returns every removed id.
 */
export function removeGroupMessage(id: string): string[] {
  const victim = messages.find((m) => m.id === id)
  if (!victim) return []
  const removed = new Set<string>([id])
  for (const m of messages) if (m.threadRootId === id) removed.add(m.id)
  commit(messages.filter((m) => !removed.has(m.id)))
  return [...removed]
}

/** Create or update a group record. Missing optional fields on an existing record are preserved. */
export function ensureGroupChat(input: {
  id: string
  name?: string
  goalId?: string | null
  agentIds?: readonly string[]
  createdAt?: number
  updatedAt?: number
}): GroupChatRecord {
  const now = input.updatedAt ?? Date.now()
  const prev = groups[input.id]
  const cleanAgents = (input.agentIds ?? prev?.agentIds ?? []).filter((id, i, list) => Boolean(id) && list.indexOf(id) === i)
  const next: GroupChatRecord = {
    id: input.id,
    ...(input.name !== undefined ? { name: input.name.trim().slice(0, 40) || undefined } : prev?.name ? { name: prev.name } : {}),
    ...(input.goalId !== undefined ? { goalId: input.goalId } : prev?.goalId ? { goalId: prev.goalId } : {}),
    ...(prev?.avatar ? { avatar: prev.avatar } : {}),
    agentIds: cleanAgents,
    createdAt: prev?.createdAt ?? input.createdAt ?? now,
    updatedAt: now,
  }
  groups = { ...groups, [input.id]: next }
  if (next.name) groupNames = { ...groupNames, [input.id]: next.name }
  else if (input.name !== undefined) {
    const names = { ...groupNames }
    delete names[input.id]
    groupNames = names
  }
  scheduleSave()
  emit()
  return next
}

export function updateGroupChat(id: string, patch: Partial<Pick<GroupChatRecord, 'name' | 'goalId' | 'agentIds'>>): GroupChatRecord | null {
  const prev = groups[id]
  if (!prev) return null
  return ensureGroupChat({
    id,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.goalId !== undefined ? { goalId: patch.goalId } : {}),
    ...(patch.agentIds !== undefined ? { agentIds: patch.agentIds } : {}),
  })
}

/**
 * Mirror a goal binding onto the group and its message ledger. Goals side is updated by the
 * binding operators in groupBindings.ts; this function only touches the group ledger.
 */
export function setGroupGoalBinding(groupId: string, goalId: string | null): GroupChatRecord | null {
  const group = groups[groupId]
  if (!group) return null
  if ((group.goalId ?? null) !== goalId) {
    groups = { ...groups, [groupId]: { ...group, goalId, updatedAt: Date.now() } }
  }
  messages = messages.map((m) =>
    m.kind === 'group' && (m.groupId === groupId || (!m.groupId && m.goalId === groupId))
      ? { ...m, groupId, ...(goalId ? { goalId } : { goalId: undefined }) }
      : m,
  )
  scheduleSave()
  emit()
  return groups[groupId]
}

/** Last local day (YYYY-MM-DD) the group showed its sponsorship request; empty when never */
export function getTipRequestDay(groupId: string): string {
  return tipRequestDays[groupId] ?? ''
}

/** Remember that the group showed its sponsorship request today (persisted with the group file) */
export function markTipRequestDay(groupId: string, day: string): void {
  if (!groupId || !day) return
  tipRequestDays = { ...tipRequestDays, [groupId]: day }
  scheduleSave()
}

/** Custom group name; empty when never renamed (the UI supplies the localized default label) */
export function getGroupName(groupId: string): string {
  return groups[groupId]?.name?.trim() || groupNames[groupId]?.trim() || ''
}

/** Rename the group; empty name restores the default. Broadcast immediately after, roster and group header update together. */
export function setGroupName(groupId: string, name: string): void {
  const trimmed = name.trim().slice(0, 40)
  const prev = groups[groupId]
  if (prev) {
    groups = {
      ...groups,
      [groupId]: { ...prev, ...(trimmed ? { name: trimmed } : { name: undefined }), updatedAt: Date.now() },
    }
  }
  const next = { ...groupNames }
  if (trimmed) next[groupId] = trimmed
  else delete next[groupId]
  groupNames = next
  scheduleSave()
  emit()
}

/** Change or clear the group avatar path; roster, header and settings drawer refresh together. */
export function setGroupAvatar(groupId: string, avatar: string | null): void {
  const prev = groups[groupId]
  if (!prev) return
  const nextAvatar = avatar?.trim() || undefined
  groups = {
    ...groups,
    [groupId]: { ...prev, ...(nextAvatar ? { avatar: nextAvatar } : { avatar: undefined }), updatedAt: Date.now() },
  }
  scheduleSave()
  emit()
}

/** Delete one group chat and its message ledger; goal and conversation cleanup belong to the caller. */
export function deleteGroupChat(groupId: string): void {
  if (!groups[groupId]) return
  const nextGroups = { ...groups }
  delete nextGroups[groupId]
  groups = nextGroups
  messages = messages.filter(
    (m) => !(m.kind === 'group' && (m.groupId === groupId || (!m.groupId && m.goalId === groupId))),
  )
  const nextNames = { ...groupNames }
  delete nextNames[groupId]
  groupNames = nextNames
  const nextDays = { ...tipRequestDays }
  delete nextDays[groupId]
  tipRequestDays = nextDays
  scheduleSave()
  emit()
}

function normalizeGroups(raw: unknown): Record<string, GroupChatRecord> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, GroupChatRecord> = {}
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!id.trim() || !value || typeof value !== 'object') continue
    const g = value as Partial<GroupChatRecord>
    const agentIds = Array.isArray(g.agentIds)
      ? g.agentIds.filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
      : []
    const now = Date.now()
    out[id] = {
      id,
      ...(typeof g.name === 'string' && g.name.trim() ? { name: g.name.trim().slice(0, 40) } : {}),
      ...(typeof g.goalId === 'string' && g.goalId.trim() ? { goalId: g.goalId } : {}),
      ...(typeof g.avatar === 'string' && g.avatar.trim() ? { avatar: g.avatar.trim() } : {}),
      agentIds: agentIds.filter((x, i, list) => list.indexOf(x) === i),
      createdAt: typeof g.createdAt === 'number' ? g.createdAt : now,
      updatedAt: typeof g.updatedAt === 'number' ? g.updatedAt : now,
    }
  }
  return out
}

/** Switch user: first flush the old user's tail, then read the new user's group chat */
export async function hydrateGroupChat(uid: string | null): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  await saveNow()
  messages = []
  groups = {}
  groupNames = {}
  tipRequestDays = {}
  if (!uid) {
    emit()
    return
  }
  const raw = await readJson<Omit<GroupChatFile, 'version' | 'messages'> & { version?: number; messages?: ChannelMessage[] }>(
    userRel(uid, FILE),
  )
  const list = raw && (raw.version === 1 || raw.version === 2) && Array.isArray(raw.messages) ? raw.messages : []
  // A page card that still claims to be alive keeps its guest only if the tab is mounted right now;
  // otherwise it is settled as closed at load (see normalizeChannelWeb).
  const normalized = normalizeChannels(list, (tabId) => Boolean(livePageByTab(tabId))) ?? []
  // Legacy group messages only had goalId; legacy group id equals goal id, so backfill groupId.
  messages = normalized.map((m) =>
    m.kind === 'group' && !m.groupId && m.goalId ? { ...m, groupId: m.goalId } : m,
  )
  groups = normalizeGroups(raw?.groups)
  groupNames =
    raw?.groupNames && typeof raw.groupNames === 'object'
      ? Object.fromEntries(
          Object.entries(raw.groupNames)
            .filter(([goalId, name]) => goalId.trim() && typeof name === 'string' && name.trim())
            .map(([goalId, name]) => [goalId, name.trim().slice(0, 40)]),
        )
      : {}
  tipRequestDays =
    raw?.tipRequestDays && typeof raw.tipRequestDays === 'object'
      ? Object.fromEntries(
          Object.entries(raw.tipRequestDays).filter(
            ([groupId, day]) => groupId.trim() && typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day),
          ),
        )
      : {}
  emit()
}
