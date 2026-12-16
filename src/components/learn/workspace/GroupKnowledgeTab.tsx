import type { GoalKnowledgeItem } from '../../../learn/types/knowledge'
import { removeKnowledgeAnnotation } from '../../../learn/knowledgeAnnotations'
import { t } from '../../../i18n'
import { requestAnnotationJump } from '../annotationJump'
import { KnowledgeBasePage } from '../knowledge/KnowledgeBasePage'
import type { GroupBodyCtx } from './GroupBodyCtx'

type Props = Pick<
  GroupBodyCtx,
  'store' | 'getLatest' | 'set' | 'openTab' | 'onToast' | 'canvasChannel'
> & { goalId: string | null }

/** Knowledge tab: entry deletion and 'open source and locate' must cover both the knowledge base and the original document marks. */
export function GroupKnowledgeTab({
  store,
  goalId,
  getLatest,
  set,
  openTab,
  onToast,
  canvasChannel,
}: Props) {
  const removeKnowledgeItem = (item: GoalKnowledgeItem) => {
    if (!goalId) return
    set(removeKnowledgeAnnotation(getLatest(), goalId, item.id))
    onToast(t('已从释义删除，原文标记同步移除'))
  }

  const locateKnowledgeSource = (item: GoalKnowledgeItem) => {
    const sourceId = item.sourceNodeId
    const annotation = item.annotation
    if (!sourceId || !annotation) {
      onToast(t('来源节点已删除，无法定位'))
      return
    }
    const source = store.nodes[sourceId]
    if (!source) {
      onToast(t('来源节点已删除，无法定位'))
      return
    }
    if (source.kind === 'doc') {
      requestAnnotationJump(sourceId, annotation, 'teaching', 'locate')
      openTab({ kind: 'teach', nodeId: sourceId })
      return
    }
    if (source.kind === 'web' || source.kind === 'file') {
      const target = source.kind === 'web' ? 'web' : 'file'
      requestAnnotationJump(sourceId, annotation, target, 'locate')
      if (canvasChannel.onOpenFileNode) canvasChannel.onOpenFileNode(sourceId)
      else onToast(t('无法打开来源节点'))
      return
    }
    onToast(t('暂不支持打开这种来源'))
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
