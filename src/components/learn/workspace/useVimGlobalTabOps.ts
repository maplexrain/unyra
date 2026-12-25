import { useCallback, useEffect } from 'react'
import { setGlobalTabOperations } from '../../../lib/vimCommands'
import { setAgentToggleHandler, focusAgentInput } from '../../../lib/agentFocus'
import { setOpenTargetsProvider, buildOpenTargets } from '../../../lib/vimOpenTargets'
import {
  focusedGroup,
} from '../../../learn/groups'
import type { AnnotationAnchor, AnnotationStyle, DocView, LearnStore, TabRef } from '../../../learn/types'
import { canTabSwitchToEdit, type TabCloseMode, viewOf } from '../../../learn/tabs'
import { emptyNote } from './panes'
import { useBrowseVim } from './useBrowseVim'
import { openGlossPanel } from '../note/glossOpener'
import { captureOrGetDocSelection, setDocSelectionSnapshot } from './docSelectionSnapshot'
import { getNextTerminalSeq } from '../../terminal/terminalRegistry'
import { isWindowsPlatform } from '../../terminal/terminalPath'
import { t } from '../../../i18n'
import { openSettingsTab } from './agentSlotTabs'

interface Params {
  getLatest: () => LearnStore
  set?: (s: LearnStore) => void
  closeTab: (
    groupId: string,
    tabId: string,
    mode: TabCloseMode,
    opts?: { confirm?: boolean; closingIds?: string[]; skipDirty?: boolean },
  ) => void
  openBlankTab: () => void
  toggleSide?: () => void
  expandSide?: () => void
  openWebTab?: (url: string) => void
  setTabView?: (tabId: string | null, view: DocView) => void
  openTab?: (ref: TabRef) => void
  openExam?: (examId: string) => void
  openExamCopy?: (nodeId: string, examId: string, attemptId: string) => void
  newExam?: (nodeId: string) => void
  openLocalFile?: (path: string) => void
  activateTab?: (tabId: string) => void
  onToast?: (msg: string) => void
  onLearnConcept?: (term: string, nodeId: string) => void
  onSaveAnnotation?: (
    nodeId: string,
    term: string,
    body: string,
    style?: AnnotationStyle,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    existingId?: string,
  ) => void
  onDeleteAnnotation?: (nodeId: string, id: string) => void
  onAsk?: (nodeId: string, payload: { question: string; text: string }) => void
}

/**
 * Injects cross-tab and workspace operations into the global Vim colon commands (e.g. :tabo, :q, :tabnew, :edit, :browser, :fullscreen, :open).
 */
