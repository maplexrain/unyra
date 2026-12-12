/**
 * 卡片尺寸与高度公式：唯一一份数字在 `learn/v4/canvasMetrics.ts`（派生铺排也用同一份）。
 * 这里只做 UI 侧的 re-export，保留既有 import 路径。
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
  EMPTY_OUTLINE_H,
  noteCardHeight,
  examCardHeight,
  outlineCardHeight,
  docCardHeight,
  groupCardHeight,
} from '../../../../learn/v4/canvasMetrics'
