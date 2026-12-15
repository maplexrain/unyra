import { triggerShortcutAction } from './shortcuts'

/**
 * Global wiring for 'focus the mentor input, expand the sidebar, and send a message':
 *
 * Used by the Vim :agent colon command and call sites elsewhere.
 */
let target: (() => void) | null = null
let agentToggle: (() => void) | null = null
let agentExpand: (() => void) | null = null
let messageSender: ((msg: string) => void) | null = null
let pendingMessage: string | null = null

/** Register the focus implementation; returns an identity-checked cleanup function (pass null to unregister) */
export function setAgentFocusHandler(fn: (() => void) | null): () => void {
  target = fn
  return () => {
    if (fn && target === fn) target = null
  }
}

/** Request moving the caret into the input; returns whether someone actually handled it */
export function focusAgentInput(): boolean {
  if (!target) return false
  target()
  return true
}

/** Register the sidebar expand/toggle implementation (usually injected by LearnWorkspace) */
export function setAgentToggleHandler(handlers: { toggle?: () => void; expand?: () => void } | null): void {
  agentToggle = handlers?.toggle ?? null
  agentExpand = handlers?.expand ?? null
}

/** Register the message-send implementation (usually injected by Composer); returns an identity-checked cleanup function */
export function setAgentMessenger(fn: ((msg: string) => void) | null): () => void {
  messageSender = fn
  if (messageSender && pendingMessage) {
    const msg = pendingMessage
    pendingMessage = null
    messageSender(msg)
  }
  return () => {
    if (fn && messageSender === fn) messageSender = null
  }
}

/** Toggle the mentor panel expanded / collapsed */
export function toggleAgentPanel(): boolean {
  if (agentToggle) {
    agentToggle()
    return true
  }
  return triggerShortcutAction('agent.focus')
}

/** Ensure the mentor panel is expanded */
export function expandAgentPanel(): void {
  if (agentExpand) {
    agentExpand()
  } else {
    toggleAgentPanel()
  }
}

/** Send a message directly to the mentor (auto-expands the sidebar and submits) */
export function sendAgentMessage(msg: string): boolean {
  expandAgentPanel()
  focusAgentInput()

  if (messageSender) {
    messageSender(msg)
    return true
  }

  pendingMessage = msg
  return true
}
