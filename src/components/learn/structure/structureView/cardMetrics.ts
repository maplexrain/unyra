/**
 * Card size and height formulas: the single source of numbers lives in
 * `learn/v4/canvasMetrics.ts` (derived layouts use the same source).
 * This module only re-exports on the UI side, keeping existing import paths intact.
 */

export {
  OUTLINE_HEAD,
  CARD_META_ROW,
  SLOT_ROW,
  NOTE_ROW,
  CARD_FRAME_H,
  CARD_PAD_B,
  DOC_LINE_H,
  DOC_LINES,
  DOC_BODY_H,
  NOTE_SUMMARY_CARD_H,
  noteCardHeight,
  examCardHeight,
  docCardHeight,
  groupCardHeight,
} from '../../../../learn/v4/canvasMetrics'
