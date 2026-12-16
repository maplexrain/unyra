/**
 * The **pure logic** facade for the structure canvas.
 *
 * Implementation is split under structureView/ in the same directory (a pure move refactor;
 * the original file-level note was carried into structureView/derive.ts's header along with
 * deriveCanvas):
 * - cardMetrics.ts: card size constants and the height formula that derives height from
 *   content;
 * - viewModel.ts: view-model types such as CardView;
 * - palette.ts: the seven-node palette, target / edge-anchor and text-input-slot detection;
 * - derive.ts: deriveCanvas — derive a drawable graph from the store (the heart of v2);
 * - geometry.ts: edge geometry and hit testing (hitTest / edgeCurve / orthogonal A* routing
 *   / edgeAt, etc.).
 *
 * Everything here is re-exported **under its original name**; callers (components and
 * tests/structureView.test.ts, etc.) all import from this file, never from the submodules.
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
  examCardHeight,
  groupCardHeight,
} from './structureView/cardMetrics'

export type {
  GroupMemberView,
  CardView,
  ExamAttemptRow,
  CanvasEdge,
  CanvasView,
} from './structureView/viewModel'

export {
  toneOf,
  badgeOf,
  fileExtensionOf,
  toneKeyOf,
  toneHueOf,
  toneCssOf,
  toneStyleOf,
  fileTypeLabelOf,
  SLOT_ACCENT,
  EDGE_ANCHOR_Y,
  groupAnchorY,
  isTextEntryTarget,
} from './structureView/palette'

export { deriveCanvas } from './structureView/derive'

export {
  EDGE_CLEARANCE,
  EDGE_STUB,
  hitTest,
  edgeCurve,
  edgeElbow,
  edgeRoute,
  edgePathD,
  edgePointAt,
  edgeProjection,
  edgeAt,
  type Point,
} from './structureView/geometry'

export { litEdgeOf, relatedNodeIds } from './structureView/focus'

