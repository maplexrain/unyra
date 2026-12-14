/**
 * 画布卡片的尺寸口径（唯一一份）：宽度按类型查表，高度按内容行数算。
 *
 * 这些数字同时喂三处——派生铺排的碰撞检测、命中选择、组件的实际渲染；
 * 以前它们散在 `structure.ts` 与 `structureView/cardMetrics.ts`，现在收拢到这里，
 * 由 `learn/structure.ts` 与 UI 侧 `cardMetrics.ts` 共同 re-export，杜绝第二套数。
 */

export const CARD_W = 240
export const CARD_H = 94
/** 项目卡是普通卡的 1.5 倍宽（装路径行与目录树） */
export const PROJ_CARD_W = Math.round(CARD_W * 1.5)
/** 归纳卡略宽于普通卡：一行要同时放类型图标、标题和接入点 */
export const GROUP_CARD_W = 288
/** 笔记卡默认与文档卡同宽：新建笔记和文档看起来是同一档卡片 */
export const NOTE_CARD_W = CARD_W

/* ---------- 高度公式用到的行高常量 ---------- */

/** 卡片标题行高度（含上下 padding） */
export const OUTLINE_HEAD = 44
/** 标题下方的 tags + 创建时间行；除归纳卡外都要留这一行 */
export const CARD_META_ROW = 18
/** 每一行成员 / 考试记录的高度 */
export const SLOT_ROW = 22
/** 卡片底部那条注释标签的高度 */
export const NOTE_ROW = 20
/** 卡片上下边框合计厚度 */
export const CARD_FRAME_H = 2
/** 内容与下边框之间的留白 */
export const CARD_PAD_B = 8
/** 摘要每行行高（钉住整数，避免比例值带小数） */
export const DOC_LINE_H = 15
/** 有正文的文档卡固定两行摘要 */
export const DOC_LINES = 2
/** 有正文的文档卡：边框 + 标题行 + 元信息行 + 两行摘要 + 底部内边距 */
export const DOC_BODY_H = CARD_FRAME_H + OUTLINE_HEAD + CARD_META_ROW + DOC_LINES * DOC_LINE_H + CARD_PAD_B
/** 带总结的笔记卡最大高度（真实高度由 CSS 决定） */
export const NOTE_SUMMARY_CARD_H = 268

/* ---------- 拓扑文档卡上的 learn 概念列表 ---------- */
/** 列表与摘要之间的上间距 */
export const TOPO_LEARN_MT = 4
/** 列表上内边距 */
export const TOPO_LEARN_PAD_T = 4
/** 「概念」表头高度 */
export const TOPO_LEARN_HEAD = 14
/** 每条概念一行的高度 */
export const TOPO_LEARN_ROW = 16
/** 列表下内边距（顶替卡片原来的 CARD_PAD_B） */
export const TOPO_LEARN_PAD_B = CARD_PAD_B

/**
 * 文档卡上概念列表的总高：上间距 + 1px 分隔线 + 上下内边距 + 表头 + 每条一行。
 * 渲染件用同一批常量写死行高，派生层的卡高与 DOM 必须一像素不差。
 */
export function topoLearnListHeight(count: number): number {
  if (count <= 0) return 0
  return TOPO_LEARN_MT + 1 + TOPO_LEARN_PAD_T + TOPO_LEARN_HEAD + count * TOPO_LEARN_ROW + TOPO_LEARN_PAD_B
}

export function docCardHeight(hasExcerpt: boolean, learnCount = 0): number {
  if (!hasExcerpt) return CARD_H
  if (learnCount > 0) {
    return CARD_FRAME_H + OUTLINE_HEAD + CARD_META_ROW + DOC_LINES * DOC_LINE_H + topoLearnListHeight(learnCount)
  }
  return DOC_BODY_H
}

/**
 * 归纳卡高度：标题行 + 每个被内嵌节点一行 + 底部留白。
 * 行高复用 SLOT_ROW，接入点的 y 才能和实测位置对上（同 groupAnchorY）。
 * 空归纳卡只显示一句「把节点拖进来」，按普通卡高给。
 */
export function groupCardHeight(count: number): number {
  if (!count) return CARD_H
  return Math.max(CARD_FRAME_H + OUTLINE_HEAD + count * SLOT_ROW + CARD_PAD_B, CARD_H)
}

export function noteCardHeight(hasSummary: boolean, summaryChars = 0): number {
  if (!hasSummary) return CARD_H
  const lines = Math.max(1, Math.ceil(summaryChars / 22))
  return Math.min(NOTE_SUMMARY_CARD_H, OUTLINE_HEAD + CARD_META_ROW + 14 + lines * 14 + CARD_FRAME_H)
}

export function examCardHeight(rows: number): number {
  if (!rows) return CARD_H
  return Math.max(CARD_FRAME_H + OUTLINE_HEAD + CARD_META_ROW + (rows + 1) * SLOT_ROW + CARD_PAD_B, CARD_H)
}

/* ---------- 网页卡 ---------- */

/**
 * 网页卡比普通卡宽 1/5（208 → 250）：标题行要同时装站点 logo 与一整句网页标题
 * （「Coinbase - Buy and sell crypto」这种），208 只够放下域名。
 */
export const WEB_CARD_W = Math.round(CARD_W * 1.2)
/** 标题行下面的截图区：有真实截图尺寸时按比例长高；没有尺寸时用 0.62 的视口比例兜底 */
export const WEB_SHOT_W = WEB_CARD_W - 18
/** 截图区最小高度（极宽的截图 / 空态占位） */
export const WEB_SHOT_H = 88
const WEB_SHOT_ASPECT_FALLBACK = 0.62
/** 截图区高度：完整显示整张图，不裁切；这里只决定画布给卡片留多高 */
export function webShotHeight(shotAspect?: number): number {
  const aspect = typeof shotAspect === 'number' && Number.isFinite(shotAspect) && shotAspect > 0 ? shotAspect : WEB_SHOT_ASPECT_FALLBACK
  return Math.max(WEB_SHOT_H, Math.round(WEB_SHOT_W * aspect))
}
/** 网页卡总高：边框 + 标题行 + 元信息行 + 截图 + 底部留白 */
export function webCardHeight(shotAspect?: number): number {
  return CARD_FRAME_H + OUTLINE_HEAD + CARD_META_ROW + webShotHeight(shotAspect) + CARD_PAD_B
}
export const WEB_CARD_H = webCardHeight()


