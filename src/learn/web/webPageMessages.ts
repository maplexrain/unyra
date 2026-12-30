/**
 * Browser pages an agent opened with `api.browser.open`, **persisted** into the channel they were
 * started from.
 *
 * Difference from the settings card: a page is a record of work, so it is written to the channel
 * log (role conversation `channels`, or the group chat store) and survives a reload. What it never
 * does is reach the model — channel entries are UI envelopes, not `ConversationMessage`s, so
 * prompt history is untouched.
 *
 * Lifecycle:
 * - **alive** (`web.alive && tabId` + a live record in embeddedWebPages): a real guest is mounted in
 *   the bubble; the message is pinned to the bottom of the list and no longer sits at its old spot,
 *   so one page never shows twice.
 * - **dead**: the tab closed or the app restarted. The card keeps the last screenshot as a
 *   placeholder and can only be reopened in a document tab — a revived guest would not be the page
 *   the agent was on, so it is not offered.
 */
import type { ChannelMessage } from '../../agent/types'
import { GROUP_PEER_ID, peerOf, userPeer } from '../roleWork/channels'
import { patchGroupMessage, getGroupChatMessages, appendGroupMessage } from '../groupChat'
import { liveLearnStore, updateLiveLearnStore } from '../store/live'
import { groupPageScope, rolePageScope, dismissEmbeddedWebPage, livePageByTab, noteEmbeddedWebPage } from './embeddedWebPages'

export type WebPageField = NonNullable<ChannelMessage['web']>

/** One card per page per channel: stable across reopens of the same URL. */
export function webPageMessageId(scope: string, url: string): string {
  return `web-page:${scope}:${url}`
}

/**
 * Stable id of the render-only browser group for one agent in one channel.
 *
 * It must not depend on which page is first / newest, or opening/closing a tab would change the
 * group's key and remount every guest (the surviving pages would reload). Goal id (group) or
 * conversation id (private) identifies the channel; the agent id identifies the card.
 */
