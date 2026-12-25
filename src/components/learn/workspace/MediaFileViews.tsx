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
  const title = fileNode?.title || t('Super document')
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
  if (state.loading) return <LoadingPane label={t('Loading super document…')} />
  if (state.error) return <ErrorPane error={state.error} />
  if (!state.html.trim()) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
        <div className="text-[12.5px] text-ink-faint">{t('This super document is empty')}</div>
        {onOpenSource && (
          <button
            type="button"
            onClick={onOpenSource}
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-soft transition hover:border-seal/50 hover:text-seal"
          >
            {t('Edit HTML source')}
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
          {t('Edit source')}
        </button>
      )}
    </div>
  )
}

export interface ClassroomTabViewProps {
  store: LearnStore
  nodeId: string
  /** Whether this tab is the visible one (keepalive layers stay mounted while hidden) */
  active?: boolean
  onOpenSource?: () => void
  onToast?: (message: string) => void
}

export function ClassroomTabView({
  store,
  nodeId,
  active = true,
  onOpenSource,
  onToast,
}: ClassroomTabViewProps) {
  const state = useClassroomFile(store, nodeId)
  const fileNode = getNodeOfKind(store, nodeId, 'file') as NodeRecord<'file'> | undefined

  const handleUpdate = useCallback(
    (entity: ClassroomEntity) => {
      if (!state.path) {
        onToast?.(t('This classroom has no XML file to write to'))
        return
      }
      const xml = serializeLessonXml({
        ...entity.course,
        title: entity.course.title || entity.title,
      })
      void vfsBus.write(state.path, xml, { source: 'ui' }).then((res) => {
        if (!res.ok) {
          onToast?.(res.error || t('Failed to save classroom XML'))
          return
        }
        onToast?.(t('Classroom XML saved'))
      })
    },
    [state.path, onToast],
  )

  const title = useMemo(
    () => fileNode?.title || state.course?.title || t('Classroom'),
    [fileNode?.title, state.course?.title],
  )

  if (state.loading) return <LoadingPane label={t('Loading classroom XML…')} />
  if (state.error) return <ErrorPane error={state.error} />
  if (!state.course) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
        <div className="text-[12.5px] text-ink-faint">{t('This classroom has no scenes yet')}</div>
        {onOpenSource && (
          <button
            type="button"
            onClick={onOpenSource}
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-soft transition hover:border-seal/50 hover:text-seal"
          >
            {t('Edit XML source')}
          </button>
        )}
      </div>
    )
  }
  return (
    <ClassroomView
      classroomId={nodeId}
      store={store}
      active={active}
      courseOverride={state.course}
      titleOverride={title}
      dslFormat="xml"
      onUpdateClassroom={handleUpdate}
    />
  )
}

