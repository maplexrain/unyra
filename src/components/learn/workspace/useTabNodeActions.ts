/**
 * Shared host actions for tabs / PDF pages that put the current content into the node universe.
 *
 * Extracted from LearnWorkspace, not only for the size gate: this belongs to 'how the current
 * tab lands on a target', unrelated to workspace rendering; centralizing it keeps tab context
 * menus and PDF context menus from maintaining two copies.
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
  /** Persist a tab's unsaved body first: this gate must pass before copying files / closing the old tab */
  saveTabDraft: (tabId: string) => Promise<{ ok: boolean; error?: string }>
}

export function useTabNodeActions({ getLatest, set, onToast, openOverlay, openTab, closeTab, saveTabDraft }: TabNodeActionsDeps) {
  const makeWebNode = useWebNodeFromTab({ getLatest, set, onToast, openOverlay })
  const makeFileNode = useFileNodeFromTab({ getLatest, set, onToast, openTab, closeTab, saveTabDraft })

  /**
   * Create the node before an unbound web tab's 'mark' action: create the card quietly, no
   * topology popup — the user is still on the original page and only wants this mark saved
   * to the node. Returns nodeId for the caller to write immediately.
   */
  const ensureWebNode = useCallback(
    (tab: LearnTab) => {
      const r = makeWebNode(tab, '', { quiet: true })
      return Promise.resolve(r ? { nodeId: r.nodeId } : null)
    },
    [makeWebNode],
  )

  /** Annotations / OCR cache produced while reading a PDF write back to the file node (no longer relying on localStorage / the global caps cache) */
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