export function webTabsMessageIdOf(message: ChannelMessage): string {
  const page = message.web
  const channelKey =
    page?.goalId ?? message.goalId ?? page?.conversationId ?? `${message.to.kind}:${message.to.id}`
  return `web-tabs:${channelKey}:${page?.agentId ?? message.from.id}`
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

function channelOf(scope: string): 'user' | 'group' {
  return scope.startsWith('group:') ? 'group' : 'user'
}

function goalIdOf(scope: string): string | null {
  // Length of the prefix, not a magic number: 'role:' is 5 chars, 'group:' is 6. Getting this
  // wrong leaves a leading ':' in the goalId, and the group feed (filtered by exact goal id)
  // silently drops the page message.
  return scope.startsWith('group:') ? scope.slice('group:'.length) || null : null
}

function conversationIdOf(scope: string): string | null {
  return scope.startsWith('role:') ? scope.slice('role:'.length) || null : null
}

/** Build the envelope. No text: the bubble body is the browser canvas, not a sentence. */
export function buildWebPageMessage(input: {
  id: string
  scope: string
  agentId: string
  agentName: string
  url: string
  title: string
  tabId?: string
  ts: number
  threadId?: string
  conversationId?: string
  role?: string
}): ChannelMessage {
  const channel = channelOf(input.scope)
  const goalId = goalIdOf(input.scope)
  return {
    id: input.id,
    kind: channel,
    direction: 'out',
    from: peerOf('agent', input.agentId, input.agentName),
    to: channel === 'group' ? { kind: 'group', id: GROUP_PEER_ID, name: '' } : userPeer(),
    text: '',
    ts: input.ts,
    web: {
      url: input.url,
      title: input.title,
      agentId: input.agentId,
      alive: true,
      ...(input.tabId ? { tabId: input.tabId } : {}),
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      ...(input.role ? { role: input.role } : {}),
      ...(goalId ? { goalId } : {}),
    },
    ...(goalId ? { goalId } : {}),
    ...(input.threadId ? { threadId: input.threadId } : {}),
  }
}

/** Keep what the card already reported (screenshots, handoff) and refresh the live fields. */
function mergeWeb(prev: WebPageField | undefined, next: WebPageField | undefined): WebPageField | undefined {
  if (!prev) return next
  if (!next) return prev
  const merged = { ...prev, ...next }
  // A fresh live open takes the guest back into a message card (e.g. another channel claims it).
  if (next.alive === true) delete merged.inTab
  return merged
}

/** Write one page message into a role conversation's channel log (replace by id, else append). */
function putInRoleChannels(convId: string, message: ChannelMessage): void {
  updateLiveLearnStore((store) => {
    if (!store.conversations.some((c) => c.id === convId)) return store
    const conversations = store.conversations.map((c) => {
      if (c.id !== convId) return c
      const list = c.channels ?? []
      const exists = list.some((m) => m.id === message.id)
      const channels = exists
        ? list.map((m) => (m.id === message.id ? { ...message, web: mergeWeb(m.web, message.web) } : m))
        : [...list, message]
      return { ...c, channels: channels.slice(-200), updatedAt: Date.now() }
    })
    return { ...store, conversations }
  })
}

/**
 * Record that an agent opened a page: register the live instance and persist the message.
 *
 * Re-opening the same URL in the same channel **replaces** the existing card (same id), so a retry
 * or a re-navigation does not stack identical bubbles.
 */
export function openWebPageMessage(input: {
  scope: string
  agentId: string
  agentName: string
  url: string
  tabId?: string
  threadId?: string
  /** Conversation the runtime runs in (role chats); lets the control strip report back */
  conversationId?: string
  /** Role voice that owns the page */
  role?: string
}): { messageId: string; url: string } {
  const url = input.url.trim()
  const messageId = webPageMessageId(input.scope, url)
  const page = noteEmbeddedWebPage({
    scope: input.scope,
    id: messageId,
    agentId: input.agentId,
    agentName: input.agentName,
    ...(input.tabId ? { tabId: input.tabId } : {}),
    url,
  })
  const message = buildWebPageMessage({
    id: messageId,
    scope: input.scope,
    agentId: input.agentId,
    agentName: input.agentName,
    url,
    title: hostOf(url),
    ...(input.tabId ? { tabId: input.tabId } : {}),
    ts: page.ts,
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.conversationId ?? conversationIdOf(input.scope) ? { conversationId: input.conversationId ?? conversationIdOf(input.scope)! } : {}),
    ...(input.role ? { role: input.role } : {}),
  })
  const convId = conversationIdOf(input.scope)
  if (convId) putInRoleChannels(convId, message)
  const groupGoalId = goalIdOf(input.scope)
  if (groupGoalId) putInGroupThread(message)
  return { messageId, url }
}

/** Group channel: same replace-by-id rule, so a re-open does not stack two cards for one page. */
function putInGroupThread(message: ChannelMessage): void {
  const current = getGroupChatMessages().find((m) => m.id === message.id)
  if (!current) {
    appendGroupMessage(message)
    return
  }
  // Keep whatever the card already reported (screenshots, handoff) and refresh the live fields.
  patchGroupMessage(message.id, { ...message, web: mergeWeb(current.web, message.web) })
}

/**
 * Merge a patch into the persisted `web` field of one message.
 *
 * Group messages live in the group chat store; role messages live in the conversation log. A page
 * message is only ever in one of them, so the group store is only touched when the role log did
 * not contain the id (`applyWebPatch` returns false).
 */
export function patchWebPageMessage(id: string, patch: Partial<WebPageField>): void {
  if (applyWebPatch(id, patch)) return
  const current = getGroupChatMessages().find((m) => m.id === id)
  if (!current) return
  const next = applyPatch(current.web, patch)
  if (!next) return
  patchGroupMessage(id, { web: next })
}

/**
 * A patch never clears the url (every caller starts from a message that already has one).
 *
 * A card can also arrive here with **no** `web` at all: logs written before the field was kept
 * across reloads (or normalized by an older whitelist) stored the id and nothing else. In that case
 * the patch is also the seed — the page comes back instead of leaving an empty row behind.
 */
