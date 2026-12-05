/**
 * 网页页签 ⇄ 宿主的按键通道（渲染层这一头）。
 *
 * 焦点在 <webview> 里时按键被 guest 进程吃掉，宿主窗口的 keydown 一次也收不到，
 * 于是保存、关页签、资源管理器、命令面板这些快捷键在网页页签里全哑。通道分两半：
 *
 * 1. **上行（谁该被转发）**：把快捷键模块里**当前真有登记**的绑定（`forwardableCombos`）
 *    推给主进程；用户改键、某个功能挂上/摘下监听，都会重新推一次。主进程把这张表再推给
 *    每一个网页 guest 的 preload，由它在页面捕获阶段同步比对并 `preventDefault`
 *    （页面拿不到这枚键），把组合报回主进程。主进程里不再有一份写死的白名单；
 *    复制 / 粘贴 / 全选那些组合因为进不了绑定表（快捷键模块的占用表挡着），网页自己的
 *    编辑键不会被抢。
 *
 * 2. **下行（按下之后怎么办）**：主进程把整条组合（含 Ctrl/Alt/Shift/Win）送回来，
 *    这里**直接按组合调快捷键模块**（`fireShortcut` / `releaseShortcut`），不合成 DOM 事件。
 *    合成事件那一版看起来更「通用」，实际上要多赌三件事：合成的 target 对不对、
 *    冒泡路径能不能走到 window 的捕获监听、中间有没有别的监听器把事件吞掉——任何一件错了
 *    都表现为「宿主什么也没发生，且没有任何报错」，这正是这功能反复不通的地方。
 *    直投只赌「组合串对得上」，而那一条有测试钉着（tests/keyForwardDefaults）。
 *
 * 3. **裸修饰键的双击**（Shift / Ctrl）不在这张表里——它们不是组合，走的是语义消息：
 *    guest 里数好「这是一次真的双击」，报上来后经 src/lib/doubleMod 交给原来的消费方。
 */

import { isElectron, native } from '../../../lib/native'
import { fireDoubleMod } from '../../../lib/doubleMod'
import {
  fireShortcut,
  forwardableCombos,
  releaseAllShortcuts,
  releaseShortcut,
  subscribeShortcutBindings,
} from '../../../lib/shortcuts'

/** 接上通道，返回拆线的函数（宿主工作区层面挂一次就够） */
export function attachGuestKeyBridge(): () => void {
  if (!isElectron()) return () => {}
  const browser = native().browser
  const push = (): void => {
    browser.setForwardKeys(forwardableCombos())
  }
  push()
  const offBindings = subscribeShortcutBindings(push)
  const offKey = browser.onGuestKey((p) => {
    const combo = { key: p.key, ctrl: p.ctrl, alt: p.alt, shift: p.shift, meta: p.meta }
    if (p.type === 'keyup') releaseShortcut(combo)
    else fireShortcut(combo)
  })
  const offDoubleMod = browser.onGuestDoubleMod((kind) => fireDoubleMod(kind))
  const offReset = browser.onGuestResetKeys(() => releaseAllShortcuts())
  return () => {
    offBindings()
    offKey()
    offDoubleMod()
    offReset()
  }
}
