/**
 * Event bus for live split-pane preview: two broadcasts — toggle and swap the two columns.
 *
 * Kept as its own file because it only exports functions; mixing it into a component file would
 * trigger react(only-export-components) (fast refresh only recognizes pure component files).
 * The Vim :preview command (lib/vimCommands), the preview button in the doc float group
 * (DocFloat), and shortcuts everywhere all announce from here; each LiveSplitPreview instance
 * subscribes on its own. Unmounted instances that missed a broadcast read their state back from
 * localStorage on remount (see LiveSplitPreview's loadPreviewState).
 *
 * Broadcasts can be **addressed** (key = LiveSplitPreview's storageKey): once editors are
 * persisted, every document's editor stays in the DOM, so actions like 'auto-expand the split
 * when the study doc enters edit mode' should only hit the current document. An addressed
 * broadcast only matches the instance whose storageKey matches; do not flip the split state the
 * user collapsed in other tabs. Unaddressed = broadcast to everyone (the old :preview semantics).
 */

type PreviewToggleListener = (forceState?: boolean, key?: string) => void
const previewListeners = new Set<PreviewToggleListener>()

/** Toggle split-pane preview (forceState omitted = each instance flips itself; a key = only that instance). */
export function toggleEditorPreview(forceState?: boolean, key?: string): void {
  for (const listener of previewListeners) {
    listener(forceState, key)
  }
}

export function subscribeEditorPreview(listener: PreviewToggleListener): () => void {
  previewListeners.add(listener)
  return () => {
    previewListeners.delete(listener)
  }
}

/**
 * Broadcast that swaps the edit and preview columns (Vim :preview switch): kept separate from the
 * toggle broadcast because it does not change whether the preview is open, only left-right.
 * Folding it into the toggle listener would twist the signature and semantics.
 */
const previewSwapListeners = new Set<() => void>()

export function swapEditorPreview(): void {
  for (const listener of previewSwapListeners) {
    listener()
  }
}

export function subscribeEditorPreviewSwap(listener: () => void): () => void {
  previewSwapListeners.add(listener)
  return () => {
    previewSwapListeners.delete(listener)
  }
}
