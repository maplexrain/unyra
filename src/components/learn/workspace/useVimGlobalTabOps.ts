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
  openWsFile?: (nodeId: string, seg: string) => void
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
    openWsFile,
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
          return { success: false, message: '[当前无活动页签]' }
        }
        const tab = group.tabs.find((t) => t.id === group.active)
        if (!tab) {
          return { success: false, message: '[当前无活动页签]' }
        }

        if (!canTabSwitchToEdit(tab)) {
          return { success: false, message: '[当前页面内容不可编辑]' }
        }

        const curView = viewOf(tab, emptyNote(s, tab))
        if (curView === 'source') {
          return { success: true, message: '[当前已是编辑模式]' }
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
          return { success: true, message: '[已切换至编辑模式]' }
        }
        return { success: false, message: '[无法切换视图]' }
      },
      switchToView: () => {
        const s = getLatest()
        const group = focusedGroup(s.docArea)
        if (!group || !group.active) {
          return { success: false, message: '[当前无活动页签]' }
        }
        const tab = group.tabs.find((t) => t.id === group.active)
        if (!tab) {
          return { success: false, message: '[当前无活动页签]' }
        }

        const kind = tab.ref.kind
        let isPreviewable = false
        if (kind === 'note' || kind === 'teach' || kind === 'super' || kind === 'draft') {
          isPreviewable = true
        } else if (kind === 'local') {
          const p = tab.ref.path.toLowerCase()
          isPreviewable = p.endsWith('.md') || p.endsWith('.html') || p.endsWith('.htm') || p.endsWith('.typ') || p.endsWith('.typst') || p.endsWith('.tex') || p.endsWith('.txt')
        } else if (kind === 'ws') {
          const seg = tab.ref.seg.toLowerCase()
          isPreviewable = seg.endsWith('.md') || seg.endsWith('.html') || seg.endsWith('.htm') || seg.endsWith('.typ') || seg.endsWith('.typst') || seg.endsWith('.tex') || seg.endsWith('.txt')
        }

        if (!isPreviewable) {
          return { success: false, message: '[当前页面不支持浏览模式]' }
        }

        const curView = viewOf(tab, emptyNote(s, tab))
        if (curView === 'preview') {
          return { success: true, message: '[当前已是浏览模式]' }
        }

        if (setTabView) {
          setTabView(tab.id, 'preview')
          return { success: true, message: '[已切换至浏览模式]' }
        }
        return { success: false, message: '[无法切换视图]' }
      },
      markSelection: () => {
        const s = getLatest()
        const info = captureOrGetDocSelection(s)
        if (!info) return { success: false, message: '[请先划选文字后再使用 :mark]' }
        const { nodeId, term, occurrence, hasMark, markId, anchor } = info
        if (hasMark && markId) {
          params.onDeleteAnnotation?.(nodeId, markId)
          setDocSelectionSnapshot({ ...info, hasMark: false, markId: undefined, timestamp: Date.now() })
          return { success: true, message: `[已取消「${term}」的标记]` }
        } else {
          params.onSaveAnnotation?.(nodeId, term, '', undefined, occurrence, anchor)
          setDocSelectionSnapshot({ ...info, hasMark: true, timestamp: Date.now() })
          return { success: true, message: `[已标记「${term}」]` }
        }
      },
      commentSelection: () => {
        const s = getLatest()
        const info = captureOrGetDocSelection(s)
        if (!info) return { success: false, message: '[请先划选文字后再使用 :comment]' }
        if (!openGlossPanel({ term: info.term, occurrence: info.occurrence, anchor: info.anchor, mode: 'manual' })) {
          return { success: false, message: '[当前页签没有可写释义的正文]' }
        }
        return { success: true, message: `[打开「${info.term}」的释义面板]` }
      },
      knowSelection: () => {
        const s = getLatest()
        const info = captureOrGetDocSelection(s)
        if (!info) return { success: false, message: '[请先划选文字后再使用 :know]' }
        if (!openGlossPanel({ term: info.term, occurrence: info.occurrence, anchor: info.anchor, mode: 'ai' })) {
          return { success: false, message: '[当前页签没有可释义的正文]' }
        }
        return { success: true, message: `[已请 AI 释义「${info.term}」]` }
      },
      studySelection: () => {
        const s = getLatest()
        const info = captureOrGetDocSelection(s)
        if (!info) return { success: false, message: '[请先划选文字后再使用 :study]' }
        params.onLearnConcept?.(info.term, info.nodeId)
        return { success: true, message: `[已发起「${info.term}」深入学习]` }
      },
      askSelection: (query?: string) => {
        const s = getLatest()
        const info = captureOrGetDocSelection(s)
        if (!info) return { success: false, message: '[请先划选文字后再使用 :ask]' }
        const q = query?.trim()
        if (q) {
          params.onAsk?.(info.nodeId, { question: q, text: info.text })
          return { success: true, message: `[已向导师提问: ${q.slice(0, 16)}]` }
        } else {
          params.expandSide?.()
          focusAgentInput()
          return { success: true, message: '[已打开导师提问窗口]' }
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
          openWsFile,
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
    openWsFile,
    openLocalFile,
  ])
}
