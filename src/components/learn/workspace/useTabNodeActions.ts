/**
 * 页签 / PDF 页面共用的「放进节点宇宙」宿主动作。
 *
 * 从 LearnWorkspace 抽出来，不只是为了体积门禁：这件事属于「当前页签如何落到目标」，
 * 与工作区渲染无关；集中在一处后，页签右键和 PDF 右键不会各写一套。
 */
import { useCallback } from 'react'
import type { Annotation, LearnStore, LearnTab, TabRef } from '../../../learn/types'
import type { FileOcrCache } from '../../../learn/v4/model'
import { updateFileNode } from '../../../learn/v4/view'
import { useWebNodeFromTab } from './useWebNodeFromTab'
import { useFileNodeFromTab } from './useFileNodeFromTab'

export interface TabNodeActionsDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  openOverlay: (goalId: string) => void
  openTab: (ref: TabRef) => void
  closeTab: (
    groupId: string,
    tabId: string,
    target: 'self' | 'others' | 'right' | 'all',
    opts?: { confirm?: boolean; skipDirty?: boolean },
  ) => void
}

export function useTabNodeActions({ getLatest, set, onToast, openOverlay, openTab, closeTab }: TabNodeActionsDeps) {
  const makeWebNode = useWebNodeFromTab({ getLatest, set, onToast, openOverlay })
  const makeFileNode = useFileNodeFromTab({ getLatest, set, onToast, openTab, closeTab })

  /**
   * 未绑定网页页签点「标记」前的建节点：quiet 建卡，不弹拓扑浮层——用户还在原页上，
   * 只是要把这次标记存进节点。返回 nodeId 供调用方立刻写入。
   */
  const ensureWebNode = useCallback(
    (tab: LearnTab) => {
      const r = makeWebNode(tab, '', { quiet: true })
      return Promise.resolve(r ? { nodeId: r.nodeId } : null)
    },
    [makeWebNode],
  )

  /** PDF 阅览产生的标注 / OCR 缓存都写回文件节点（不再依赖 localStorage / caps 全局缓存） */
  const patchFileNode = useCallback(
    (nodeId: string, patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => {
      const r = updateFileNode(getLatest(), nodeId, patch)
      if ('error' in r) return
      set(r.store)
    },
    [getLatest, set],
  )

  return { makeWebNode, makeFileNode, ensureWebNode, patchFileNode }
}
