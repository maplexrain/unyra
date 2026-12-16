import { memo, useState, useEffect, useRef } from 'react'
import type { Annotation, LearnStore, LearnTab, TabRef } from '../../../learn/types'
import type { FileOcrCache } from '../../../learn/v4/model'
import type { NodeRecord } from '../../../learn/v4/types'
import { annotationsOfNode } from '../../../learn/knowledgeAnnotations'
import { isDocxFile, isEpubFile, isPptxFile, newDraftKey, viewOf } from '../../../learn/tabs'
import { isBinaryDocDirty } from '../../../learn/binaryDocs'
import { wsRelOfTab } from '../../../learn/workspace'
import { userAbsPath } from '../../../lib/storage'
import { localRevealKey, requestSourceReveal } from '../../../lib/docReveal'
import type { OutlineHandle } from '../../../lib/outline'
import type { SyncResult } from '../../../lib/vimCommands'
import { draftOf } from '../../../learn/drafts'
import LocalDoc from '../LocalDoc'
import DocxDocView from '../docx/DocxDocView'
import EpubDocView from '../epub/EpubDocView'
import PptxDocView from '../pptx/PptxDocView'
import { t } from '../../../i18n'

export interface FileTabLayerProps {
  groupId: string
  tabs: LearnTab[]
  activeTabId: string | null
  store: LearnStore
  docScale: number
  editorScale: number
  docSaving: boolean
  docSaveError?: string
  localSaved?: { path: string; text: string } | null
  localTicks: Record<string, number>
  stageLocalDraft: (tabId: string, text: string | null) => void
  /** Manual sync with disk: read from disk instead of saving; drafts are rejected by default, discarded only with force */
  onSyncFile?: (tabId: string, force?: boolean) => Promise<SyncResult> | SyncResult
  closeTab: (
    groupId: string,
    tabId: string,
    target: 'self' | 'others' | 'right' | 'all',
    opts?: { confirm?: boolean; skipDirty?: boolean },
  ) => void
  openTab?: (ref: TabRef) => void
  setTabView: (tabId: string, view: 'source' | 'preview') => void
  getOutlineSlot: (tabId: string) => { current: OutlineHandle | null }
  onToast: (msg: string) => void
  /** PDF right-click 'create node': copy into files/, create the card, switch tabs; returns the node for the annotation gate to continue */
  onPdfCreateNode: (
    path: string,
    title: string,
    seed?: { annotations: Annotation[]; ocrCache?: FileOcrCache },
    ctx?: { tabId?: string; groupId?: string },
  ) => Promise<{ nodeId: string } | null> | void
  /** File-node data write-back (PDF annotations / OCR cache) */
  onPatchFileNode?: (nodeId: string, patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => void
}

/**
 * Persistent layer (Keepalive) for local and workspace files:
 * as long as a file tab is open in the current split slot, its DOM and CodeMirror
 * instance are kept alive in the DOM. Switching to other tabs only adds a hidden
 * (display:none) suspend; switching back wakes it with zero delay, fully avoiding
 * white-screen flicker from re-reading disk, re-initializing the editor instance and
 * re-rendering, and preserving selection, cursor and undo stack.
 */
export const FileTabLayer = memo(function FileTabLayer({
  groupId,
  tabs,
  activeTabId,
  store,
  docScale,
  editorScale,
  docSaving,
  docSaveError,
  localSaved,
  localTicks,
  stageLocalDraft,
  onSyncFile,
  closeTab,
  openTab,
  setTabView,
  getOutlineSlot,
  onToast,
  onPdfCreateNode,
  onPatchFileNode,
}: FileTabLayerProps) {
  // Cold-tab virtualization: mount only the currently active and up to 5 most recently active file documents; other cold ones sleep to avoid massive disk reads and DOM bloat
  const [mountedIds, setMountedIds] = useState<string[]>(() => (activeTabId ? [activeTabId] : []))

  /**
   * The dependency tracks only tab-id changes, not the tabs array reference.
   *
   * A teaching document writes a draft on every keystroke; GroupBody replaces the store
   * and rebuilds a fresh tabs array. The old effect depended on tabs and
   * unconditionally setMountedIds every round, closing a 'render → effect → setState →
   * render' loop (the Maximum update depth log at FileTabLayer.tsx:86). Here a ref holds
   * the latest tabs, the dependency is the stable id string, and when the return value
   * matches the old one we do not set again.
   */
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const mountedRef = useRef(mountedIds)
  mountedRef.current = mountedIds
  const tabIdsKey = tabs.map((t) => t.id).join('\n')

  useEffect(() => {
    if (!activeTabId) return
    const prev = mountedRef.current
    const live = new Set(tabsRef.current.map((t) => t.id))
    const filtered = prev.filter((id) => id !== activeTabId && live.has(id))
    const next = [activeTabId, ...filtered].slice(0, 5)
    if (next.length === prev.length && next.every((id, i) => id === prev[i])) return
    mountedRef.current = next
    setMountedIds(next)
  }, [activeTabId, tabIdsKey])

  return (
    <>
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId
        // A DOCX with unsaved changes cannot be evicted by the 'most recent 5' virtualization: text has a draft area,
        // while the binary editor's undo stack lives only in the instance; unmounting means losing it.
        const isMounted = isActive || mountedIds.includes(tab.id) || isBinaryDocDirty(tab.id)
        if (!isMounted) return null

        let absPath: string | null = null
        if (tab.ref.kind === 'local') {
          absPath = tab.ref.path
        } else if (tab.ref.kind === 'ws') {
          const rel = wsRelOfTab(store, tab.ref)
          absPath = rel ? userAbsPath(rel) : null
        }

        if (!absPath) {
          if (!isActive) return null
          return (
            <div
              key={tab.id}
              className="flex min-h-0 flex-1 items-center justify-center text-[12.5px] text-ink-faint"
            >
              {t('这份工作区文件已经不在了（节点或目录被删掉了）')}
            </div>
          )
        }

        const validPath = absPath
        const draft = draftOf(store.drafts, tab.id)
        const currentView = viewOf(tab, false)
        const tick = localTicks[validPath] ?? 0
        const dedicated =
          isDocxFile(validPath)
            ? 'docx'
            : isEpubFile(validPath)
              ? 'epub'
              : isPptxFile(validPath)
                ? 'pptx'
                : null
        // The file node behind this tab: annotation / OCR cache reads from and writes to this node
        const fileNode =
          tab.ref.kind === 'local' && tab.ref.fileNodeId
            ? ((store.nodes[tab.ref.fileNodeId] as NodeRecord<'file'> | undefined) ?? undefined)
            : undefined
        const nodeId = fileNode?.id

        return (
          <div
            key={tab.id}
            data-file-pane={tab.id}
            className={isActive ? 'print-flat relative flex min-h-0 flex-1 flex-col' : 'hidden'}
            {...(!isActive ? { hidden: true } : {})}
          >
            {dedicated === 'docx' ? (
              <DocxDocView
                tabId={tab.id}
                path={validPath}
                active={isActive}
                view={currentView}
                onViewChange={(view) => setTabView(tab.id, view === 'source' ? 'source' : 'preview')}
                tick={tick}
                onToast={onToast}
                onMissing={() => closeTab(groupId, tab.id, 'self', { confirm: false })}
                fileNodeId={nodeId}
                nodeAnnotations={nodeId ? annotationsOfNode(store, nodeId) : undefined}
                onUpdateNode={nodeId && onPatchFileNode ? (patch) => onPatchFileNode(nodeId, patch) : undefined}
              />
            ) : dedicated === 'epub' ? (
              <EpubDocView
                path={validPath}
                active={isActive}
                tick={tick}
                onToast={onToast}
                onMissing={() => closeTab(groupId, tab.id, 'self', { confirm: false })}
                fileNodeId={nodeId}
                nodeAnnotations={nodeId ? annotationsOfNode(store, nodeId) : undefined}
                onUpdateNode={nodeId && onPatchFileNode ? (patch) => onPatchFileNode(nodeId, patch) : undefined}
              />
            ) : dedicated === 'pptx' ? (
              <PptxDocView
                path={validPath}
                active={isActive}
                tick={tick}
                onToast={onToast}
                onMissing={() => closeTab(groupId, tab.id, 'self', { confirm: false })}
                fileNodeId={nodeId}
                nodeAnnotations={nodeId ? annotationsOfNode(store, nodeId) : undefined}
                onUpdateNode={nodeId && onPatchFileNode ? (patch) => onPatchFileNode(nodeId, patch) : undefined}
              />
            ) : (
              <LocalDoc
                path={validPath}
                view={currentView}
                annotScope={tab.id}
                scale={docScale}
                editorScale={editorScale}
                draft={draft}
                savedText={localSaved?.path === validPath ? localSaved.text : undefined}
                tick={tick}
                onDraft={(text) => stageLocalDraft(tab.id, text)}
                saving={docSaving}
                saveError={docSaveError}
                onMissing={() => closeTab(groupId, tab.id, 'self', { confirm: false })}
                outlineSlot={getOutlineSlot(tab.id)}
                onRevealSource={(loc) => {
                  requestSourceReveal(localRevealKey(validPath), loc.start, loc.end)
                  setTabView(tab.id, 'source')
                }}
                onCloseTab={(force) => closeTab(groupId, tab.id, 'self', { confirm: !force })}
                onCloseOtherTabs={(force, opts) => closeTab(groupId, tab.id, 'others', { confirm: !force, skipDirty: opts?.skipDirty })}
                onNewTab={() => openTab?.({ kind: 'draft', key: newDraftKey() })}
                onSync={onSyncFile ? (force) => onSyncFile(tab.id, force) : undefined}
                onToast={onToast}
                onPdfCreateNode={(p, title, seed) =>
                  onPdfCreateNode(p, title, seed, { tabId: tab.id, groupId })
                }
                fileNodeId={nodeId}
                nodeAnnotations={nodeId ? annotationsOfNode(store, nodeId) : undefined}
                nodeOcrCache={fileNode?.kind === 'file' ? fileNode.data.ocrCache : undefined}
                onPdfUpdateNode={
                  nodeId && onPatchFileNode ? (patch) => onPatchFileNode(nodeId, patch) : undefined
                }
              />
            )}
          </div>
        )
      })}
    </>
  )
})
