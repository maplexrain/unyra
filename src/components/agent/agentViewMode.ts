/**
 * The agent page's 'chat / thinking' view state (shared globally).
 *
 * It used to live in each AgentPanel's local state: switching to another agent would fall back
 * to the default chat layer, and the user had to switch each agent again. Here it is a
 * module-level singleton; every panel subscribes to the same value. Within one session,
 * switching agents keeps the current layer, and after refresh it remembers the last layer.
 */
import { useSyncExternalStore } from 'react'

export type AgentViewMode = 'chat' | 'mind'

const STORAGE_KEY = 'moji:agent:viewMode'

function read(): AgentViewMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'mind' ? 'mind' : 'chat'
  } catch {
    return 'chat'
  }
}

let current: AgentViewMode = read()
const listeners = new Set<() => void>()

export function getAgentViewMode(): AgentViewMode {
  return current
}

export function subscribeAgentViewMode(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setAgentViewMode(mode: AgentViewMode): void {
  if (current === mode) return
  current = mode
  try {
    localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    // Stealth mode / storage disabled: the in-memory state still applies
  }
  for (const listener of listeners) listener()
}

/** AgentPanel subscribes to the global view state; every agent shares the same layer */
export function useAgentViewMode(): AgentViewMode {
  return useSyncExternalStore(subscribeAgentViewMode, getAgentViewMode, getAgentViewMode)
}
