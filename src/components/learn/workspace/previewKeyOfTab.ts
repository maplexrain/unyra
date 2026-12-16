import type { LearnStore, LearnTab } from '../../../learn/types'
import { wsRelOfTab } from '../../../learn/workspace'
import { userAbsPath } from '../../../lib/storage'

/**
 * Split-pane preview state key for the current tab (same convention as LiveSplitPreview's
 * storageKey): the DocFloat split button and the teaching document's 'auto-expand on
 * entering edit' both broadcast by this key, affecting only the document currently in
 * view.
 */
export function previewKeyOfTab(store: LearnStore, tab: LearnTab | null, tabId: string): string {
  if (!tab) return ''
  if (tab.ref.kind === 'super') return 'super:' + tabId
  if (tab.ref.kind === 'local') return 'local:' + tab.ref.path
  if (tab.ref.kind === 'ws') {
    const rel = wsRelOfTab(store, tab.ref)
    return rel ? 'local:' + userAbsPath(rel) : ''
  }
  return 'note:' + tabId
}
