/**
 * 双击修饰键（Shift / Control）的宿主内总线。
 *
 * 为什么要有这条总线：这两个交互**不是快捷键**——它们不在 SHORTCUT_DEFS 里，也没有组合串，
 * 消费方（Vim 命令行、节点宇宙浮层）历来是自己在 window 上听 `keydown`、自己数两次之间的
 * 间隔。焦点在宿主里时这没问题；焦点进了内置浏览器的 <webview>，那枚裸 Shift / Ctrl
 * 被 guest 进程吃掉，宿主一条 keydown 也没有——「双击 Shift / 双击 Ctrl 在网页页签里不响」
 * 就是这么来的，而且它们连转发表都进不去（裸修饰键不是组合）。
 *
 * 所以这里开一条语义化的入口：谁数出「这是一次真的双击修饰键」，就把结果往这里放一份。
 * 目前有两个来源：
 * - 宿主自己的键盘（两个消费方各自的 window 监听，行为完全没变）；
 * - 网页页签里按下、由 guest preload 数好之后报上来的（见 electron/guestPreload 的 countBareModifier
 *   与渲染层 guestKeyBridge）。
 *
 * 为什么不让 guest 直接把裸修饰键当 keydown 转发、让原来的监听自己数：guest 里能看见页面里的
 * **全部**按键，只有它知道「两下 Shift 之间用户是不是在打大写字母」。把裸修饰键丢过来让宿主
 * 自己数，会出现「在网页搜索框里连打两个大写字母 → 命令面板莫名弹出」这种误触；在源头数完
 * 只交一个布尔结论，两边都不会错。
 */
export type DoubleModKind = 'Shift' | 'Control'

const subscribers = new Map<DoubleModKind, Set<() => void>>()

/** 订阅「双击了某个修饰键」，返回退订函数（多个消费方可以同时订阅） */
export function subscribeDoubleMod(kind: DoubleModKind, cb: () => void): () => void {
  let set = subscribers.get(kind)
  if (!set) {
    set = new Set()
    subscribers.set(kind, set)
  }
  set.add(cb)
  return () => {
    set?.delete(cb)
  }
}

/** 有人数出了「双击了这个修饰键」：通知所有订阅者（消费方自己负责幂等与焦点判断） */
export function fireDoubleMod(kind: DoubleModKind): void {
  const set = subscribers.get(kind)
  if (!set) return
  for (const cb of [...set]) {
    try {
      cb()
    } catch {
      // 一个消费方炸掉不该影响另一个
    }
  }
}
