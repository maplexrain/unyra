/**
 * Face of document cards and interactive classroom cards: two-line body summary /
 * 'generate document' for an empty doc / classroom generation and subtitle.
 *
 * The summary area height is a **fixed two lines** (DOC_LINES × DOC_LINE_H): the derive
 * layer computes card height from this number, and hit testing and edge anchors rely on
 * it; one line shorter or taller and the whole graph shifts out of place.
 */

import { Loader2 } from 'lucide-react'
import { t } from '../../../../i18n'
import { CARD_PAD_B, DOC_LINES, DOC_LINE_H, type CardView } from '../structureView'
import { LearnConceptIndex } from '../../note/LearnConceptIndex'

export interface DocBodyProps {
  card: CardView
  /** Key set of nodes already existing in the current goal: marks the concept list as 'created / to be created' */
  knownConceptKeys?: Set<string>
  /** Click a concept on the topology card: it stays pinned to this document card, going through the same entry as a body learn link */
  onLearnConcept?: (nodeId: string, term: string, hint?: string, at?: string) => void
  onGenerateDoc?: (nodeUuid: string) => void
  onGenerateClassroom?: (classroomId: string) => void
  /** An agent owns this node's edit claim: an empty body is being written, not waiting for the user to start it */
  claimed?: boolean
}

export function DocBody({ card, knownConceptKeys, onLearnConcept, onGenerateDoc, onGenerateClassroom, claimed }: DocBodyProps) {
  if (card.kind === 'doc' && card.excerpt) {
    const learn = card.learn ?? []
    /*
     * Has body: a summary of **exactly two lines**.
     * The outer layer only crops: height is the sum of the two line heights, **no padding**
     * (overflow is cropped on the padding box; leaving pb is like cutting an 8px window on the
     * third line and letting half of it poke out). The inner layer keeps line-clamp-2 for one
     * reason only: to show an ellipsis at the end of the second line.
     */
    return (
      <>
        <div
          className="overflow-hidden px-3"
          style={{ height: DOC_LINES * DOC_LINE_H, marginBottom: learn.length ? 0 : CARD_PAD_B }}
        >
          <div className="line-clamp-2 text-[11px] text-ink-soft" style={{ lineHeight: `${DOC_LINE_H}px` }}>
            {card.excerpt}
          </div>
        </div>
        {learn.length > 0 && (
          <LearnConceptIndex
            entries={learn}
            knownConceptKeys={knownConceptKeys}
            variant="topo"
            onOpen={(entry) => onLearnConcept?.(card.uuid, entry.term, entry.hint || undefined, entry.at || undefined)}
          />
        )}
      </>
    )
  }

  if (card.kind === 'doc' && card.blank) {
    /*
     * Empty document: offer 'generate document'. The entity is already in place (created the
     * moment the goal item was clicked); clicking hands this document to the agent's workflow
     * to fill in the body.
     */
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        {claimed ? (
          <ClaimedEditing />
        ) : (
          <span className="text-[11px] text-ink-faint">{t('No content yet')}</span>
        )}
        {!claimed && onGenerateDoc && (
          <button
            type="button"
            className="topo-btn shrink-0"
            onClick={() => {
              onGenerateDoc(card.uuid)
            }}
          >
            {t('Generate document')}
          </button>
        )}
      </div>
    )
  }

  if (card.kind === 'classroom' && card.blank) {
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        {claimed ? (
          <ClaimedEditing />
        ) : (
          <span className="text-[11px] text-ink-faint">{t('Lesson is still empty')}</span>
        )}
        {!claimed && onGenerateClassroom && (
          <button type="button" className="topo-btn shrink-0" onClick={() => onGenerateClassroom(card.uuid)}>
            {t('Generate classroom')}
          </button>
        )}
      </div>
    )
  }

  return (
    <div title={card.subtitle} className="truncate px-3 pb-2 text-[11px] text-ink-soft">
      {card.subtitle}
    </div>
  )
}

/**
 * Claimed but still empty: the body is being written right now. A spin tells the wait apart from
 * "nothing happened", while the breathing text keeps the card quieter than a progress bar.
 */
function ClaimedEditing() {
  return (
    <span className="topo-editing-label" role="status">
      <Loader2 size={11} className="topo-editing-spin" aria-hidden="true" />
      <span className="topo-editing-text">{t('Editing…')}</span>
    </span>
  )
}
