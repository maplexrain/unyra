/**
 * Convert annotations into the guest-script paint specs shared by all iframe guest surfaces
 * (web tabs and super-doc now; future opaque-origin renderers later). Keeps the spec/card
 * rule in one place instead of copying it into each bridge.
 */
import type { Annotation } from '../../../learn/types'
import { annotationAnchorOf, annotationDomKey, followUpCountOfGloss, primaryGlossOf } from '../../../learn/annotationModel'
import type { WebAnnotSpec, WebTextAnchor } from '../../../../shared/webMarks'
import { FOLLOW_UP_COUNT_TEXT } from '../../../../shared/understandFollowUp'
import { annotationHighlightOf } from '../../../learn/annotationHighlight'
import { t } from '../../../i18n'

/** Guest text-range anchor for an annotation: accepts legacy web anchors and canonical browse anchors */
export function guestAnchorOf(a: Annotation): WebTextAnchor | undefined {
  const anchor = annotationAnchorOf(a)
  if (anchor.type === 'web') return anchor
  if (anchor.type === 'browse') {
    return {
      type: 'web',
      start: anchor.start,
      end: anchor.end,
      quote: anchor.quote,
      ...(anchor.prefix ? { prefix: anchor.prefix } : {}),
      ...(anchor.suffix ? { suffix: anchor.suffix } : {}),
    }
  }
  return undefined
}

export function guestMarkSpecs(annotations: Annotation[] | undefined): WebAnnotSpec[] {
  return (annotations ?? []).map((a) => {
    const primary = primaryGlossOf(a)
    const body = primary?.body ?? ''
    const followUps = followUpCountOfGloss(primary)
    const actions: Array<{ id: string; label: string; text?: string }> = []
    if (body.trim()) {
      actions.push({
        id: 'followup',
        label: t('Follow up'),
        ...(followUps ? { text: t(FOLLOW_UP_COUNT_TEXT, followUps) } : {}),
      })
    }
    actions.push({ id: 'edit', label: t(body.trim() ? 'Explanation' : 'Write explanation') })
    const anchor = guestAnchorOf(a)
    const highlight = annotationHighlightOf(a)
    return {
      term: a.term,
      body,
      kind: 'note',
      ...(a.occurrence ? { occurrence: a.occurrence } : {}),
      ...(anchor ? { anchor } : {}),
      ...(highlight !== 'theme' ? { highlight } : {}),
      id: annotationDomKey(a),
      card: { actions },
    }
  })
}