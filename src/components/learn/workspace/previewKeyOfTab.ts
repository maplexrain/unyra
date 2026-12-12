import type { LearnStore, LearnTab } from '../../../learn/types'
import { wsRelOfTab } from '../../../learn/workspace'
import { userAbsPath } from '../../../lib/storage'

/**
 * 当前页签的分栏预览状态键（与 LiveSplitPreview 的 storageKey 同一份口径）：
 * DocFloat 的分栏按钮与教学文档的「进编辑自动展开」都点名广播，只作用于眼前这一份。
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
