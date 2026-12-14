/**
 * 内容渲染显示层（content surface）：渲染后的文字 DOM 与「这一段在源码里是哪一段」的唯一口径。
 *
 * 三件事都在这里，各文件只管一件：
 * - `bind.ts`  元素 ↔ 源文区间：渲染后遍历文字节点、按顺序归位，把区间写到每个元素上；
 *              选区 → 区间也只读这份索引（公式、代码、跨段选择都不必各自猜）。
 * - `doc.ts`   Markdown / TeX / Typst 正文的选区 → SurfaceSelection（词条、锚点、既有标注）。
 * - `pdf.ts`   pdf.js 文字层的页文字流与区间；选区 → 页码 + 页内矩形 + 页内字符区间。
 *
 * 这一层**不改正文**：额外信息（标记 / 了解 / 注解）在渲染完之后挂上去（文档页走
 * lib/annotation 的包裹式渲染，PDF 走页内矩形覆盖层），源文一个字符也不动；
 * `extras.ts` 把「挂额外信息 → 绑区间」的顺序收成一处，免得各处自己排错序。
 * 上层的选词菜单、注解写入、分栏跟随只消费这里的区间，不各自去 `indexOf`。
 */
export { bindTextRanges, markSurface, nearestSurface, selectionSpan, surfaceSpanAt, surfaceTextOf } from './bind'
export type { SurfaceKind, SurfaceSpan } from './bind'
export { bindSurface, mountExtras, patchExtras } from './extras'
export { docSelection, excerptAround, normalizeSelectionText, readWindowSelection } from './doc'
export { bindPdfPage, pdfPageText, pdfSelectionAt } from './pdf'
export type { PdfPageSelection, PdfTextItemLike } from './pdf'
export type { SurfaceSelection, SurfaceTarget } from './types'
