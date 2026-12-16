/**
 * Dirty flag and save bridge for binary documents (currently DOCX).
 *
 * Why it exists: text files have the `drafts` staging area, so useDocSaveFlow can block an
 * unsaved close when a tab closes. DOCX edit state lives inside the @docx-editor.dev instance
 * and cannot be stuffed into a string staging area; this module-level small table hands 'tab id
 * -> dirty or not + how to save' to the close flow, so DOCX goes through the same
 * 'save and close / discard changes / cancel' confirmation.
 *
 * The table lives only in renderer memory, never on disk: unsaved DOCX changes cannot survive a
 * restart anyway; persisting it would only create the illusion that something was saved.
 */
type SaveHandler = () => Promise<boolean>

const handlers = new Map<string, SaveHandler>()
const dirty = new Set<string>()
const listeners = new Set<() => void>()
let version = 0
let snapshot: string[] = []

function emit(): void {
  version += 1
  snapshot = [...dirty]
  for (const listener of listeners) listener()
}

export function subscribeBinaryDirty(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** useSyncExternalStore snapshot: must return a stable reference, not reassemble an array on every call */
export function binaryDirtySnapshot(): string[] {
  return snapshot
}

export function binaryDirtyVersion(): number {
  return version
}

export function listDirtyBinaryTabs(): string[] {
  return [...dirty]
}

/** The DOCX editor registers its own save function on mount; unregisters on tab close / component unmount */
export function registerBinaryDoc(tabId: string, save: SaveHandler): void {
  handlers.set(tabId, save)
}

export function unregisterBinaryDoc(tabId: string): void {
  handlers.delete(tabId)
  if (dirty.delete(tabId)) emit()
}

export function markBinaryDocDirty(tabId: string, isDirty: boolean): void {
  if (isDirty) {
    if (dirty.has(tabId)) return
    dirty.add(tabId)
  } else if (!dirty.delete(tabId)) {
    return
  }
  emit()
}

export function isBinaryDocDirty(tabId: string): boolean {
  return dirty.has(tabId)
}

/** Used by the close flow's 'save and close' path: with no registered save function it counts as a failure; changes must not be silently dropped */
export async function saveBinaryDoc(tabId: string): Promise<boolean> {
  const save = handlers.get(tabId)
  if (!save) return false
  try {
    return await save()
  } catch {
    return false
  }
}
