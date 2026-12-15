import {
  clearWorkMemories,
  createMemory,
  deleteMemory,
  updateMemory,
  type MemoryInput,
  type MemoryPatch,
} from '../../../learn/memory'
import type { LearnStore } from '../../../learn/types'

/** Host capabilities required by the memory write entry. */
export interface MemoryActionsDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
}

/*
 * The memory write entry (see learn/memory): **the target is supplied by the caller** — which
 * target holds working memory is decided by the goalId carried by the tab or the settings-page
 * selection, it does not drift with the active target; long-term memory spans targets and has no
 * ownership at all.
 *
 * All four callbacks are 'pure function + set': validation, cap and scope move live in
 * learn/memory; the UI only passes through what the user enters (same approach as workflows).
 */
export function useMemoryActions({ getLatest, set }: MemoryActionsDeps) {
  const memoryCreate = (input: MemoryInput) => {
    set(createMemory(getLatest(), input))
  }
  const memoryUpdate = (uuid: string, patch: MemoryPatch) => {
    set(updateMemory(getLatest(), uuid, patch))
  }
  const memoryDelete = (uuid: string) => {
    set(deleteMemory(getLatest(), uuid))
  }
  const memoryClearWork = (goalId: string) => {
    set(clearWorkMemories(getLatest(), goalId))
  }

  return { memoryCreate, memoryUpdate, memoryDelete, memoryClearWork }
}
