/**
 * 内容渲染显示层（content surface）的**区间绑定**。
 *
 * 这一层要解决的是同一件事在三种载体上的重复：Markdown 渲染出来的正文、纯文本预览、
 * PDF 文字层。它们都有「画给用户看的文字」和「这段文字在源文里是哪一段」两套坐标，
 * 而选词菜单、注解锚点、分栏跟随都只需要第二套坐标。以前每处自己拿文字去 `indexOf`，
 * 同一个词出现几次就各标各的；这里把它收成一条规则：
 *
 * - 渲染后按**文档顺序**遍历文字节点，用一个只前进的游标在 surface 文本里各归其位
 *   （同一段文字出现多次也按出现顺序分配，不会都指向第一次）；
 * - 每一个文字节点把区间**向上合并**到它的所有祖先元素，元素上写
 *   `data-src-start` / `data-src-end`——这就是「元素在源码内容里对应的索引范围」；
 * - 选区 → 区间只认这两个属性/这份索引，不再重新全文搜索。
 *
 * 「源文」对 Markdown 是 md 源码，对 PDF 是这一页的文字流（pdf.js 的 textContent 按
 * 顺序拼出来的那一串）。两者都允许渲染把连续空白折成一个空格，规则同 lib/sourceMap。
 *
 * 绑定是幂等的：重建正文、或者注解补丁在正文里插了新 span，再跑一遍即可；
 * 旧区间会先清掉，免得残留一个指向别处的范围。
 */
import { findFrom, offsetWithin } from '../sourceMap'

export interface SurfaceSpan {
  start: number
  end: number
}

export type SurfaceKind = 'doc' | 'pdf' | 'plain'

/**
 * 绑定要跳过的结构：公式排版件与图形/仿真组件里的字符与源文不同形，绑上去只会指错；
 * 代码块**不跳过**——它的文字与源文逐字相同，恰恰是最该有精确区间的一类。
 */
const BIND_SKIP =
  'img, svg, canvas, .katex, .katex-display, .moji-plot, .moji-mermaid, .moji-pisc, [data-src-skip]'

const textSpans = new WeakMap<Text, SurfaceSpan>()
const boundByRoot = new WeakMap<HTMLElement, Set<Text>>()
const surfaceTexts = new WeakMap<HTMLElement, string>()

/** 这个 DOM 是不是内容渲染显示层、是哪一种、对着哪一份文本 */
export function markSurface(root: HTMLElement, kind: SurfaceKind, text: string): void {
  root.setAttribute('data-content-surface', kind)
  surfaceTexts.set(root, text)
}

export function surfaceTextOf(root: HTMLElement): string {
  return surfaceTexts.get(root) ?? ''
}

function accepted(node: Text, skip: string): boolean {
  const parent = node.parentElement
  if (!parent || parent.closest(skip)) return false
  return node.data.length > 0
}

function textNodesOf(root: HTMLElement, skip: string): Text[] {
  const doc = root.ownerDocument ?? document
  const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */, {
    acceptNode: (n) => (accepted(n as Text, skip) ? 1 : 2),
  })
  const out: Text[] = []
  let n = walker.nextNode()
  while (n) {
    out.push(n as Text)
    n = walker.nextNode()
  }
  return out
}

function firstTextIn(node: Node): Text | null {
  const doc = node.ownerDocument ?? document
  const walker = doc.createTreeWalker(node, 4, {
    acceptNode: (n) => (accepted(n as Text, BIND_SKIP) ? 1 : 2),
  })
  return walker.nextNode() as Text | null
}

function lastTextIn(node: Node): Text | null {
  const doc = node.ownerDocument ?? document
  const walker = doc.createTreeWalker(node, 4, {
    acceptNode: (n) => (accepted(n as Text, BIND_SKIP) ? 1 : 2),
  })
  let last: Text | null = null
  let n = walker.nextNode()
  while (n) {
    last = n as Text
    n = walker.nextNode()
  }
  return last
}

/** 选区端点落在元素上（整段被选中）时，取邻近的第一个/最后一个可绑定文字节点 */
function textFor(container: Node, offset: number, forward: boolean): Text | null {
  if (container.nodeType === 3) return container as Text
  const pick = (from: Node | null, back: boolean): Text | null => {
    let n = from
    while (n) {
      const t = back ? lastTextIn(n) : firstTextIn(n)
      if (t) return t
      n = back ? n.previousSibling : n.nextSibling
    }
    return null
  }
  const kids = container.childNodes
  if (forward) return pick(kids[offset] ?? null, false) ?? lastTextIn(container)
  return pick(offset > 0 ? kids[offset - 1] : null, true) ?? firstTextIn(container)
}

function mergeInto(el: HTMLElement | null, span: SurfaceSpan, stop: HTMLElement): void {
  let cur = el
  while (cur && cur !== stop.parentElement) {
    const rawStart = cur.getAttribute('data-src-start')
    const rawEnd = cur.getAttribute('data-src-end')
    const start = rawStart === null ? span.start : Math.min(Number(rawStart), span.start)
    const end = rawEnd === null ? span.end : Math.max(Number(rawEnd), span.end)
    cur.setAttribute('data-src-start', String(start))
    cur.setAttribute('data-src-end', String(end))
    if (cur === stop) break
    cur = cur.parentElement
  }
}

