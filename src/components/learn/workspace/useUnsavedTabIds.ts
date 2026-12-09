import { useMemo, useSyncExternalStore } from 'react'
import type { LearnStore } from '../../../learn/types'
import { binaryDirtySnapshot, subscribeBinaryDirty } from '../../../learn/binaryDocs'

/**
 * 页签栏的未保存圆点：文本暂存在 store.drafts，二进制文档（DOCX/EPUB）脏标记
 * 走模块级订阅。合并成一份 Set，页签栏只认这一份。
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
