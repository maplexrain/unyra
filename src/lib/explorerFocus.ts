/**
 * Global wiring for 'toggle the left explorer sidebar expanded / collapsed' (same pattern as
 * agentFocus):
 *
 * The sidebar's collapsed / expanded state (narrow bar ↔ full panel) lives inside ExplorerSidebar,
 * while the caller (the Vim :resources command) sits in the lib layer and cannot reach component
 * state — so a module-level wire: the sidebar registers its toggle action on mount, and the
 * command invokes it at any time.
 */
let toggler: (() => boolean) | null = null

/** Register the toggle implementation (injected by ExplorerSidebar); the return value is whether it is expanded after toggling. Pass null to unregister. */
export function setExplorerToggleHandler(fn: (() => boolean) | null): void {
  toggler = fn
}

/**
 * Toggle the explorer sidebar between narrow bar and full panel.
 * Returns the expanded state after toggling; returns null when the sidebar is not mounted (pure
 * reading scenarios) — callers can then report 'no one is listening'.
 */
export function toggleExplorer(): boolean | null {
  return toggler ? toggler() : null
}