function applyPatch(web: WebPageField | undefined, patch: Partial<WebPageField>): WebPageField | undefined {
  // Nothing to graft onto and nothing to seed with: leave a legacy empty row alone instead of
  // inventing a card with no url (which would render as a broken bubble).
  if (!web && !patch.url) return undefined
  const base: WebPageField = web ?? { url: patch.url! }
  const merged = { ...base, ...patch }
  return { ...merged, url: merged.url ?? '' }
}

function applyWebPatch(id: string, patch: Partial<WebPageField>): boolean {
  let touched = false
  updateLiveLearnStore((store) => {
    let hit = false
    const conversations = store.conversations.map((c) => {
      if (!c.channels?.some((m) => m.id === id)) return c
      hit = true
      return {
        ...c,
        channels: c.channels.map((m) => {
          if (m.id !== id) return m
          const next = applyPatch(m.web, patch)
          return next ? { ...m, web: next } : m
        }),
        updatedAt: Date.now(),
      }
    })
    if (!hit) return store
    touched = true
    return { ...store, conversations }
  })
  return touched
}

/** Find the persisted page message that owns a live tab. */
export function webPageMessageIdOfTab(tabId: string): string | null {
  return livePageByTab(tabId)?.id ?? null
}

/**
 * The card that owns this tab, searched in every channel.
 *
 * A tab is opened once and then driven by whichever turn happens to be running — a role turn, its
 * work layer, or a run resumed after a handoff. If each of those posted its own card under its own
 * scope, the same page would show up twice (once in the group it came from, once in the private
 * chat) and both would look half-alive. So the card is looked up **by tab** and reused.
 *
 * The live registry answers within one app session; the persisted logs answer after a restart,
 * where the tab id is still recorded on the old dead message.
 */
export function findWebPageMessageByTab(tabId: string): { message: ChannelMessage; scope: string } | null {
  const live = livePageByTab(tabId)
  if (live) {
    const message = findMessageById(live.id)
    if (message) return { message, scope: live.scope }
    return null
  }
  const group = getGroupChatMessages().find((m) => m.web?.tabId === tabId)
  if (group) {
    const goalId = group.goalId ?? group.web?.goalId
    return goalId ? { message: group, scope: groupPageScope(goalId) } : null
  }
  for (const conversation of liveLearnStore()?.conversations ?? []) {
    const hit = conversation.channels?.find((m) => m.web?.tabId === tabId)
    if (hit) return { message: hit, scope: rolePageScope(conversation.id) }
  }
  return null
}

function findMessageById(id: string): ChannelMessage | null {
  const group = getGroupChatMessages().find((m) => m.id === id)
  if (group) return group
  for (const conversation of liveLearnStore()?.conversations ?? []) {
    const hit = conversation.channels?.find((m) => m.id === id)
    if (hit) return hit
  }
  return null
}

/**
 * Re-attach an existing card to a (re)opened tab: the live instance goes back into the registry and
 * the card is refreshed in place, in the channel it was first posted to.
 */
export function reviveWebPageMessage(input: {
  messageId: string
  scope: string
  agentId: string
  agentName: string
  tabId: string
  url: string
  conversationId?: string
  role?: string
}): void {
  noteEmbeddedWebPage({
    scope: input.scope,
    id: input.messageId,
    agentId: input.agentId,
    agentName: input.agentName,
    tabId: input.tabId,
    url: input.url,
  })
  patchWebPageMessage(input.messageId, {
    url: input.url,
    tabId: input.tabId,
    alive: true,
    agentId: input.agentId,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    ...(input.role ? { role: input.role } : {}),
  })
}

/**
 * Hand a card back to history without closing the tab's guest: the page moved to another channel
 * (the same tab opened again from a different group / chat), so it keeps its screenshot and stops
 * claiming the live instance. `isLiveWebPage` turns false on its own because the registry now
 * points at the new card.
 */