export function useVimGlobalTabOps(params: Params): void {
  const {
    getLatest,
    set,
    closeTab,
    openBlankTab,
    toggleSide,
    expandSide,
    openWebTab,
    setTabView,
    openTab,
    openExam,
    openExamCopy,
    newExam,
    openLocalFile,
    activateTab,
    onToast,
  } = params

  const stepTab = useCallback(
    (direction: 'next' | 'prev') => {
      const s = getLatest()
      const group = focusedGroup(s.docArea)
      if (!group || group.tabs.length <= 1) return
      const curIdx = group.tabs.findIndex((t) => t.id === group.active)
      const idx = curIdx >= 0 ? curIdx : 0
      const nextIdx =
        direction === 'next'
          ? (idx + 1) % group.tabs.length
          : (idx - 1 + group.tabs.length) % group.tabs.length
      activateTab?.(group.tabs[nextIdx].id)
    },
    [activateTab, getLatest],
  )

  useBrowseVim({
    getLatest,
    onToast,
    nextTab: () => stepTab('next'),
    prevTab: () => stepTab('prev'),
  })

  useEffect(() => {
    setGlobalTabOperations({
      closeTab: (force) => {
        const s = getLatest()
        const group = focusedGroup(s.docArea)
        if (!group?.active) return
        closeTab(group.id, group.active, 'self', { confirm: !force })
      },
      closeOtherTabs: (force, opts) => {
        const s = getLatest()
        const group = focusedGroup(s.docArea)
        if (!group?.active) return
        closeTab(group.id, group.active, 'others', {
          confirm: !force,
          skipDirty: opts?.skipDirty,
        })
      },
      newTab: () => {
        openBlankTab()
      },
      openTab: (ref) => {
        openTab?.(ref)
      },
      openTerminalTab: (shell) => {
        const s = getLatest()
        const allTabs = s.docArea?.groups?.flatMap((g) => g.tabs) ?? []
        const nextSeq = getNextTerminalSeq(allTabs)
        const isWin = isWindowsPlatform()
        const targetShell = shell || (isWin ? 'powershell' : 'bash')
        const shortShell = targetShell === 'powershell' ? 'pwsh' : targetShell
        openTab?.({
          kind: 'terminal',
          termId: nextSeq,
          shell: targetShell,
          title: `${nextSeq}: ${shortShell}`,
        })
      },
      nextTab: () => {
        stepTab('next')
      },
      prevTab: () => {
        stepTab('prev')
      },
      openWebTab: (url) => {
        openWebTab?.(url)
      },
      switchToEdit: () => {
        const s = getLatest()
        const group = focusedGroup(s.docArea)
        if (!group || !group.active) {
          return { success: false, message: t('[No active tab]') }
        }
        const tab = group.tabs.find((t) => t.id === group.active)
        if (!tab) {
          return { success: false, message: t('[No active tab]') }
        }

        if (!canTabSwitchToEdit(tab)) {
          return { success: false, message: t('[Current page content is not editable]') }
        }

        const curView = viewOf(tab, emptyNote(s, tab))
        if (curView === 'source') {
          return { success: true, message: t('[Already in edit mode]') }
        }

        if (setTabView) {
          setTabView(tab.id, 'source')
          const scheduleFocus = () => {
            const cmContent = document.querySelector<HTMLElement>('.cm-content')
            if (cmContent) {
              cmContent.focus()
            } else {
              requestAnimationFrame(() => {
                document.querySelector<HTMLElement>('.cm-content')?.focus()
              })
            }
          }
          requestAnimationFrame(scheduleFocus)
          setTimeout(scheduleFocus, 60)
          setTimeout(scheduleFocus, 180)
          return { success: true, message: t('[Switched to edit mode]') }
        }
        return { success: false, message: t('[Cannot switch view]') }
      },
      switchToView: () => {
        const s = getLatest()
        const group = focusedGroup(s.docArea)
        if (!group || !group.active) {
          return { success: false, message: t('[No active tab]') }
        }
        const tab = group.tabs.find((t) => t.id === group.active)
        if (!tab) {
          return { success: false, message: t('[No active tab]') }
        }

        const kind = tab.ref.kind
        let isPreviewable = false
        if (kind === 'note' || kind === 'teach' || kind === 'super' || kind === 'draft') {
          isPreviewable = true
        } else if (kind === 'local') {
          const p = tab.ref.path.toLowerCase()
          isPreviewable = p.endsWith('.md') || p.endsWith('.html') || p.endsWith('.htm') || p.endsWith('.typ') || p.endsWith('.typst') || p.endsWith('.tex') || p.endsWith('.txt')
        }

        if (!isPreviewable) {
          return { success: false, message: t('[Current page does not support browse mode]') }
        }

        const curView = viewOf(tab, emptyNote(s, tab))
        if (curView === 'preview') {
          return { success: true, message: t('[Already in browse mode]') }
        }

        if (setTabView) {
          setTabView(tab.id, 'preview')
          return { success: true, message: t('[Switched to browse mode]') }
        }
        return { success: false, message: t('[Cannot switch view]') }
      },
      markSelection: () => {
        const s = getLatest()
        const info = captureOrGetDocSelection(s)
        if (!info) return { success: false, message: t('[Select text before using :mark]') }
        const { nodeId, term, occurrence, hasMark, markId, anchor } = info
        if (hasMark && markId) {
          params.onDeleteAnnotation?.(nodeId, markId)
          setDocSelectionSnapshot({ ...info, hasMark: false, markId: undefined, timestamp: Date.now() })
          return { success: true, message: t('[Mark removed for "{0}"]', term) }
        } else {
          params.onSaveAnnotation?.(nodeId, term, '', undefined, occurrence, anchor)
          setDocSelectionSnapshot({ ...info, hasMark: true, timestamp: Date.now() })
          return { success: true, message: t('[Marked "{0}"]', term) }
        }
      },
      commentSelection: () => {
        const s = getLatest()
        const info = captureOrGetDocSelection(s)
        if (!info) return { success: false, message: t('[Select text before using :comment]') }
        if (!openGlossPanel({ term: info.term, occurrence: info.occurrence, anchor: info.anchor, mode: 'manual' })) {
          return { success: false, message: t('[No body text to gloss in this tab]') }
        }
        return { success: true, message: t('[Glossary panel opened for "{0}"]', info.term) }
      },
      knowSelection: () => {
        const s = getLatest()
        const info = captureOrGetDocSelection(s)
        if (!info) return { success: false, message: t('[Select text before using :know]') }
        if (!openGlossPanel({ term: info.term, occurrence: info.occurrence, anchor: info.anchor, mode: 'ai' })) {
          return { success: false, message: t('[No body text to gloss in this tab]') }
        }
        return { success: true, message: t('[AI asked to gloss "{0}"]', info.term) }
      },
      studySelection: () => {
        const s = getLatest()
        const info = captureOrGetDocSelection(s)
        if (!info) return { success: false, message: t('[Select text before using :study]') }
        params.onLearnConcept?.(info.term, info.nodeId)
        return { success: true, message: t('[Deep learning started for "{0}"]', info.term) }
      },
      askSelection: (query?: string) => {
        const s = getLatest()
        const info = captureOrGetDocSelection(s)
        if (!info) return { success: false, message: t('[Select text before using :ask]') }
        const q = query?.trim()
        if (q) {
          params.onAsk?.(info.nodeId, { question: q, text: info.text })
          return { success: true, message: t('[Asked tutor: {0}]', q.slice(0, 16)) }
        } else {
          params.expandSide?.()
          focusAgentInput()
          return { success: true, message: t('[Tutor ask window opened]') }
        }
      },
    })

    if (openTab && openExam && openExamCopy && newExam) {
      setOpenTargetsProvider(() =>
        buildOpenTargets({
          store: getLatest(),
          openTab,
          openExam,
          openExamCopy,
          newExam,
          openLocalFile,
          openSettings: () => openSettingsTab(openTab),
        }),
      )
    }

    setAgentToggleHandler({ toggle: toggleSide, expand: expandSide })

    return () => {
      setGlobalTabOperations(null)
      setAgentToggleHandler(null)
      setOpenTargetsProvider(null)
    }
  }, [
    getLatest,
    set,
    closeTab,
    openBlankTab,
    toggleSide,
    expandSide,
    openWebTab,
    setTabView,
    openTab,
    openExam,
    openExamCopy,
    newExam,
    openLocalFile,
  ])
}
