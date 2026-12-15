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

/** Vim owns Ctrl+B: source editor (page up) and reading body (Browse Vim half-screen up). */
function vimOwnsCtrlB(e: KeyboardEvent): boolean {
  if (!isVimEnabled()) return false
  const target = e.target
  if (!(target instanceof HTMLElement)) return false
  return Boolean(target.closest('.cm-editor, .note-preview'))
}

/**
 * Global shortcut layout for the study workspace (registered in the shortcut registry, supporting
 * rebinding and conflict detection).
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
  // Save: Ctrl+S
  useShortcut('learn.save', {
    down: () => {
      void saveDocNow()
    },
  })

  // Document area find (Ctrl+F) and replace (Ctrl+H)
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

  // Export document (Ctrl+E): exports the one in the focused pane
  useShortcut('doc.export', {
    down: () => openExport(getLatest().docArea.focus),
  })

  // Ctrl+W: close the tab currently viewed in the focused pane
  useShortcut('learn.closeTab', {
    down: () => {
      const s = getLatest()
      const group = focusedGroup(s.docArea)
      if (!group?.active) return
      closeTab(group.id, group.active, 'self')
    },
  })

  // Ctrl+B: go back to the last viewed tab in actual browse order (yields to source / reading body page-up when Vim is on)
  useShortcut('learn.back', {
    when: (e) => !vimOwnsCtrlB(e),
    down: backToPreviousView,
  })

  // Ctrl+L: new web tab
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
