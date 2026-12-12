/**
 * 文档页的「定位到某一处标注」：注解统计栏点条目时用。
 *
 * 正文里的标注是 `.moji-anno[data-anno-term]` 这些 span（见 lib/annotation/dom），
 * 同一个词条被公式 / 内联元素切开时会留下好几个 span，它们**紧挨着**、
 * 中间只隔着空白文字——所以先把 span 按「相邻」归成一处，再用 occurrence 挑第几处。
 *
 * 找不到（正文被改写、词条已不在）返回 false，由调用方决定要不要提示。
 */

/** 某一词条在正文里的全部 span（文档顺序） */
export function annotSpansOf(root: HTMLElement, term: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.moji-anno')).filter((el) => el.dataset.annoTerm === term)
}

function adjacent(a: HTMLElement, b: HTMLElement): boolean {
  if (a.nextSibling === b) return true
  let n: Node | null = a.nextSibling
  while (n) {
    if (n === b) return true
    // 中间只允许空白文字（被拍平成多段的词条，段间常有一个空格）
    if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() === '') {
      n = n.nextSibling
      continue
    }
    return false
  }
  return false
}

/** 把同词条的 span 按「是不是同一处」分组 */
export function groupAnnotSpans(spans: HTMLElement[]): HTMLElement[][] {
  const groups: HTMLElement[][] = []
  for (const sp of spans) {
    const last = groups[groups.length - 1]
    const prev = last && last[last.length - 1]
    if (prev && adjacent(prev, sp)) last.push(sp)
    else groups.push([sp])
  }
  return groups
}

/** 闪一下（不动底色，只加一圈描边，1.2s 后还原） */
function flash(spans: HTMLElement[]): void {
  const saved = spans.map((el) => ({
    el,
    outline: el.style.outline,
    offset: el.style.outlineOffset,
    radius: el.style.borderRadius,
  }))
  for (const el of spans) {
    el.style.outline = '2px solid rgba(255,190,40,0.95)'
    el.style.outlineOffset = '2px'
    el.style.borderRadius = '2px'
  }
  window.setTimeout(() => {
    for (const s of saved) {
      if (!s.el.isConnected) continue
      s.el.style.outline = s.outline
      s.el.style.outlineOffset = s.offset
      s.el.style.borderRadius = s.radius
    }
  }, 1200)
}

/**
 * 把目标滚到正文滚动区中间。
 *
 * 不用 `scrollIntoView`：正文常驻层在隐藏时切换页签，`scrollIntoView` 的平滑动画
 * 会被同一次激活里的排版 / 滚动恢复打断，最后停在原地（用户只看到闪一下没滚过去）。
 * 直接量目标与滚动容器的相对位置再写 scrollTop，不受祖先链和动画竞争影响。
 */
function scrollToCenter(el: HTMLElement): void {
  const box = el.closest<HTMLElement>('.doc-reader-scroll')
  if (!box) {
    el.scrollIntoView({ block: 'center' })
    return
  }
  const boxRect = box.getBoundingClientRect()
  const rect = el.getBoundingClientRect()
  const top = box.scrollTop + (rect.top - boxRect.top) - (box.clientHeight - rect.height) / 2
  box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
}

/**
 * 滚到第 occurrence 处并闪一下。occurrence 越界就退到最后那一处，
 * 全部找不到返回 false。
 */
export function revealAnnotation(root: HTMLElement | null, term: string, occurrence = 0): boolean {
  const t = term.trim()
  if (!root || !t) return false
  const groups = groupAnnotSpans(annotSpansOf(root, t))
  if (!groups.length) return false
  const target = groups[Math.min(Math.max(0, occurrence), groups.length - 1)]
  scrollToCenter(target[0])
  flash(target)
  return true
}

/**
 * 按标注 id 定位并闪一下。
 *
 * 同一词条有多处时，term + occurrence 只是旧数据兜底；新数据直接认 span 上的
 * data-anno-id，点哪一条就闪哪一条。
 */
export function revealAnnotationById(root: HTMLElement | null, id: string): boolean {
  if (!root || !id) return false
  const spans = Array.from(root.querySelectorAll<HTMLElement>('.moji-anno')).filter(
    (el) => el.dataset.annoId === id,
  )
  if (!spans.length) return false
  scrollToCenter(spans[0])
  flash(spans)
  return true
}
