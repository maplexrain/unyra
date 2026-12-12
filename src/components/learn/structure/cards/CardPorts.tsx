/**
 * 卡片两端的圆把手：右 = 出线（可以拖出去连别人），左 = 进线（只是接线的落点）。
 *
 * 圆 = 普通连接不带认领；菱形（大纲目标项那一排）= 认领某个接口。
 * 圆心压在 1px 边框的**中线**上、离卡片顶部 EDGE_ANCHOR_Y——与连线的锚点同一个值，
 * 线才会正好从把手中心穿出去。
 */

import { memo } from 'react'
import { t } from '../../../../i18n'
import type { NodeKind } from '../../../../learn/v4/types'
import { EDGE_ANCHOR_Y, type CardView } from '../structureView'

/** 哪些类型能拖出线：大纲的出线全走目标项的菱形口，挂件与入口没有出线 */
const OUT_KINDS = new Set<NodeKind>(['doc', 'video', 'exam', 'superdoc', 'file', 'web', 'note', 'classroom'])

function outTitleOf(kind: NodeKind): string {
  if (kind === 'classroom') return t('拖出去连到笔记、考试、超级文档或文件节点')
  if (kind === 'note') return t('拖出去连到文件节点')
  if (kind === 'exam' || kind === 'superdoc') return t('拖出去连到笔记或文件节点')
  if (kind === 'file' || kind === 'web') return t('拖出去连到下级节点')
  return t('拖出去连到另一个节点')
}

export const CardPorts = memo(function CardPorts({ card }: { card: CardView }) {
  return (
    <>
      {OUT_KINDS.has(card.kind) && (
        <div
          data-link-handle={card.uuid}
          title={outTitleOf(card.kind)}
          className="topo-port is-out"
          style={{ top: EDGE_ANCHOR_Y }}
        />
      )}
      <div className="topo-port is-in" style={{ top: EDGE_ANCHOR_Y }} />
    </>
  )
})
