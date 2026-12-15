/**
 * Bridge between plugins and the current document.
 *
 * LearnWorkspace is the only place that knows which document is in the focused cell; the plugin API
 * sits in the module layer and cannot read React state directly. Here we reuse pluginHost's small
 * registry pattern: when the workspace mounts it registers a read-only snapshot plus an 'insert and
 * stage' callback, clearing on unmount.
 *
 * `insert` only stages, does not write to disk directly; the user can still see the draft in source
 * view, and saves only on Ctrl+S. The real confirm dialog pops up in the plugin API layer (see
 * pluginApiExtras).
 */
export interface PluginDocSnapshot {
  /** Tab id, not node id */
  tabId: string
  nodeId: string
  title: string
  /** teach / note / ... (host document type) */
  kind: string
  note?: string
  content: string
  dirty: boolean
  canInsert: boolean
}

export interface PluginDocHost {
  active(): PluginDocSnapshot | null
  /** Returns whether it was written to the stage; position only supports start / end */
  insert(text: string, position: 'start' | 'end'): boolean
}

let docHost: PluginDocHost | null = null

/** Workspace registers the document bridge; returns a cleanup function. */
export function setPluginDocHost(host: PluginDocHost | null): () => void {
  docHost = host
  return () => {
    if (docHost === host) docHost = null
  }
}

export function pluginDocActive(): PluginDocSnapshot | null {
  return docHost?.active() ?? null
}

export function pluginDocInsert(text: string, position: 'start' | 'end' = 'end'): boolean {
  return docHost?.insert(text, position) ?? false
}
