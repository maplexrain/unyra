/**
 * Body for the `super` / `classroom` tabs: content comes from real files in files, but the tab
 * ids still use the old scheme (node id), so old links, favorites, and restored tabs do not
 * need migrating.
 */

import { useCallback, useMemo } from 'react'
import { Loader2, TriangleAlert } from 'lucide-react'
import type { Annotation, LearnStore } from '../../../learn/types'
import type { ClassroomEntity } from '../../../learn/classroom/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { annotationsOfNode } from '../../../learn/knowledgeAnnotations'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import { useLocalBrowseStore } from '../browse/useLocalBrowseStore'
import { useGuestSelectionBridge } from '../browse/useGuestSelectionBridge'
import { serializeLessonXml } from '../../../learn/classroom/xml'
import { vfsBus } from '../../../vfs/bus'
import { t } from '../../../i18n'
import SuperDocView from '../SuperDocView'
import ClassroomView from '../classroom/ClassroomView'
import { useClassroomFile, useSuperdocFile } from './useMediaFileView'

function LoadingPane({ label }: { label: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-[12.5px] text-ink-faint">
      <Loader2 size={15} className="animate-spin" />
      {label}
    </div>
  )
}

function ErrorPane({ error }: { error: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-8 text-center">
      <TriangleAlert size={18} className="text-seal" />
      <div className="text-[12.5px] text-ink-soft">{error}</div>
    </div>
  )
}

export interface SuperdocTabViewProps {
  store: LearnStore
  nodeId: string
  onMethodCall: (name: string, args: unknown[]) => Promise<unknown>
  onSuperLink: (href: string) => void
  onOpenSource?: () => void
  onToast?: (message: string) => void
  onPatchFileNode?: (nodeId: string, patch: { annotations?: Annotation[] }) => void
}

export function SuperdocTabView({
  store,
  nodeId,
  onMethodCall,
  onSuperLink,
  onOpenSource,
  onToast,
  onPatchFileNode,
}: SuperdocTabViewProps) {
  const state = useSuperdocFile(store, nodeId)
  const fileNode = getNodeOfKind(store, nodeId, 'file') as NodeRecord<'file'> | undefined
  const fileNodeId = fileNode?.id
  const nodeAnnotations = useMemo(() => annotationsOfNode(store, nodeId), [store, nodeId])
  const pathKey = state.path ?? `superdoc:${nodeId}`
  const { annotations, store: annotStore } = useLocalBrowseStore({
    path: pathKey,
    fileNodeId,
    nodeAnnotations,
    onUpdateNode: onPatchFileNode ? (patch) => onPatchFileNode(nodeId, patch) : undefined,
  })
  const title = fileNode?.title || t('超级文档')
  const tabCtx = useMemo<UnderstandTabContext>(
    () => ({ kind: 'doc', title, detail: pathKey }),
    [title, pathKey],
  )
  const aiContext = (_term: string, _occurrence = 0): UnderstandTabContext => ({
    kind: 'doc',
    title,
    detail: pathKey,
    surroundings: '',
  })
  const bridge = useGuestSelectionBridge({
    scope: 'superdoc',
    annotations,
    store: annotStore,
    tab: tabCtx,
    aiContext,
    onToast,
  })
  if (state.loading) return <LoadingPane label={t('正在读取超级文档…')} />
  if (state.error) return <ErrorPane error={state.error} />
  if (!state.html.trim()) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
        <div className="text-[12.5px] text-ink-faint">{t('这份超级文档还是空的')}</div>
        {onOpenSource && (
          <button
            type="button"
            onClick={onOpenSource}
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-soft transition hover:border-seal/50 hover:text-seal"
          >
            {t('编辑 HTML 源码')}
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <SuperDocView
        html={state.html}
        onMethodCall={onMethodCall}
        onSuperLink={onSuperLink}
        annotations={annotations}
        onBrowseSelection={bridge.handleBrowseSelection}
        onGuestAction={bridge.handleGuestAction}
        menuActive={bridge.menuActive}
        onMarkAction={bridge.handleMarkAction}
        onMarkHover={bridge.handleMarkHover}
        onMarkLeave={bridge.handleMarkLeave}
        onBrowseDismiss={bridge.dismissTip}
      />
      {bridge.overlay}
      {onOpenSource && (
        <button
          type="button"
          onClick={onOpenSource}
          className="absolute right-3 top-3 z-10 rounded-lg border border-line/80 bg-card/90 px-2.5 py-1 text-[11px] font-medium text-ink-soft shadow-sm backdrop-blur transition hover:border-seal/50 hover:text-seal"
        >
          {t('编辑源码')}
        </button>
      )}
    </div>
  )
}

export interface ClassroomTabViewProps {
  store: LearnStore
  nodeId: string
  onOpenTab: (kind: string, targetId: string, extra?: Record<string, unknown>) => void
  onOpenSource?: () => void
  onToast?: (message: string) => void
}

export function ClassroomTabView({
  store,
  nodeId,
  onOpenTab,
  onOpenSource,
  onToast,
}: ClassroomTabViewProps) {
  const state = useClassroomFile(store, nodeId)
  const fileNode = getNodeOfKind(store, nodeId, 'file') as NodeRecord<'file'> | undefined

  const handleUpdate = useCallback(
    (entity: ClassroomEntity) => {
      if (!state.path) {
        onToast?.(t('这份课堂没有可写入的 XML 文件'))
        return
      }
      const xml = serializeLessonXml({
        ...entity.course,
        title: entity.course.title || entity.title,
      })
      void vfsBus.write(state.path, xml, { source: 'ui' }).then((res) => {
        if (!res.ok) {
          onToast?.(res.error || t('课堂 XML 保存失败'))
          return
        }
        onToast?.(t('课堂 XML 已保存'))
      })
    },
    [state.path, onToast],
  )

  const title = useMemo(
    () => fileNode?.title || state.course?.title || t('课堂'),
    [fileNode?.title, state.course?.title],
  )

  if (state.loading) return <LoadingPane label={t('正在读取课堂 XML…')} />
  if (state.error) return <ErrorPane error={state.error} />
  if (!state.course) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
        <div className="text-[12.5px] text-ink-faint">{t('这份课堂还没有画面')}</div>
        {onOpenSource && (
          <button
            type="button"
            onClick={onOpenSource}
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-soft transition hover:border-seal/50 hover:text-seal"
          >
            {t('编辑 XML 源码')}
          </button>
        )}
      </div>
    )
  }
  return (
    <ClassroomView
      classroomId={nodeId}
      store={store}
      courseOverride={state.course}
      titleOverride={title}
      dslFormat="xml"
      onOpenTab={onOpenTab}
      onUpdateClassroom={handleUpdate}
      onEditSource={onOpenSource}
      onToast={onToast}
    />
  )
}