function clearRanges(root: HTMLElement): void {
  // 上一次绑上、这一次没再对上的文字节点，索引必须一起作废：WeakMap 不能枚举，
  // 但每个 root 记得住自己那份集合（正文重建后旧节点退役，集合跟着换）。
  const prev = boundByRoot.get(root)
  if (prev) {
    for (const node of prev) textSpans.delete(node)
    prev.clear()
  }
  root.removeAttribute('data-src-start')
  root.removeAttribute('data-src-end')
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-src-start]'))) {
    el.removeAttribute('data-src-start')
    el.removeAttribute('data-src-end')
  }
}

/**
 * 把渲染后的文字流对回 surface 文本，给沿途每个元素写上源文区间。
 *
 * 返回成功绑上的文字节点数（0 说明这份 DOM 与文本完全对不上，调用方不该假设有区间）。
 * 绑定失败不会中断后面的节点——一个公式占位、一处被改写过的引用，都只是那一小段没有区间。
 */
export function bindTextRanges(root: HTMLElement, text: string, kind: SurfaceKind): number {
  markSurface(root, kind, text)
  clearRanges(root)
  let boundSet = boundByRoot.get(root)
  if (!boundSet) {
    boundSet = new Set<Text>()
    boundByRoot.set(root, boundSet)
  }
  let cursor = 0
  let bound = 0
  for (const node of textNodesOf(root, BIND_SKIP)) {
    if (!node.data.trim()) continue
    const span = findFrom(text, node.data, cursor)
    if (!span) continue
    textSpans.set(node, span)
    boundSet.add(node)
    cursor = span.end
    bound += 1
    mergeInto(node.parentElement, span, root)
  }
  root.setAttribute('data-src-bound', String(bound))
  return bound
}

function spanOfElement(el: Element | null): SurfaceSpan | null {
  const holder = el?.closest<HTMLElement>('[data-src-start]')
  if (!holder) return null
  const start = Number(holder.getAttribute('data-src-start'))
  const end = Number(holder.getAttribute('data-src-end'))
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
  return { start, end }
}

/** 某个 DOM 节点落在 surface 文本的哪一段（元素按最近的已绑定祖先算） */
export function surfaceSpanAt(node: Node | null): SurfaceSpan | null {
  if (!node) return null
  if (node.nodeType === 3) {
    const span = textSpans.get(node as Text)
    if (span) return span
    return spanOfElement((node as Text).parentElement)
  }
  if (node.nodeType === 1) return spanOfElement(node as Element)
  return null
}

/**
 * 选区 → surface 文本区间。
 *
 * 起点取「选区第一个文字节点」内的偏移，终点取最后一个；跨段落、跨公式时中间被跳过的
 * 语法/公式自然被区间跨过。两个端点都绑不上（整篇 DOM 还没绑定）时返回 null，
 * 由调用方退回文字匹配或直接不认。
 *
 * `scope` 是调用方认识的容器（正文根、PDF 的页容器）：surface 根可能是它自己，
 * 也可能是它里面那一层渲染器（MarkdownView / PDF 文字层），这里两者都认。
 */
export function selectionSpan(scope: HTMLElement, range: Range): SurfaceSpan | null {
  if (range.collapsed) return null
  const surface = nearestSurface(scope, range.commonAncestorContainer)
  if (!surface) return null
  const text = surfaceTextOf(surface)
  if (!text) return null

  const startNode = textFor(range.startContainer, range.startOffset, true)
  const endNode = textFor(range.endContainer, range.endOffset, false)
  if (!startNode || !endNode) return null

  const startSpan = surfaceSpanAt(startNode)
  const endSpan = surfaceSpanAt(endNode)
  if (!startSpan || !endSpan) return null

  const startOff =
    range.startContainer.nodeType === 3
      ? offsetWithin(startNode.data, text.slice(startSpan.start, startSpan.end), range.startOffset)
      : 0
  const endOff =
    range.endContainer.nodeType === 3
      ? offsetWithin(endNode.data, text.slice(endSpan.start, endSpan.end), range.endOffset)
      : endNode.data.length

  const start = startSpan.start + startOff
  const end = endSpan.start + endOff
  if (end <= start || end > text.length) {
    // 端点落在同一个元素内、但映射不出字符差（零宽选区那样）时，只认这个元素**自己**
    // 绑过区间；别再往上找祖先——那会把「只选了公式」放大成整段，标错一整段文字。
    const node = range.commonAncestorContainer
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement
    if (el?.hasAttribute('data-src-start')) return spanOfElement(el)
    return null
  }
  return { start, end }
}

/** 选区所在的那一层内容渲染显示层：它自己，或它里面最近的/外层的 surface 根 */
export function nearestSurface(scope: HTMLElement, node: Node | null): HTMLElement | null {
  const el = node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null
  const up = el?.closest<HTMLElement>('[data-content-surface]')
  if (up && (scope === up || scope.contains(up))) return up
  return scope.querySelector<HTMLElement>('[data-content-surface]')
}
