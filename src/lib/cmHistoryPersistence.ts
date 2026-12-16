import { historyField } from '@codemirror/commands'
import { EditorState, type Extension } from '@codemirror/state'

/**
 * CodeMirror 6 editor undo-stack persistence and debounced save module.
 *
 * Core design:
 * 1. Deep persistence: serialize and deserialize with CodeMirror's official historyField,
 *    keeping the full undo / redo step count;
 * 2. Millisecond-level debounced save: the debounce timer resets while the user types,
 *    persisting silently after a 400ms pause;
 * 3. Immediate flush: flush pending data on unmount or blur to ensure zero lost steps;
 * 4. Fault tolerance and capacity guard: keep at most 150 history steps, with LRU eviction
 *    to prevent localStorage bloat.
 */

const STORAGE_PREFIX = 'unyra:cm-hist:'
const LRU_KEY = 'unyra:cm-hist-lru'
const MAX_SAVED_ENTRIES = 50
const MAX_HISTORY_ITEMS = 150

interface SerializedHistoryPayload {
  version: number
  updatedAt: number
  history: any
  selection?: any
}

const pendingTimers = new Map<string, { timer: any; state: EditorState }>()

function safeGetLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
    if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
      return (globalThis as any).localStorage
    }
  } catch {
    // Ignore safe sandbox or environments without permission
  }
  return null
}

/** Update the LRU index key */
function updateLruIndex(key: string) {
  const storage = safeGetLocalStorage()
  if (!storage) return
  try {
    const raw = storage.getItem(LRU_KEY)
    let list: string[] = raw ? JSON.parse(raw) : []
    list = [key, ...list.filter((k) => k !== key)]
    if (list.length > MAX_SAVED_ENTRIES) {
      const evicted = list.slice(MAX_SAVED_ENTRIES)
      for (const k of evicted) {
        storage.removeItem(STORAGE_PREFIX + k)
      }
      list = list.slice(0, MAX_SAVED_ENTRIES)
    }
    storage.setItem(LRU_KEY, JSON.stringify(list))
  } catch {
    // Ignore exceptions
  }
}

/**
 * Save the editor's undo stack state directly.
 */
export function saveEditorHistory(key: string, state: EditorState): void {
  if (!key) return
  const storage = safeGetLocalStorage()
  if (!storage) return

  try {
    const serialized = state.toJSON({ history: historyField })
    if (!serialized || !serialized.history) return

    const hist = serialized.history
    // Capacity guard: truncate excessive history, keeping only the most recent MAX_HISTORY_ITEMS steps
    if (Array.isArray(hist.done) && hist.done.length > MAX_HISTORY_ITEMS) {
      hist.done = hist.done.slice(hist.done.length - MAX_HISTORY_ITEMS)
    }
    if (Array.isArray(hist.undone) && hist.undone.length > MAX_HISTORY_ITEMS) {
      hist.undone = hist.undone.slice(hist.undone.length - MAX_HISTORY_ITEMS)
    }

    const payload: SerializedHistoryPayload = {
      version: 1,
      updatedAt: Date.now(),
      history: hist,
      selection: serialized.selection,
    }

    storage.setItem(STORAGE_PREFIX + key, JSON.stringify(payload))
    updateLruIndex(key)
  } catch {
    // Ignore defensively (e.g. quota exceeded)
  }
}

/**
 * Restore and create an EditorState from persisted history; standard fallback if there is no
 * valid history.
 */
export function createRestoredEditorState(
  doc: string,
  extensions: Extension[],
  historyData: any,
): EditorState {
  if (historyData) {
    try {
      const selection =
        historyData.selection || { ranges: [{ anchor: 0, head: 0 }], main: 0 }
      return EditorState.fromJSON(
        {
          doc,
          selection,
          history: historyData.history || historyData,
        },
        { extensions },
        { history: historyField },
      )
    } catch {
      // Defensive fallback
    }
  }
  return EditorState.create({ doc, extensions })
}

/**
 * Debounced save of undo state (default 400ms).
 */
export function debouncedSaveEditorHistory(key: string, state: EditorState, delayMs = 400): void {
  if (!key) return
  const existing = pendingTimers.get(key)
  if (existing) {
    clearTimeout(existing.timer)
  }

  const timer = setTimeout(() => {
    pendingTimers.delete(key)
    saveEditorHistory(key, state)
  }, delayMs)

  pendingTimers.set(key, { timer, state })
}

/**
 * Flush and persist the given (or all) pending undo states immediately.
 */
export function flushEditorHistory(key?: string): void {
  if (key) {
    const entry = pendingTimers.get(key)
    if (entry) {
      clearTimeout(entry.timer)
      pendingTimers.delete(key)
      saveEditorHistory(key, entry.state)
    }
  } else {
    for (const [k, entry] of pendingTimers.entries()) {
      clearTimeout(entry.timer)
      saveEditorHistory(k, entry.state)
    }
    pendingTimers.clear()
  }
}

/**
 * Read the persisted undo stack history.
 */
export function loadEditorHistory(key: string): SerializedHistoryPayload | null {
  if (!key) return null
  const storage = safeGetLocalStorage()
  if (!storage) return null

  try {
    const raw = storage.getItem(STORAGE_PREFIX + key)
    if (!raw) return null
    const payload: SerializedHistoryPayload = JSON.parse(raw)
    if (payload && payload.history) {
      return payload
    }
  } catch {
    // Corrupted-data tolerance
  }
  return null
}

/**
 * Clear the undo-stack cache for the given file.
 */
export function clearEditorHistory(key: string): void {
  if (!key) return
  const existing = pendingTimers.get(key)
  if (existing) {
    clearTimeout(existing.timer)
    pendingTimers.delete(key)
  }
  const storage = safeGetLocalStorage()
  if (storage) {
    storage.removeItem(STORAGE_PREFIX + key)
  }
}
