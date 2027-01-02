import type { GoalKnowledgeItem } from '../../../learn/types/knowledge'
import { removeKnowledgeAnnotation } from '../../../learn/knowledgeAnnotations'
import { t } from '../../../i18n'
import { requestAnnotationJump } from '../annotationJump'
import { KnowledgeBasePage } from '../knowledge/KnowledgeBasePage'
import type { GroupBodyCtx } from './GroupBodyCtx'

type Props = Pick<
  GroupBodyCtx,
  'store' | 'getLatest' | 'set' | 'openTab' | 'onToast' | 'canvasChannel'
> & {
  goalId: string | null
  /** Called after a successful jump to the source (the overlay host closes its window). */
  onAfterOpenSource?: () => void
}

/** Knowledge tab: entry deletion and 'open source and locate' must cover both the knowledge base and the original document marks. */
export function GroupKnowledgeTab({
  store,
  goalId,
  getLatest,
  set,
  openTab,
  onToast,
  canvasChannel,
  onAfterOpenSource,
}: Props) {
  const removeKnowledgeItem = (item: GoalKnowledgeItem) => {
    if (!goalId) return
    set(removeKnowledgeAnnotation(getLatest(), goalId, item.id))
    onToast(t('Removed from definitions; source mark removed too'))
  }

  const locateKnowledgeSource = (item: GoalKnowledgeItem) => {
    const sourceId = item.sourceNodeId
    const annotation = item.annotation
    if (!sourceId || !annotation) {
      onToast(t('Source node was deleted; cannot locate'))
      return
    }
    const source = store.nodes[sourceId]
    if (!source) {
      onToast(t('Source node was deleted; cannot locate'))
      return
    }
    if (source.kind === 'doc') {
      requestAnnotationJump(sourceId, annotation, 'teaching', 'locate')
      openTab({ kind: 'teach', nodeId: sourceId })
      onAfterOpenSource?.()
      return
    }
    if (source.kind === 'web' || source.kind === 'file') {
      const target = source.kind === 'web' ? 'web' : 'file'
      requestAnnotationJump(sourceId, annotation, target, 'locate')
      if (canvasChannel.onOpenFileNode) {
        canvasChannel.onOpenFileNode(sourceId)
        onAfterOpenSource?.()
      } else onToast(t('Cannot open source node'))
      return
    }
    onToast(t('Opening this source type is not supported yet'))
  }

  return (
    <KnowledgeBasePage
      store={store}
      goalId={goalId}
      onDelete={removeKnowledgeItem}
      onLocate={locateKnowledgeSource}
    />
  )
}
