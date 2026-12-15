import { useMemo, useSyncExternalStore } from 'react'
import type { LearnStore } from '../../../learn/types'
import { binaryDirtySnapshot, subscribeBinaryDirty } from '../../../learn/binaryDocs'

/**
 * Unsaved dot on the tab bar: text drafts live in store.drafts; binary documents
 * (DOCX/EPUB) dirty state flows through a module-level subscription. Merged into one Set, the
 * tab bar only reads this one.
 */
export function useUnsavedTabIds(drafts: LearnStore['drafts']): Set<string> {
  const dirtyBinaryTabs = useSyncExternalStore(
    subscribeBinaryDirty,
    binaryDirtySnapshot,
    binaryDirtySnapshot,
  )
  return useMemo(
    () => new Set([...Object.keys(drafts), ...dirtyBinaryTabs]),
    [drafts, dirtyBinaryTabs],
  )
}
