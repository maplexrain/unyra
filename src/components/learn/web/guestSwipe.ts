/**
 * 网页页签里「按住右键横向拖」的手势判定（纯函数，便于单测）。
 *
 * 为什么单独拎出来：网页内容活在 guest 进程里，鼠标事件宿主 DOM 一次也收不到，
 * 只有 electron/guestPreload 上报 + 主进程转发回来的那一串指针事件（见 useGuestInputBridge）。
 * 这串事件不连续、粒度粗，而且拖动过程里会一直冒 pointermove——所以「走了几步」必须
 * 记在一份可复用的台账里，按**累计位移**算，不能每来一条就切一次页签。
 *
 * 方向照浏览器习惯：往右拖 = 回上一个（-1），往左拖 = 去下一个（+1）。
 * 主进程侧同一份位移还被用来「划过了就別弹右键菜单」（见 webSession/sessionEvents 的 markDrag），
 * 两处的阈值刻意不同：那边 4px 就算划动（足够区分「想弹菜单」与「想划」），
 * 这边 96px 才算一步（拖一点点不该翻页）。
 */

/** 走一步要拖多远（像素，页面坐标） */
export const SWIPE_STEP = 96

/** 一次右键横划的台账 */
export interface SwipeTrack {
  /** 已经按下右键、手势还活着 */
  armed: boolean
  /** 按下那一刻的 x（页面坐标） */
  startX: number
  /** 已经折算出去的步数（正 = 往下翻，负 = 往上翻） */
  taken: number
}

export function newSwipeTrack(): SwipeTrack {
  return { armed: false, startX: 0, taken: 0 }
}

/** 主进程转发回来的一条 guest 指针事件（见 src/lib/native 的 browser.onGuestInput） */
export interface GuestPointer {
  type: string
  button: number
  buttons: number
  x: number
  y: number
}

/**
 * 吃一条事件，返回**这一次还要再走几步**（-N..+N）。
 *
 * 余额式折算：拖到 2.4 步就一次给 2 步，回拖回去会把已走的步数扣回来（返回负数，
 * 也就是往回切）——这样来回拖的手感是「跟着手指走」，而不是「一碰就到底」。
 */
export function swipeSteps(track: SwipeTrack, p: GuestPointer): number {
  if (p.type === 'pointerdown') {
    // 只认右键按下：左键是网页自己的（选择、点按钮），中键是滚动
    if (p.button !== 2) {
      reset(track)
      return 0
    }
    track.armed = true
    track.startX = p.x
    track.taken = 0
    return 0
  }
  if (p.type === 'pointerup') {
    reset(track)
    return 0
  }
  if (p.type !== 'pointermove') return 0
  // 拖动中途右键必须还按着；松手后迟到的 move 不算手势
  if (!track.armed || (p.buttons & 2) === 0) return 0
  const steps = -Math.trunc((p.x - track.startX) / SWIPE_STEP)
  if (steps === track.taken) return 0
  const delta = steps - track.taken
  track.taken = steps
  return delta
}

function reset(track: SwipeTrack): void {
  track.armed = false
  track.taken = 0
}
