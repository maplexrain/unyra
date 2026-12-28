/**
 * Group chat session ledger.
 *
 * A group chat is not one role's private chat: it is **one independent group channel session**,
 * where the user and multiple roles all speak. Group messages live in
 * `users/{uid}/group-chat.json`, separate from each role's role session (mind):
 * - The group chat layer (UI) reads this `messages`;
 * - The @-mentioned role also receives a `channel:'group'` inbound stream entry, entering its
 *   own **same mind**;
 * - Tasks started in the group, and later cross-role delegation, must also go through the group
 *   channel and @ the target (see the role prompt).
 *
 * Local persistence pattern: whole-file read/write, trailing debounce, useSyncExternalStore
 * subscription.
 */
import { readJson, userRel, writeJson } from '../lib/storage'
import { settingsUid } from '../lib/userSettings'
import type { ChannelMessage } from '../agent/types'
import { normalizeChannels } from '../agent/roleWork/registry'
import { livePageByTab } from './web/embeddedWebPages'

const FILE = 'group-chat.json'
const CAP = 400

/**
 * Group channel id: one group channel per study goal. Comment thread index is strictly
 * `channelid>messageid`, so the channel id is converged to `group:<goalId>`, avoiding the UI and
 * host building their own variants.
 */
export function groupChannelIdOf(goalId: string): string {
  return 'group:' + goalId
}

/** Comment thread index for one group message: `group:<goalId>><root message id>` */
export function groupThreadIdOf(goalId: string, rootMessageId: string): string {
  return groupChannelIdOf(goalId) + '>' + rootMessageId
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
  version: 1
  messages: ChannelMessage[]
  /** Each study goal's own group name; default shown as 'Group chat' */
  groupNames?: Record<string, string>
  /**
   * Last local day (YYYY-MM-DD) on which the group showed its ephemeral sponsorship request,
   * keyed by goal id. Only the day is persisted (the message itself lives 5 minutes in memory),
   * so reopening the group the same day never asks twice.
   */
  tipRequestDays?: Record<string, string>
}

let messages: ChannelMessage[] = []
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

/** All group chat messages (oldest to newest; the UI filters by goal itself) */
export function getGroupChatMessages(): ChannelMessage[] {
  return messages
}

function emit(): void {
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
  pending = { uid, file: { version: 1, messages, groupNames, tipRequestDays } }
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

/** Last local day (YYYY-MM-DD) the goal's group showed its sponsorship request; empty when never */
export function getTipRequestDay(goalId: string): string {
  return tipRequestDays[goalId] ?? ''
}

/** Remember that the goal's group showed its sponsorship request today (persisted with the group file) */
export function markTipRequestDay(goalId: string, day: string): void {
  if (!goalId || !day) return
  tipRequestDays = { ...tipRequestDays, [goalId]: day }
  scheduleSave()
}

/** Current goal's custom group name; empty when never renamed (the UI supplies the localized default label) */
export function getGroupName(goalId: string): string {
  return groupNames[goalId]?.trim() || ''
}

/** Rename the group; empty name restores the default. Broadcast immediately after, roster and group header update together. */
export function setGroupName(goalId: string, name: string): void {
  const next = { ...groupNames }
  const trimmed = name.trim()
  if (trimmed) next[goalId] = trimmed.slice(0, 40)
  else delete next[goalId]
  groupNames = next
  scheduleSave()
  emit()
}

/** Switch user: first flush the old user's tail, then read the new user's group chat */
export async function hydrateGroupChat(uid: string | null): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  await saveNow()
  messages = []
  groupNames = {}
  tipRequestDays = {}
  if (!uid) {
    emit()
    return
  }
  const raw = await readJson<GroupChatFile>(userRel(uid, FILE))
  const list = raw?.version === 1 && Array.isArray(raw.messages) ? raw.messages : []
  // A page card that still claims to be alive keeps its guest only if the tab is mounted right now;
  // otherwise it is settled as closed at load (see normalizeChannelWeb).
  messages = normalizeChannels(list, (tabId) => Boolean(livePageByTab(tabId))) ?? []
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
            ([goalId, day]) => goalId.trim() && typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day),
          ),
        )
      : {}
  emit()
}
