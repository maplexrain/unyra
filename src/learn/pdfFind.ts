/**
 * PDF 文档内查找：把一页的 `getTextContent()` 结果拼成可检索的字符串，
 * 再把命中区间换回页面上的归一化矩形（0~1），交给高亮层画。
 *
 * 为什么不在 TextLayer 上直接扫 DOM：高亮要能在**没挂载**的页上也定位（翻到那页再画），
 * 而页面是虚拟滚动的，DOM 只有当前窗口那几页。文本内容本来就按页取得到，
 * 所以索引建在文本上、定位落在页上，两者解耦。
 *
 * 全部是纯函数（矩阵自己算，不依赖 pdf.js），单测直接喂 items。
 */

/** pdf.js TextItem 里真正用得到的字段 */
export interface PdfFindItem {
  str?: string
  transform?: number[]
  width?: number
  height?: number
  hasEOL?: boolean
}

/** 归一化矩形：相对页面宽高的比例，与 zoom 无关 */
export interface PdfQuad {
  x: number
  y: number
  width: number
  height: number
}

/** 页面基准尺寸（scale = 1 的视口宽高） */
export interface PdfPageSize2D {
  width: number
  height: number
}

/**
 * 2×3 仿射矩阵相乘（先 base 后 m），与 pdf.js `Util.transform` 同序。
 * base 是「PDF 用户坐标 → 视口坐标」的翻转矩阵：viewport.transform。
 */
export function concatTransform(base: number[], m: number[]): number[] {
  return [
    base[0]! * m[0]! + base[2]! * m[1]!,
    base[1]! * m[0]! + base[3]! * m[1]!,
    base[0]! * m[2]! + base[2]! * m[3]!,
    base[1]! * m[2]! + base[3]! * m[3]!,
    base[0]! * m[4]! + base[2]! * m[5]! + base[4]!,
    base[1]! * m[4]! + base[3]! * m[5]! + base[5]!,
  ]
}

/** 一页的拼接文本 + 每一项在文本里的区间（项之间不插分隔符，CJK 才不会断词） */
export interface PdfPageText {
  text: string
  spans: Array<{ start: number; end: number; item: PdfFindItem }>
}

export function buildPageText(items: PdfFindItem[]): PdfPageText {
  let text = ''
  const spans: PdfPageText['spans'] = []
  for (const item of items) {
    const str = item.str ?? ''
    // 没有矩阵的项定位不出来（损坏文档里的残项），进索引只会让计数虚高
    if (!str || !item.transform) continue
    const start = text.length
    text += str
    spans.push({ start, end: text.length, item })
    // 行尾补一个空格：跨行的词组（"图 3"）才搜得到；行内不加，免得把中文词劈开
    if (item.hasEOL) text += ' '
  }
  return { text, spans }
}

/** 单项内某段字符的比例矩形：字形宽度按字符数分摊（等宽近似，够画高亮） */
function quadOfRange(
  item: PdfFindItem,
  size: PdfPageSize2D,
  from: number,
  to: number,
): PdfQuad | null {
  const str = item.str ?? ''
  const transform = item.transform
  if (!str || !transform) return null
  const base: number[] = [1, 0, 0, -1, 0, size.height]
  const tx = concatTransform(base, transform)
  const fontH = Math.hypot(tx[2]!, tx[3]!)
  const width = Math.max(0, item.width ?? 0)
  if (fontH <= 0 || width <= 0) return null
  const x = tx[4]!
  const yTop = tx[5]! - fontH
  const len = Math.max(1, str.length)
  const x0 = x + (width * from) / len
  const x1 = x + (width * to) / len
  return {
    x: Math.max(0, Math.min(1, x0 / size.width)),
    y: Math.max(0, Math.min(1, yTop / size.height)),
    width: Math.max(0.001, Math.min(1, (x1 - x0) / size.width)),
    height: Math.max(0.001, Math.min(1, fontH / size.height)),
  }
}

export interface PdfPageFindResult {
  /** 命中次数（跨项的一次命中算一次） */
  count: number
  /** 命中覆盖的矩形（可能比 count 多：一次命中跨了两项） */
  quads: PdfQuad[]
}

/**
 * 在一页里找 query（大小写不敏感的字面子串）。
 * 空 query 与空页都回 null，调用方据此跳过，不产生空结果对象。
 */
export function findInPage(
  items: PdfFindItem[],
  query: string,
  size: PdfPageSize2D,
): PdfPageFindResult | null {
  const q = query.trim()
  if (!q || !items.length) return null
  const { text, spans } = buildPageText(items)
  if (!text) return null
  const hay = text.toLowerCase()
  const needle = q.toLowerCase()
  const quads: PdfQuad[] = []
  let count = 0
  let from = 0
  while (from <= hay.length - needle.length) {
    const at = hay.indexOf(needle, from)
    if (at < 0) break
    count++
    const end = at + needle.length
    for (const span of spans) {
      const s = Math.max(at, span.start)
      const e = Math.min(end, span.end)
      if (e <= s) continue
      const quad = quadOfRange(span.item, size, s - span.start, e - span.start)
      if (quad) quads.push(quad)
    }
    // 允许重叠命中（逐字符推进），与浏览器查找的体感一致
    from = at + 1
  }
  return count > 0 ? { count, quads } : null
}
