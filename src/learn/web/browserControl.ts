/**
 * Who is driving an agent browser tab, and what happens when the agent needs the person to take
 * over.
 *
 * Two distinct situations share one strip drawn under the page:
 *
 * 1. **Handoff** (`api.browser.handoff`): the agent cannot finish on its own — a login, a captcha, a
 *    payment confirmation — so it posts a request under the page (title + what it needs) and returns
 *    at once. The run loop then **parks** at the next hop boundary (`handoffPendingFor`), which is
 *    what makes "stop the loop" safe: nothing is streaming any more, and no promise is left holding
 *    the turn for minutes. Continue (or a message) wakes it up again.
 * 2. **The person takes control** of their own accord: the request is granted only after the
 *    current hop/turn finishes (never mid-stream), the agent is barred from touching that page, and
 *    a note goes into the conversation context so the next turn knows what happened.
 *
 * A voluntary message from the person ends the intervention: control returns to the agent
 * automatically, and any waiting handoff is settled as cancelled, so nothing stays stuck.
 */
import type { ChannelMessage } from '../../agent/types'
import { getRoleWorkDispatcher } from '../roleWork/dispatch'
import { peerOf, userPeer } from '../roleWork/channels'
import type { AgentProfileId } from '../../agent/agentProfile'
import { releaseInteractiveIntervention } from '../interactive/runtime'

export type BrowserControlOwner = 'agent' | 'user'

export interface HandoffRequest {
  /** Persisted page message id (see webPageMessages) */
  messageId: string
  tabId: string
  conversationId: string
  goalId?: string
  /** Role whose runtime parked on this request (needed to wake it up again) */
  role?: string
  url?: string
  title: string
  description: string
  requestedAt: number
  settledAt?: number
  status: 'pending' | 'done' | 'cancelled'
}

interface ControlRecord {
  owner: BrowserControlOwner
  /** Control was asked for while the agent was busy: granted as soon as the turn closes */
  pending: boolean
  conversationId?: string
  role?: string
  goalId?: string
  url?: string
  title?: string
}

const control = new Map<string, ControlRecord>()
const handoffs = new Map<string, HandoffRequest>()
const listeners = new Set<() => void>()

let snapshotVersion = 0

function emit(): void {
  snapshotVersion++
  for (const listener of listeners) listener()
}

