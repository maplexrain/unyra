/**
 * The **opening channel** for the Vim command cheat-sheet tab (same module-level wire as
 * agentFocus / explorerFocus): the opener (:vim / :cheat commands, in-page entries) cannot reach
 * the React components; here it registers the implementation injected by LearnWorkspace, and anyone
 * who wants to open the tab calls openVimPage.
 *
 * (It grew out of vimTutorState — the challenge dojo was removed along with the tutorial feature,
 * leaving only the command cheat-sheet in the tab, so the opening channel converged to a single
 * zero-arg version.)
 */

type VimPageOpener = () => void

let vimPageOpener: VimPageOpener | null = null

/** Register the tab opener (injected by useTabOpening); pass null to unregister. */
export function setVimPageOpener(fn: VimPageOpener | null): void {
  vimPageOpener = fn
}

/** Open the Vim command cheat-sheet tab (one global instance; opening from any entry switches to it); if no one listens, skip silently. */
export function openVimPage(): void {
  vimPageOpener?.()
}
