/**
 * terminalRegistry: global terminal session state and lifecycle registry.
 * Tracks the live state of terminal instances (running PID, current command, shell type,
 * serial number); the TabBar tab titles show the running command or serial dynamically and it
 * drives the running-state loading indicator.
 */

import type { LearnTab, ShellKind } from '../../learn/types/tabs'

export interface TerminalTabMeta {
  termId: string
  shell: ShellKind
  title: string
  runningPid: string | null
  currentCommand: string | null
}

const terminalStates = new Map<string, TerminalTabMeta>()
const listeners = new Set<(termId: string) => void>()

export function getTerminalMeta(termId: string): TerminalTabMeta | undefined {
  return terminalStates.get(termId)
}

export function setTerminalMeta(termId: string, meta: Partial<TerminalTabMeta>): void {
  const existing = terminalStates.get(termId) || {
    termId,
    shell: 'powershell',
    title: `${termId}: pwsh`,
    runningPid: null,
    currentCommand: null,
  }
  terminalStates.set(termId, { ...existing, ...meta })
  listeners.forEach((fn) => fn(termId))
}

export function unregisterTerminalMeta(termId: string): void {
  terminalStates.delete(termId)
  listeners.forEach((fn) => fn(termId))
}

export function subscribeTerminalMeta(fn: (termId: string) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Compute the next free terminal serial number (1, 2, 3...) */
export function getNextTerminalSeq(tabs: LearnTab[] = []): string {
  const used = new Set<number>()
  for (const t of tabs) {
    if (t.ref.kind === 'terminal') {
      const tid = (t.ref as any).termId
      const num = parseInt(tid, 10)
      if (!Number.isNaN(num)) {
        used.add(num)
      }
    }
  }
  for (const id of terminalStates.keys()) {
    const num = parseInt(id, 10)
    if (!Number.isNaN(num)) {
      used.add(num)
    }
  }
  let seq = 1
  while (used.has(seq)) {
    seq++
  }
  return String(seq)
}