export function subscribeBrowserControl(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Bumped on every change so `useSyncExternalStore` consumers re-render */
export function browserControlVersion(): number {
  return snapshotVersion
}

export function controlOf(tabId: string): BrowserControlOwner {
  return control.get(tabId)?.owner ?? 'agent'
}

export function controlPending(tabId: string): boolean {
  return Boolean(control.get(tabId)?.pending)
}

export function agentHasControl(tabId: string): boolean {
  return controlOf(tabId) === 'agent' && !controlPending(tabId)
}

/** Gate for every browser.* action: the agent must not fight the person for the page. */
export function assertAgentControl(tabId: string): void {
  if (controlOf(tabId) === 'user') {
    throw new Error(
      'The user has control of this page right now (they are interacting with it by hand). Do not drive it: ' +
        'wait for them to hand control back, or ask with api.browser.handoff({ title, description }) if you need something done.',
    )
  }
}

/** Person pressed "Take control". If the agent is mid-turn the grant waits; see grantIfIdle. */
export function requestControl(
  tabId: string,
  opts?: {
    conversationId?: string
    role?: string
    goalId?: string
    url?: string
    title?: string
    /** Read at click time: while true the grant is held until the turn closes */
    agentBusy?: boolean
  },
): void {
  const current = control.get(tabId)
  if (current?.owner === 'user' && !current.pending) return
  const next: ControlRecord = {
    owner: 'agent',
    pending: true,
    ...(opts?.conversationId ? { conversationId: opts.conversationId } : {}),
    ...(opts?.role ? { role: opts.role } : {}),
    ...(opts?.goalId ? { goalId: opts.goalId } : {}),
    ...(opts?.url ? { url: opts.url } : {}),
    ...(opts?.title ? { title: opts.title } : {}),
  }
  control.set(tabId, next)
  emit()
  if (!opts?.agentBusy) grantControl(tabId)
}

/** Grant the held request (idle now). Idempotent. */
export function grantControl(tabId: string): void {
  const current = control.get(tabId)
  if (!current?.pending) return
  control.set(tabId, { ...current, owner: 'user', pending: false })
  emit()
  // The agent may be looking at this page right now: tell its context who is driving.
  notifyOf(current, 'taken')
}

/** Called by the host when a turn closes: everyone waiting on an idle agent gets the page. */
export function grantPendingControls(conversationId?: string): string[] {
  const granted: string[] = []
  for (const [tabId, record] of control) {
    if (!record.pending) continue
    if (conversationId && record.conversationId && record.conversationId !== conversationId) continue
    control.set(tabId, { ...record, owner: 'user', pending: false })
    notifyOf(record, 'taken')
    granted.push(tabId)
  }
  if (granted.length) emit()
  return granted
}

/** Person pressed "Return control" (or their message ended the intervention). */
export function returnControl(tabId: string, opts?: { silent?: boolean }): void {
  const current = control.get(tabId)
  if (!current) return
  control.set(tabId, { ...current, owner: 'agent', pending: false })
  emit()
  // A message of their own already tells the agent what happened; only the button needs a note.
  if (!opts?.silent) notifyOf(current, 'returned')
}

function notifyOf(record: ControlRecord, kind: 'taken' | 'returned'): void {
  if (!record.conversationId || !record.url) return
  injectBrowserNote({
    conversationId: record.conversationId,
    ...(record.role ? { role: record.role as AgentProfileId } : {}),
    ...(record.goalId ? { goalId: record.goalId } : {}),
    text: browserNoteText({ url: record.url, ...(record.title ? { title: record.title } : {}), kind }),
  })
}

/** Every tab of one conversation that the person currently holds. */
export function userHeldTabs(conversationId?: string): string[] {
  const out: string[] = []
  for (const [tabId, record] of control) {
    if (record.owner !== 'user') continue
    if (conversationId && record.conversationId && record.conversationId !== conversationId) continue
    out.push(tabId)
  }
  return out
}

/**
 * The person sent a message: that ends any intervention on this conversation. Control goes back to
 * the agent and a waiting handoff is settled as cancelled (the agent is told the person typed
 * instead of doing the task).
 */
export function releaseIntervention(conversationId?: string): void {
  // A real message also ends any waiting free-form card; the card's own note explains why.
  releaseInteractiveIntervention(conversationId)
  // Control is a per-tab UI fact: any real message ends it, wherever it was typed.
  for (const tabId of userHeldTabs()) returnControl(tabId, { silent: true })
  for (const record of [...handoffs.values()]) {
    if (record.status !== 'pending') continue
    if (conversationId && record.conversationId !== conversationId) continue
    settleHandoff(record.messageId, 'cancelled')
    // The parked runtime is woken by the message itself; this note only tells it why the request ended.
    injectBrowserNote({
      conversationId: record.conversationId,
      ...(record.goalId ? { goalId: record.goalId } : {}),
      ...(record.role ? { role: record.role as AgentProfileId } : {}),
      text:
        'The user answered by typing a message instead of finishing the browser task, so the request was dropped and ' +
        'control returned to you. Read their message, and do not repeat the same request unless it is still needed.',
    })
  }
}

export function handoffOf(tabId: string): HandoffRequest | null {
  for (const record of handoffs.values()) if (record.tabId === tabId && record.status === 'pending') return record
  return null
}

export function pendingHandoffOfMessage(messageId: string): HandoffRequest | null {
  const record = handoffs.get(messageId)
  return record && record.status === 'pending' ? record : null
}

/** Short note injected into the conversation so the next turn knows who is driving the page. */
export function browserNoteText(input: { url: string; title?: string; kind: 'taken' | 'returned' | 'done' | 'cancelled' }): string {
  const what = input.title?.trim() || input.url
  switch (input.kind) {
    case 'taken':
      return `[Browser intervention] The user took control of the browser page "${what}" (${input.url}) to operate it by hand. You no longer have control: do not drive that page, and wait until they hand it back or send you a message.`
    case 'returned':
      return `[Browser intervention] The user returned control of the browser page "${what}" (${input.url}) to you. You may drive it again; re-read the page (index/text) before acting, the user may have changed it.`
    case 'done':
      return `[Browser intervention] The user finished the task you asked for on "${what}" (${input.url}) and clicked Continue. Control is back with you; re-read the page before acting.`
    default:
      return `[Browser intervention] The user did not finish the task on "${what}" (${input.url}); the request was dropped. Do not assume the page changed.`
  }
}

/** Inject a context-only note (no channel bubble, no turn start): the agent learns on its next hop. */
export function injectBrowserNote(input: {
  conversationId?: string
  goalId?: string
  role?: AgentProfileId
  text: string
}): void {
  const convId = input.conversationId
  if (!convId) return
  const dispatcher = getRoleWorkDispatcher()
  if (!dispatcher?.appendSilentInbound) return
  const envelope: ChannelMessage = {
    id: crypto.randomUUID(),
    kind: 'user',
    direction: 'in',
    from: userPeer(),
    to: peerOf('agent', input.role ?? 'tutor', 'agent'),
    text: input.text,
    ts: Date.now(),
  }
  dispatcher.appendSilentInbound(
    {
      conversationId: convId,
      role: input.role ?? 'tutor',
      text: input.text,
      envelopeId: envelope.id,
      stamp: { channel: 'user', ts: Date.now(), from: envelope.from, to: envelope.to, envelopeId: envelope.id },
      hidden: true,
      mark: 'Browser',
      ...(input.goalId ? { goalId: input.goalId } : {}),
    },
    envelope,
  )
}

/**
 * The agent asks the person to do something in a live page.
 *
 * **Does not block the tool call.** The request is recorded and the page is handed over at once; the
 * runtime then parks at the next hop boundary (see `handoffPendingFor`, checked by the run loop),
 * so nothing that is already streaming is cut off, and nothing is left holding a promise for
 * minutes. `continueHandoff` (Continue) or a message from the person resumes it.
 */
export function postHandoff(input: {
  messageId: string
  tabId: string
  conversationId: string
  goalId?: string
  role?: string
  url?: string
  title: string
  description: string
}): HandoffRequest {
  const record: HandoffRequest = {
    messageId: input.messageId,
    tabId: input.tabId,
    conversationId: input.conversationId,
    ...(input.goalId ? { goalId: input.goalId } : {}),
    ...(input.role ? { role: input.role } : {}),
    ...(input.url ? { url: input.url } : {}),
    title: input.title,
    description: input.description,
    requestedAt: Date.now(),
    status: 'pending',
  }
  handoffs.set(input.messageId, record)
  // The person has to be able to touch the page: hand it over right away.
  control.set(input.tabId, {
    owner: 'user',
    pending: false,
    conversationId: input.conversationId,
    ...(input.role ? { role: input.role } : {}),
    ...(input.goalId ? { goalId: input.goalId } : {}),
    ...(input.url ? { url: input.url } : {}),
    ...(input.title ? { title: input.title } : {}),
  })
  emit()
  return record
}

/**
 * Is a handoff waiting for this conversation? The run loop asks this at every hop boundary and ends
 * the turn when true — "park the runtime", not "kill the request".
 */
export function handoffPendingFor(conversationId?: string | null): boolean {
  if (!conversationId) return false
  for (const record of handoffs.values()) {
    if (record.status === 'pending' && record.conversationId === conversationId) return true
  }
  return false
}

/** Continue was pressed (or the intervention ended some other way). Idempotent. */
export function settleHandoff(messageId: string, status: 'done' | 'cancelled'): HandoffRequest | null {
  const record = handoffs.get(messageId)
  if (!record || record.status !== 'pending') return record ?? null
  handoffs.set(messageId, { ...record, status, settledAt: Date.now() })
  if (record.tabId) control.set(record.tabId, { owner: 'agent', pending: false })
  emit()
  return handoffs.get(messageId) ?? record
}

/**
 * The person pressed Continue on a handoff: settle it as done and **wake the runtime**. A parked run
 * cannot wake itself, so this starts the next turn with the note as a hidden instruction; if the run
 * is somehow still going, the note alone lands in its context and the loop picks it up.
 */
export function continueHandoff(messageId: string): void {
  const before = handoffs.get(messageId)
  if (!before || before.status !== 'pending') return
  const record = settleHandoff(messageId, 'done') ?? before
  const text = browserNoteText({
    url: record.url ?? '',
    ...(record.title ? { title: record.title } : {}),
    kind: 'done',
  })
  const conversationId = record.conversationId
  if (!conversationId) return
  const dispatcher = getRoleWorkDispatcher()
  if (!dispatcher) return
  if (dispatcher.isConversationRunning(conversationId)) {
    injectBrowserNote({
      conversationId,
      ...(record.goalId ? { goalId: record.goalId } : {}),
      ...(record.role ? { role: record.role as AgentProfileId } : {}),
      text,
    })
    return
  }
  const woken = dispatcher.startInjectedRoleTurn?.({
    conversationId,
    ...(record.role ? { role: record.role as AgentProfileId } : {}),
    ...(record.goalId ? { goalId: record.goalId } : {}),
    text,
    mark: 'Browser',
  })
  if (!woken) {
    injectBrowserNote({
      conversationId,
      ...(record.goalId ? { goalId: record.goalId } : {}),
      ...(record.role ? { role: record.role as AgentProfileId } : {}),
      text,
    })
  }
}

/** Test hook: forget all control/handoff state. */
export function resetBrowserControl(): void {
  control.clear()
  handoffs.clear()
  emit()
}