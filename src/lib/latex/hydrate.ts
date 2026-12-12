/**
 * 公式的**落地时补水**：把 render.ts 留下的 `[data-latex]` 占位符换成 KaTeX。
 *
 * 为什么分两步（详见 render.ts 里 mathPlaceholder 的说明）：一条公式的 KaTeX 产物
 * 是 MathML 与 HTML 两份字形，几 KB、几十个节点；整份讲义几百条合起来就是几 MB 与
 * 上万个节点，全部在渲染那一帧算完，打开与滚动都会卡。
 *
 * 这里的策略：
 * - 正文最前面的几十条**同步**算掉——首屏不该先看见一屏 TeX 原文再跳成公式；
 * - 其余交给 IntersectionObserver，滚动到附近（上下各留 600px）再算；
 * - 算式文本做一份会话级缓存：同一公式在多处出现（讲义的例子、习题）只算一次。
 *
 * 占位符上不挂任何字体 / 间距类：算完之后那些类会跟着 KaTeX 的字形一起生效，
 * `font-mono` 之类会把公式排歪。占位符只带一个 `latex-math` 标记。
 */
import { renderLatexMath } from './math'

/** 首屏同步算掉的条数：大约两三屏的公式量，再多就该等滚动 */
const EAGER = 24

/** 公式缓存：键是「行内/独占 + 原文」，只留最近几百条（讲义里重复公式很常见） */
const cache = new Map<string, string>()
const CACHE_LIMIT = 400

function renderSlot(el: HTMLElement): void {
  const tex = el.getAttribute('data-latex')
  if (tex === null) return
  const display = el.getAttribute('data-latex-display') === '1'
  const key = (display ? 'D' : 'I') + tex
  let html = cache.get(key)
  if (html === undefined) {
    html = renderLatexMath(tex, display)
    if (cache.size >= CACHE_LIMIT) cache.clear()
    cache.set(key, html)
  }
  el.innerHTML = html
  el.removeAttribute('data-latex')
  el.removeAttribute('data-latex-display')
  el.classList.add('latex-math-live')
}

/**
 * 把 root 里的公式占位符补成 KaTeX；返回「撤掉还没跑完的观察」的清理函数。
 *
 * 没有 IntersectionObserver 的环境（测试、极老的壳）直接全部算掉——
 * 慢一点，但至少不会留一屏 TeX 原文。
 */
export function hydrateLatexMath(root: HTMLElement): () => void {
  const slots = Array.from(root.querySelectorAll<HTMLElement>('[data-latex]'))
  if (!slots.length) return () => {}

  for (const el of slots.slice(0, EAGER)) renderSlot(el)
  const pending = slots.slice(EAGER)
  if (!pending.length) return () => {}

  if (typeof IntersectionObserver === 'undefined') {
    for (const el of pending) renderSlot(el)
    return () => {}
  }

  /*
   * 进视野的公式不是「立刻全算」：一屏里可能有几十条，每条一毫秒上下，
   * 一口气算完就是一帧掉到几十毫秒——滚动时看得见的一顿。这里按帧分片，
   * 每帧最多干 8ms，剩下的排到下一帧。公式在上方 600px 就开始算，
   * 分片之后仍然赶在进入视野之前完成。
   */
  const queue: HTMLElement[] = []
  let frame = 0
  const pump = () => {
    frame = 0
    const start = performance.now()
    while (queue.length && performance.now() - start < 8) {
      const el = queue.shift()
      if (el) renderSlot(el)
    }
    if (queue.length) frame = requestAnimationFrame(pump)
  }
  const enqueue = (el: HTMLElement) => {
    queue.push(el)
    if (!frame) frame = requestAnimationFrame(pump)
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const el = entry.target as HTMLElement
        observer.unobserve(el)
        enqueue(el)
      }
    },
    // 上下各留 600px：公式在进入视野之前就算好，滚动时不会一条条「跳出来」
    { rootMargin: '600px 0px 600px 0px' },
  )
  for (const el of pending) observer.observe(el)
  return () => {
    observer.disconnect()
    queue.length = 0
    if (frame) cancelAnimationFrame(frame)
  }
}
