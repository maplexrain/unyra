/**
 * Uniqueness guard for the thinking tier: the only tier in the whole app is the global
 * slider (ai/settings effort); workflows no longer bind a tier (the three-state config was
 * removed) — once the tier flips, the provider may swap its whole cache engine, and a
 * conversation that already has context misses everything next round (root cause of the
 * steep drop confirmed in the 2026-10-25 test).
 *
 * So a manual tier switch needs a heads-up. This module is the decoupled point on both
 * sides: useAgent registers the probe for "is there a conversation that already carries
 * context" (it owns all session data), LearnWorkspace registers the reminder outlet
 * (toast), and ModelPicker asks once and calls out when the tier actually changes — no
 * prop drilling.
 */
import type { ReasoningEffort } from '../ai/types'

type ContextProbe = () => boolean
type EffortNotice = (next: ReasoningEffort, prev: ReasoningEffort) => void

let contextProbe: ContextProbe | null = null
let notice: EffortNotice | null = null

/** useAgent registers / deregisters (no dangling closure on unmount) */
export function setEffortContextProbe(fn: ContextProbe | null): void {
  contextProbe = fn
}

/** LearnWorkspace registers / deregisters the reminder outlet (toast follows its own lifecycle) */
export function setEffortNotice(fn: EffortNotice | null): void {
  notice = fn
}

/** ModelPicker calls this when the tier actually changes: remind only when a conversation with context exists */
export function effortSwitched(next: ReasoningEffort, prev: ReasoningEffort): void {
  if (!notice) return
  if (contextProbe && !contextProbe()) return
  notice(next, prev)
}
