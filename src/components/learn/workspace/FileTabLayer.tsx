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
  /** 手动与磁盘同步：读盘而不是保存；有草稿默认拒绝，force 才丢弃 */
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
  /** PDF 右键「创建节点」：复制入 files/、建卡、换页签；返回节点给标记闸门续写 */
  onPdfCreateNode: (
    path: string,
    title: string,
    seed?: { annotations: Annotation[]; ocrCache?: FileOcrCache },
    ctx?: { tabId?: string; groupId?: string },
  ) => Promise<{ nodeId: string } | null> | void
  /** 文件节点数据回写（PDF 标注 / OCR 缓存） */
  onPatchFileNode?: (nodeId: string, patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => void
}

/**
 * 本地与工作区文件常驻层（Keepalive）：
 * 只要文件页签在当前分屏格中处于打开状态，其 DOM 与 CodeMirror 实例即保活在 DOM 中。
 * 切去其它页签时仅添加 hidden（display:none）挂起，切回时零延迟唤醒，
 * 彻底避免重新读取磁盘、重新初始化编辑器实例与重渲染导致的白屏闪烁，完整保留选区、光标和撤销栈。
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
  // 冷页签虚拟化：只挂载当前激活与最近激活的至多 5 个文件文档，其余冷休眠避免海量磁盘读取与 DOM 膨胀
  const [mountedIds, setMountedIds] = useState<string[]>(() => (activeTabId ? [activeTabId] : []))

  /**
   * 依赖只认页签 id 的变化，不认 tabs 数组引用。
   *
   * 教学文档每敲一个字都会写一次暂存，GroupBody 随之换一份新 store，并重建
   * 新的 tabs 数组；原先 effect 依赖 tabs 且每轮无条件 setMountedIds，
   * 会把「渲染 → effect → setState → 渲染」接成环（日志里的
   * Maximum update depth at FileTabLayer.tsx:86）。这里用 ref 保存最新 tabs，
   * 依赖换成稳定的 id 串，并且返回值与旧的一致时不再 set。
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
        // DOCX 有未保存改动时不能被“最近 5 个”的虚拟化淘汰：文本有暂存区，
        // 二进制编辑器的撤销栈只在实例里，卸载就等于丢。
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
        // 这枚页签背后的文件节点：标注 / OCR 缓存都从节点读、往节点写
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
              />
            ) : dedicated === 'epub' ? (
              <EpubDocView
                path={validPath}
                active={isActive}
                tick={tick}
                onToast={onToast}
                onMissing={() => closeTab(groupId, tab.id, 'self', { confirm: false })}
              />
            ) : dedicated === 'pptx' ? (
              <PptxDocView
                path={validPath}
                active={isActive}
                tick={tick}
                onToast={onToast}
                onMissing={() => closeTab(groupId, tab.id, 'self', { confirm: false })}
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
