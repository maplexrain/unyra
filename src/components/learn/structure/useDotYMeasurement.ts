/**
 * 目标项圆点的实测位置：连线起点的唯一真值。
 *
 * 从 StructureCanvas 抽出（那份文件已经顶到 1000 行上限）。两条纪律写在这里：
 * 1. **不把 0 当成量到**。卡片首帧还没布局（或挂在 0×0 的容器里）时 rect 全是 0，
 *    写进 dotY 会让所有连线从卡片顶上一个点射出去；宁可留空，让 slotAnchorY 兜底。
 * 2. 屏幕→世界的比例用「卡片实测宽度 / 卡片应有宽度」，不用相机 zoom。首屏打开时
 *    相机可能还在 300ms 的 transform 过渡里，cameraRef 已是终点、DOM 还是起点。
 */
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { cardWidthOf } from '../../../learn/structure'
import type { NodeKind } from '../../../learn/v4/types'
import type { CardView } from './structureView'

/**
 * 从 DOM 读出每个目标项圆点相对卡片顶部的世界坐标偏移。
 * 任何一张卡/圆点这一帧没有真实尺寸（rect 全 0）就跳过它；一个都没量到返回 null，
 * 由调用方保留空表、让 slotAnchorY 兜底——绝不把 0 当成「圆点在卡片顶上」。
 */
export function measureDotOffsets(
  root: HTMLElement,
  kindByUuid: ReadonlyMap<string, NodeKind>,
  fallbackZoom: number,
): Record<string, number> | null {
  const next: Record<string, number> = {}
  let valid = 0
  for (const el of root.querySelectorAll<HTMLElement>('[data-slot-dot]')) {
    const card = el.closest<HTMLElement>('[data-node-id]')
    if (!card) continue
    const cardRect = card.getBoundingClientRect()
    const rect = el.getBoundingClientRect()
    if (!(cardRect.height > 0) || !(rect.height > 0) || !(rect.width > 0)) continue
    const kind = kindByUuid.get(card.dataset.nodeId ?? '')
    const expectedWidth = kind ? cardWidthOf(kind) : 0
    const scale = expectedWidth > 0 && cardRect.width > 0 ? cardRect.width / expectedWidth : fallbackZoom || 1
    if (!(scale > 0)) continue
    const offset = (rect.top + rect.height / 2 - cardRect.top) / scale
    if (!Number.isFinite(offset) || !(offset > 0)) continue
    next[`${el.dataset.slotDotParent ?? ''}|${el.dataset.slotDot ?? ''}`] = offset
    valid++
  }
  return valid ? next : null
}

export function useDotYMeasurement({
  planeRef,
  displayCards,
  cameraRef,
  setDotY,
  revision,
}: {
  planeRef: RefObject<HTMLDivElement | null>
  displayCards: readonly CardView[]
  cameraRef: RefObject<{ zoom: number }>
  setDotY: Dispatch<SetStateAction<Record<string, number>>>
  /** 卡片高度等会改变行位置的附加依赖（节点清单变化已由 cardsKey 覆盖） */
  revision: unknown
}) {
  /*
   * 卡片数组可能是每次渲染新造的（布局派生不会原地改卡片），不能拿数组引用当
   * effect 依赖——否则每次 setDotY 触发的重渲染都会再量一次，量到动画中的抖动
   * 就会形成 setState → 重渲染 → 再 setState 的嵌套循环。
   *
   * 这里把最新卡片放进 ref，只为「会影响圆点位置的字段」算一个稳定签名；effect
   * 只跟签名走。量到的值也先和上一轮比，真的变了才写 state。
   */
  const displayCardsRef = useRef(displayCards)
  displayCardsRef.current = displayCards
  const lastDotYRef = useRef<Record<string, number>>({})

  const measure = useCallback(() => {
    const root = planeRef.current
    if (!root) return
    const cards = displayCardsRef.current
    const kindByUuid = new Map(cards.map((c) => [c.uuid, c.kind]))
    const next = measureDotOffsets(root, kindByUuid, cameraRef.current.zoom)
    const prev = lastDotYRef.current
    if (!next) {
      // 之前若量到过一组坏值（全 0 / 负值），这里要清掉；清空后 anchorOf 会走静态行高兜底。
      if (Object.keys(prev).some((k) => !(prev[k] > 0))) {
        lastDotYRef.current = {}
        setDotY({})
      }
      return
    }
    const keys = Object.keys(next)
    const same =
      keys.length === Object.keys(prev).length && keys.every((k) => Math.abs((prev[k] ?? -1) - next[k]) < 0.5)
    if (same) return
    lastDotYRef.current = next
    setDotY(next)
  }, [cameraRef, planeRef, setDotY])

  /** 只取会影响圆点纵向位置的内容；卡片 x/y、拖拽草稿和注解数组变化不触发重量。 */
  const cardsKey = useMemo(
    () =>
      displayCards
        .filter((c) => c.kind === 'outline' || c.kind === 'group')
        .map((c) => {
          if (c.kind === 'group') {
            return `${c.uuid}\u0000${c.title}\u0000${(c.members ?? []).map((m) => `${m.uuid}\u0001${m.title}`).join('\u0002')}`
          }
          const slots = (c.slots ?? [])
            .map((s) => `${s.key}\u0001${s.title}\u0001${s.childId ?? ''}`)
            .join('\u0002')
          return `${c.uuid}\u0000${c.title}\u0000${slots}`
        })
        .join('\u0003'),
    [displayCards],
  )

  useLayoutEffect(() => {
    measure()
    /*
     * 首屏可能先挂在一个 0×0 / 还在过渡的容器里：布局效果跑完时 rect 仍是 0。
     * 下一帧、过渡结束、350ms 后各补量一次，量到真值就覆盖；不会在缩放/平移时反复跑。
     */
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(measure) : null
    const timer = window.setTimeout(measure, 350)
    const plane = planeRef.current
    const onEnd = (e: TransitionEvent) => {
      if (e.propertyName === 'transform' || e.propertyName === 'scale') measure()
    }
    plane?.addEventListener('transitionend', onEnd)
    return () => {
      if (raf != null) cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      plane?.removeEventListener('transitionend', onEnd)
    }
  }, [measure, planeRef, revision, cardsKey])
}
