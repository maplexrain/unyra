/**
 * guest 指针事件桥（拆自 WebTabLayer，敏感区）：
 * guest 里的鼠标指针事件（electron/guestPreload 上报，主进程按 wcId 转发回来）：
 * 在对应的 <webview> 元素上合成一枚可冒泡的 PointerEvent。合成事件不是 isTrusted
 * 的，但应用侧的手势（右键横划换页签那一类）全是普通监听，照常接得住——
 * 「网页里触发的事件冒泡到宿主」这条链的最后一段就在这里补上。
 *
 * 合成之外还有一条**直接消费**的路：`onPointer` 收到的就是原始载荷。
 * 网页页签里的右键横划换页签走这条（判定见 ./guestSwipe）：合成出来的 PointerEvent
 * 落在 <webview> 元素上，只有它自己的祖先接得住，而换页签这件事住在页签层，
 * 两层之间还隔着 guest 的坐标系与 wcId 归属，直接在源头上判更省事也更准。
 */
import { useEffect, useRef } from 'react'
import { isElectron, native } from '../../../lib/native'
import { webviewByWcId } from '../../../learn/web/webviewRegistry'
import type { GuestPointer } from './guestSwipe'

export function useGuestInputBridge(onPointer?: (p: GuestPointer) => void): void {
  // 回调存 ref：手势台账在调用方手里，订阅只该建一次（重建会丢 mid-gesture 的状态）。
  // 写 ref 放在 effect 里（不在渲染期写），与 React 的 ref 纪律一致。
  const cbRef = useRef(onPointer)
  useEffect(() => {
    cbRef.current = onPointer
  })

  useEffect(() => {
    if (!isElectron()) return
    return native().browser.onGuestInput((p) => {
      cbRef.current?.(p)
      const el = webviewByWcId(p.wcId)
      if (!el) return
      const r = el.getBoundingClientRect()
      el.dispatchEvent(
        new PointerEvent(p.type, {
          bubbles: true,
          cancelable: true,
          clientX: r.left + p.x,
          clientY: r.top + p.y,
          button: p.button,
          buttons: p.buttons,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
        }),
      )
    })
  }, [])
}
