/**
 * Round handles at both ends of a card: right = outgoing (drag out to connect to others),
 * left = incoming (just the landing point for a wire).
 *
 * A summary card only groups visually; its own outgoing has no meaning (its member rows each
 * carry outgoing handles), so the right outlet is not rendered. The left inlet stays, so other
 * nodes can still connect to the summary card and sync its members' parent. Every other node
 * type can emit edges, with any number of downstreams. The left port only means 'something may
 * attach here'; whether an upstream exists is enforced by the engine (at most one per node).
 * The circle center sits on the 1px border's **centerline**, EDGE_ANCHOR_Y from the card top —
 * the same value as the connection anchor, so the wire exits exactly through the handle center.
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
          title={t('Drag out to connect to another node')}
          className="topo-port is-out"
          style={{ top: EDGE_ANCHOR_Y }}
        />
      )}
      <div className="topo-port is-in" style={{ top: EDGE_ANCHOR_Y }} />
    </>
  )
})
