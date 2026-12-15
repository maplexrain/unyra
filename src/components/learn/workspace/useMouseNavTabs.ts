import { useCallback, useEffect } from 'react'
import { allTabs, focusedGroup } from '../../../learn/groups'
import { recordTabVisit } from '../../../learn/navHistory'
import type { LearnStore, LearnTab } from '../../../learn/types'

export interface UseMouseNavTabsParams {
  getLatest: () => LearnStore
  activateTab: (tabId: string) => void
  activeTabId?: string | null
}

/**
 * Switch the current tab with mouse side buttons (Back / Forward):
 *
 * Most five-button mice have a side pair (usually the forward / back keys on the thumb side):
 * - Side back (MouseEvent e.button === 3, or system keyboard event BrowserBack / AppBack):
 *   move left to the previous tab;
 * - Side forward (MouseEvent e.button === 4, or system keyboard event BrowserForward /
 *   AppForward): move right to the next tab.
 *
 * Captured globally and preventDefault() blocks Chromium's default web-route history
 * navigation; cycling back/forth happens within the current split group or all workspace
 * tabs, with the slide-in transition along the way.
 */
export function useMouseNavTabs({ getLatest, activateTab, activeTabId }: UseMouseNavTabsParams) {
  // Browse history only recognizes the actually focused tab: when Ctrl+B goes back, the cursor follows this record.
  useEffect(() => {
    if (activeTabId) recordTabVisit(activeTabId)
  }, [activeTabId])

  const stepActiveTab = useCallback(
    (direction: 'back' | 'forward') => {
      const s = getLatest()
      const group = focusedGroup(s.docArea)
      if (!group) return

      // 1. If the focused pane has multiple tabs, cycle within this pane
      if (group.tabs.length > 1) {
        const curIdx = group.tabs.findIndex((t: LearnTab) => t.id === group.active)
        const idx = curIdx >= 0 ? curIdx : 0
        const nextIdx =
          direction === 'back'
            ? (idx - 1 + group.tabs.length) % group.tabs.length
            : (idx + 1) % group.tabs.length
        activateTab(group.tabs[nextIdx].id)
        return
      }

      // 2. Fallback: if this pane has only 1 tab but the workspace has multiple tabs (cross-pane split)
      const all = allTabs(s.docArea)
      if (all.length > 1) {
        const curIdx = all.findIndex((t: LearnTab) => t.id === activeTabId)
        const idx = curIdx >= 0 ? curIdx : 0
        const nextIdx =
          direction === 'back'
            ? (idx - 1 + all.length) % all.length
            : (idx + 1) % all.length
        activateTab(all[nextIdx].id)
      }
    },
    [getLatest, activateTab, activeTabId],
  )

  useEffect(() => {
    let lastNavTime = 0
    const trigger = (dir: 'back' | 'forward') => {
      const now = Date.now()
      if (now - lastNavTime < 160) return
      lastNavTime = now
      stepActiveTab(dir)
    }

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault()
        e.stopPropagation()
      }
    }

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault()
        e.stopPropagation()
        trigger('back')
      } else if (e.button === 4) {
        e.preventDefault()
        e.stopPropagation()
        trigger('forward')
      }
    }

    const onAuxClick = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault()
        e.stopPropagation()
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'BrowserBack' || e.key === 'AppBack' || e.code === 'BrowserBack') {
        e.preventDefault()
        e.stopPropagation()
        trigger('back')
      } else if (e.key === 'BrowserForward' || e.key === 'AppForward' || e.code === 'BrowserForward') {
        e.preventDefault()
        e.stopPropagation()
        trigger('forward')
      }
    }

    window.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('mouseup', onMouseUp, true)
    window.addEventListener('auxclick', onAuxClick, true)
    window.addEventListener('keydown', onKeyDown, true)

    return () => {
      window.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('mouseup', onMouseUp, true)
      window.removeEventListener('auxclick', onAuxClick, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [stepActiveTab])
}
