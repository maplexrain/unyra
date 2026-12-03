/**
 * 「先别量」的门：拖动两栏分割线这类**连续改布局**的操作，每一帧都在改尺寸，
 * 平时挂在容器上的 ResizeObserver 会一帧被叫醒一次，每次都跟着一趟全页测量——
 * 拖动期间那些测量量到的是中间帧，量了也白量。把门挂上，它们先跳过；
 * 松手放下门时门会通知一声，收尾的那次测量照常补上（尺寸恰好不再变化、
 * RO 不会再响的那条路也覆盖到了）。
 *
 * 门是**计数**的（2026-12-03 改成这样）：形态切换动画会挂一次门、定时放开，
 * 期间用户可能已经开始拖分割线——两件事各挂各的，先放下的那个不该把门拆了。
 * 只有最后一个持有者放开时才算真的「放下」，那时才通知补测。
 */

type Listener = () => void

let depth = 0
const listeners = new Set<Listener>()

/** 挂门：之后的测量请求应当跳过（几何每帧都在变，量了也白量） */
export function holdLayout(): void {
  depth += 1
}

/** 放门：计数归零时通知补跑一次测量。没挂过门时是空操作，重复放不会把别人的门拆掉 */
export function releaseLayout(): void {
  if (depth === 0) return
  depth -= 1
  if (depth > 0) return
  for (const fn of listeners) fn()
}

/** 此刻门挂着吗（测量方据此早退） */
export function layoutHeld(): boolean {
  return depth > 0
}

/** 订阅「门放下」这一刻：拖动结束时补一次收尾测量。返回退订函数 */
export function onLayoutRelease(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
