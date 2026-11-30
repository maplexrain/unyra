/**
 * 教学文档阅读列的宽度约束：最小 800，最大为容器宽 - 400。
 *
 * 800 是正文可读性的下限（与 typography.css 的 `.doc-reader` 同源）；400 是两侧
 * 竖排划词菜单的落脚位。两者冲突时 **min 优先**：窗口不够宽也保 800，由滚动容器
 * 横向滚动，而不是把正文压到 800 以下。
 *
 * 例外：**阅读区容器本身 < 1020px** 时正文满宽，不设上下限，拖拽手柄也隐藏
 * （见 typography.css 的 `@container doc-reader`）。
 */
export const DOC_READER_MIN_WIDTH = 800
export const DOC_READER_SIDE_GUTTER = 400
export const DOC_READER_FULL_WIDTH_BREAKPOINT = 1020

export interface DocReaderWidthLimits {
  minWidth: number
  maxWidth: number
}

/** 容器 < 1020：阅读列满宽，不再套 800 下限与 100%-400 上限 */
export function isDocReaderFullWidth(containerWidth: number): boolean {
  return Number.isFinite(containerWidth) && containerWidth < DOC_READER_FULL_WIDTH_BREAKPOINT
}

export function docReaderWidthLimits(containerWidth: number): DocReaderWidthLimits {
  const safe = Number.isFinite(containerWidth) ? Math.max(0, Math.round(containerWidth)) : 0
  if (isDocReaderFullWidth(safe)) return { minWidth: 0, maxWidth: Math.max(1, safe) }
  return {
    minWidth: DOC_READER_MIN_WIDTH,
    maxWidth: Math.max(1, safe - DOC_READER_SIDE_GUTTER),
  }
}

/** 先按 max 收，再按 min 抬：CSS 的 min-width 同样压过 max-width，两处口径一致 */
export function clampDocReaderWidth(width: number, limits: DocReaderWidthLimits): number {
  const safe = Number.isFinite(width) ? width : limits.minWidth
  return Math.max(limits.minWidth, Math.min(limits.maxWidth, Math.round(safe)))
}
