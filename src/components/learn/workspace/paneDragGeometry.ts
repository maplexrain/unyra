/**
 * 拖宽的**几何写入**：把左列宽直接写到每一个吃 `--moji-pane-left` 的元素上。
 *
 * 为什么不用那个 CSS 变量（2026-12-04 第二份 trace 的结论）：`--moji-pane-left` 是
 * **继承属性**，拖宽时每帧改一次，Blink 就把整棵子树标记成「继承变了要重算样式」——
 * 实测每帧 `UpdateLayoutTree` **35ms 左右**（9215 个节点全量重算），而 `Layout` 只有
 * 0.2ms。也就是说卡在样式重算，不在排版。一帧 35ms = 不到 30fps，手带着拖就是「卡顿」。
 *
 * 改成直接写 inline 几何：一次只动这几个元素的样式（它们的子树各自很小），
 * 不触碰继承链，重算范围从「整棵树」收敛到「这几十个节点」。
 *
 * 注意 inline 必须带 `important`：`workspace.css` 里那几条几何规则本身就是 `!important`
 * （用来压过组件上的 Tailwind 定位类），普通 inline 压不过它们。
 *
 * **收尾必须「还原」，不能「删除」**（2026-12-04 踩坑）：页签条与抓取条的 `left` 是
 * React 自己写在 style prop 上的（`var(--moji-pane-left)` / `calc(var(--moji-pane-left) - 0.1875rem)`）。
 * React 对 style 有 diff 记忆：把它 removeProperty 掉之后，React 认为「还是我设的那个值、
 * 没变化」，不会再补回来——于是页签条只剩 className 里的 `right-0`，整条贴到窗口最右边；
 * 抓取条丢了自己的位置，宽度就再也改不动了。所以这里按下时先把手写值（含 priority）
 * 原样存一份，收尾时原样写回去。
 */

/** 按下时存下的手写值，收尾时照原样还回去（React 的那几条 style prop 也靠它复原） */
interface SavedInline {
  el: HTMLElement
  prop: string
  value: string
  priority: string
}

/** 拖宽时要跟着动的几处几何（按下时收集一次；拖动途中不会挂新节点） */
export interface PaneGeometry {
  /** 副栏顶部那条页签条 */
  strip: HTMLElement
  /** 两列之间的抓取条 */
  grab: HTMLElement
  /** 常驻层（网页 / 视频 / 终端）：让开左列 */
  right: HTMLElement[]
  /** 正文盒（flex 子项）：用外边距让开左列 */
  flex: HTMLElement[]
  /** 入场扫描线（只在开栏那一下存在） */
  sweep: HTMLElement[]
  /** 右列里的悬浮工具条 */
  float: HTMLElement[]
  /** 左列聊天保活层 */
  left: HTMLElement[]
  /** 按下前这些元素手上的手写几何（收尾还原用） */
  saved: SavedInline[]
}

export function collectPaneGeometry(
  box: HTMLElement,
  strip: HTMLElement,
  grab: HTMLElement,
): PaneGeometry {
  const all = (sel: string): HTMLElement[] =>
    Array.from(box.querySelectorAll<HTMLElement>(sel))
  const geom: PaneGeometry = {
    strip,
    grab,
    right: all('[data-doc-right]'),
    flex: all('[data-doc-right-flex]'),
    sweep: all('[data-doc-pane-sweep]'),
    float: all('[data-doc-float]'),
    left: all('[data-doc-left]'),
    saved: [],
  }
  // 与 workspace.css 那几条 `!important` 几何规则一一对应
  const take = (el: HTMLElement, prop: string): void => {
    geom.saved.push({
      el,
      prop,
      value: el.style.getPropertyValue(prop),
      priority: el.style.getPropertyPriority(prop),
    })
  }
  take(strip, 'left')
  take(grab, 'left')
  for (const el of geom.right) take(el, 'left')
  for (const el of geom.flex) take(el, 'margin-left')
  for (const el of geom.sweep) take(el, 'left')
  for (const el of geom.float) take(el, 'left')
  for (const el of geom.left) take(el, 'right')
  return geom
}

function put(el: HTMLElement, prop: string, value: string): void {
  el.style.setProperty(prop, value, 'important')
}

/** 左列宽（`"54%"` 这种）一次写到所有消费点 */
export function paintPaneGeometry(geom: PaneGeometry, leftPct: string): void {
  put(geom.strip, 'left', leftPct)
  put(geom.grab, 'left', `calc(${leftPct} - 0.1875rem)`)
  for (const el of geom.right) put(el, 'left', leftPct)
  for (const el of geom.flex) put(el, 'margin-left', leftPct)
  for (const el of geom.sweep) put(el, 'left', leftPct)
  for (const el of geom.float) put(el, 'left', `calc(${leftPct} + 0.75rem)`)
  for (const el of geom.left) put(el, 'right', `calc(100% - ${leftPct})`)
}

/** 还没还原完的那一次拖宽（按容器记）：下一次按下前必须先结清，否则会把临时值当原值存下来 */
const pendingHandBack = new WeakMap<HTMLElement, () => void>()

/**
 * 立刻结清上一次拖宽的挂账。
 *
 * 场景：松手后提交排在空闲队列、还原排在 rAF 里，这中间用户又按下了抓取条。
 * 此时元素上还是上一次的临时百分比，若直接当成「原值」存下来，收尾就会把那个
 * 中间宽度永久写死。所以按下时先结清它。
 */
export function flushPendingPaneGeometry(box: HTMLElement): void {
  const pending = pendingHandBack.get(box)
  if (!pending) return
  pendingHandBack.delete(box)
  pending()
}

/**
 * 松手后把几何权**交还**给 `--moji-pane-left`。
 *
 * 不能写死等两帧：提交是排到空闲时做的，React 什么时候把它渲染进变量不保证。
 * 顺序反了（先还原、变量还是旧值）就会看到整列跳回旧宽度再弹回来。
 * 所以盯着容器自己的 inline 变量（React 就是往那儿写，读它不触发任何样式重算），
 * 等它追上新值再还原；最多等 30 帧，等不到也还原（NaN / 已收栏时立刻还原）。
 */
export function handBackPaneGeometry(
  box: HTMLElement,
  geom: PaneGeometry,
  leftPct: string,
): void {
  const target = Number.parseFloat(leftPct)
  let tries = 0
  let raf = 0
  const finish = (): void => {
    if (raf) window.cancelAnimationFrame(raf)
    raf = 0
    pendingHandBack.delete(box)
    clearPaneGeometry(geom)
  }
  pendingHandBack.set(box, finish)
  const tick = (): void => {
    const current = Number.parseFloat(box.style.getPropertyValue('--moji-pane-left'))
    if (tries++ < 30 && Math.abs(current - target) > 0.05) {
      raf = window.requestAnimationFrame(tick)
      return
    }
    finish()
  }
  raf = window.requestAnimationFrame(tick)
}

/** 把手写几何**还原**成按下前的样子（不是删掉：页签条 / 抓取条的 left 归 React 管） */
export function clearPaneGeometry(geom: PaneGeometry): void {
  for (const { el, prop, value, priority } of geom.saved) {
    if (!el.isConnected) continue
    if (value) el.style.setProperty(prop, value, priority)
    else el.style.removeProperty(prop)
  }
  geom.saved = []
}