export function retireWebPageMessage(id: string): void {
  patchWebPageMessage(id, { alive: false, tabId: undefined, inTab: false, closedAt: Date.now() })
  // Release the volatile record too: the tab is about to be claimed by the new channel's card, and
  // two live records for one tab would fight over `isLiveWebPage`.
  dismissEmbeddedWebPage(id)
}

/**
 * The live instance is gone (tab closed / page closed by the agent): keep the message, drop the tab
 * id so nothing tries to mount a dead guest, and keep the last screenshot as the placeholder.
 *
 * `closedAt` is what makes the card **move to where it ended up**: opened at message 2, closed after
 * message 3, it belongs after 3 — not back up between 1 and 3.
 */
export function closeWebPageInstance(tabId: string, lastShot?: string): void {
  const page = livePageByTab(tabId)
  if (!page) return
  patchWebPageMessage(page.id, {
    alive: false,
    tabId: undefined,
    closedAt: Date.now(),
    ...(lastShot ? { lastShot } : {}),
  })
  dismissEmbeddedWebPage(page.id)
}

/** True while this message still owns a mounted browser instance. */
export function isLiveWebPage(message: ChannelMessage): boolean {
  const web = message.web
  if (!web?.alive || !web.tabId) return false
  return livePageByTab(web.tabId)?.id === message.id
}

/**
 * One browser card for all live pages of the same agent in this channel.
 *
 * The individual page messages stay untouched in the log; this is a render-only envelope the list
 * draws instead. Its id is stable per agent + channel so adding a tab does not remount the guests
 * already inside (keepalive), and a tab closing only removes its own pane.
 */
function buildWebTabsMessage(pages: ChannelMessage[]): ChannelMessage {
  const first = pages[0]
  const base: ChannelMessage = { ...first }
  delete base.web
  delete base.webTabs
  return {
    ...base,
    id: webTabsMessageIdOf(first),
    text: '',
    ts: pages.reduce((latest, page) => Math.max(latest, page.ts), first.ts),
    webTabs: pages.flatMap((page) =>
      page.web ? [{ messageId: page.id, page: page.web }] : [],
    ),
  }
}

/**
 * Where a page card sits in the list.
 *
 * - **live**: all live pages of one agent are folded into a single tabbed browser card, always at
 *   the end (the reader is watching those pages while the conversation grows above them).
 * - **closed**: at the moment it closed (`closedAt`), so a card opened at message 2 and closed after
 *   message 3 reads 1, 3, 2 instead of snapping back between 1 and 3. A closed card is an ordinary
 *   message again, so it can join a card stack with its neighbours.
 * - **legacy** cards without `closedAt` keep their original slot.
 *
 * Only the cards move: every other row keeps its position in the array (a full re-sort by `ts`
 * would reorder anything with an equal or missing timestamp). A settled card is spliced in front of
 * the first row that is newer than its close time.
 */
export function pinLiveWebPages(messages: ChannelMessage[]): ChannelMessage[] {
  const liveGroups = new Map<string, ChannelMessage[]>()
  const settled: { message: ChannelMessage; at: number }[] = []
  const out: ChannelMessage[] = []
  for (const message of messages) {
    if (isLiveWebPage(message)) {
      const key = webTabsMessageIdOf(message)
      const group = liveGroups.get(key)
      if (group) group.push(message)
      else liveGroups.set(key, [message])
      continue
    }
    const at = message.web?.closedAt
    if (typeof at === 'number') {
      settled.push({ message, at })
      continue
    }
    out.push(message)
  }
  if (!liveGroups.size && !settled.length) return messages
  for (const { message, at } of settled) {
    const idx = out.findIndex((m) => m.ts > at)
    if (idx < 0) out.push(message)
    else out.splice(idx, 0, message)
  }
  const live = [...liveGroups.values()].map(buildWebTabsMessage)
  return [...out, ...live]
}

/** The message a handoff/intervention belongs to, for the UI. */
export function webFieldOf(message: ChannelMessage): WebPageField | null {
  return message.web ?? null
}

/** Placeholder used by the card while it has no screenshot yet. */
export function webPageDeadTitle(message: ChannelMessage): string {
  return message.web?.title?.trim() || hostOf(message.web?.url ?? '')
}