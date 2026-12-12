import type { Dispatch, SetStateAction } from 'react'
import type { LearnStore } from '../../../learn/types'
import { allTabs, focusedGroup, focusedTab } from '../../../learn/groups'
import { previousTabVisit } from '../../../learn/navHistory'
import { useShortcut } from '../../../lib/useShortcut'
import { isVimEnabled } from '../../../lib/vimSettings'

export interface WorkspaceShortcutsDeps {
  saveDocNow: () => Promise<void>
  setFindMode: (m: 'find' | 'replace') => void
  setFindTick: Dispatch<SetStateAction<number>>
  openExport: (groupFocus: string) => void
  getLatest: () => LearnStore
  closeTab: (groupId: string, tabId: string, which: 'self') => void
  activateTab: (tabId: string) => void
  isWeb: () => boolean
  focusWebAddress: () => void
  openWebTab: (url: string) => void
}

/** Vim 占着 Ctrl+B：源码编辑器（向上翻页）与阅读体（Browse Vim 向上半屏）。 */
function vimOwnsCtrlB(e: KeyboardEvent): boolean {
  if (!isVimEnabled()) return false
  const target = e.target
  if (!(target instanceof HTMLElement)) return false
  return Boolean(target.closest('.cm-editor, .note-preview'))
}

/**
 * 学习工作区的全局快捷键编排（登记在快捷键注册表中，支持改键和冲突检测）。
 */
export function useWorkspaceShortcuts({
  saveDocNow,
  setFindMode,
  setFindTick,
  openExport,
  getLatest,
  closeTab,
  activateTab,
  isWeb,
  focusWebAddress,
  openWebTab,
}: WorkspaceShortcutsDeps) {
  const backToPreviousView = (): void => {
    const s = getLatest()
    const openIds = new Set(allTabs(s.docArea).map((tab) => tab.id))
    const target = previousTabVisit(focusedTab(s.docArea)?.id ?? null, (id) => openIds.has(id))
    if (target) activateTab(target)
  }
  // 保存：Ctrl+S
  useShortcut('learn.save', {
    down: () => {
      void saveDocNow()
    },
  })

  // 文档区查找（Ctrl+F）与替换（Ctrl+H）
  useShortcut('doc.find', {
    down: () => {
      setFindMode('find')
      setFindTick((n) => n + 1)
    },
  })
  useShortcut('doc.replace', {
    down: () => {
      setFindMode('replace')
      setFindTick((n) => n + 1)
    },
  })

  // 导出文档（Ctrl+E）：导的是焦点格那一篇
  useShortcut('doc.export', {
    down: () => openExport(getLatest().docArea.focus),
  })

  // Ctrl+W：关掉焦点格里正看着的那个页签
  useShortcut('learn.closeTab', {
    down: () => {
      const s = getLatest()
      const group = focusedGroup(s.docArea)
      if (!group?.active) return
      closeTab(group.id, group.active, 'self')
    },
  })

  // Ctrl+B：按实际浏览顺序回到上一个看过的页签（Vim 开着时让给源码 / 阅读体的上翻页）
  useShortcut('learn.back', {
    when: (e) => !vimOwnsCtrlB(e),
    down: backToPreviousView,
  })

  // Ctrl+L：新建网页页签
  useShortcut('web.newTab', {
    down: () => {
      if (isWeb()) return
      const s = getLatest()
      const group = focusedGroup(s.docArea)
      const active = group?.tabs.find((x) => x.id === group.active)
      if (active?.ref.kind === 'web') focusWebAddress()
      else openWebTab('')
    },
  })
}
