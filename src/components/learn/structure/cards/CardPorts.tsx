/**
 * 卡片两端的圆把手：右 = 出线（可以拖出去连别人），左 = 进线（只是接线的落点）。
 *
 * 归纳卡只做视觉收纳，卡自身的「出线」没有意义（它的成员行各自有出线把手），
 * 因此不再渲染右边的出线口；左侧入线口保留，别的节点仍可连到归纳卡并同步成员父级。
 * 其余节点类型都能出线，下游数量不限；左口只表示「这里可以接入」，
 * 是否已有上游由引擎统一判（每个节点最多 1 个）。
 * 圆心压在 1px 边框的**中线**上、离卡片顶部 EDGE_ANCHOR_Y——与连线的锚点同一个值，
 * 线才会正好从把手中心穿出去。
 */

import { memo } from 'react'
import { t } from '../../../../i18n'
import { EDGE_ANCHOR_Y, type CardView } from '../structureView'

export const CardPorts = memo(function CardPorts({ card }: { card: CardView }) {
  return (
    <>
      {card.kind !== 'group' && (
        <div
          data-link-handle={card.uuid}
          title={t('拖出去连到另一个节点')}
          className="topo-port is-out"
          style={{ top: EDGE_ANCHOR_Y }}
        />
      )}
      <div className="topo-port is-in" style={{ top: EDGE_ANCHOR_Y }} />
    </>
  )
})
