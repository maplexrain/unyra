/**
 * 宿主 ⇄ 网页页签的按键通道格式（主进程与渲染层共用）。
 *
 * 为什么需要一条通道：焦点在 <webview> 里时，按键先被 guest 进程吃掉，宿主窗口的
 * keydown 一次也收不到——侧栏、命令面板、保存、关页签这些快捷键在网页页签里全哑。
 * 主进程的 `before-input-event` 是唯一能提前看见这枚按键的地方。
 *
 * 两件事必须共用一套写法，否则「主进程认得的组合」和「宿主登记的绑定」对不上：
 * - 组合串的规范形（与 src/lib/keyCombo 的 formatCombo 完全一致：Ctrl / Alt / Shift / Win / 主键）；
 * - 主键的规范名（与 src/lib/keyCombo 的 normalizeKeyName 一致）。
 * 这里只复刻这两小段纯函数（主进程不引用 src/ 下的代码，改了那边记得同步）。
 */

/** 转发给宿主的一次按键（渲染层据此合成 KeyboardEvent） */
export interface GuestKeyPayload {
  type: 'keydown' | 'keyup'
  key: string
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
}

/** 与 src/lib/keyCombo.ts 的 KEY_ALIAS 同一张表 */
const KEY_ALIAS: Record<string, string> = {
  ' ': 'Space',
  spacebar: 'Space',
  esc: 'Escape',
  escape: 'Escape',
  return: 'Enter',
  enter: 'Enter',
  del: 'Delete',
  delete: 'Delete',
  backspace: 'Backspace',
  tab: 'Tab',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
}

/** e.key / Electron input.key → 规范主键名；纯修饰键返回 null */
export function canonicalKeyOf(raw: string): string | null {
  if (!raw) return null
  const lower = raw.toLowerCase()
  const alias = KEY_ALIAS[lower]
  if (alias) return alias
  if (lower === 'control' || lower === 'shift' || lower === 'alt' || lower === 'meta') return null
  if (raw.length === 1) return raw.toUpperCase()
  if (/^f\d{1,2}$/i.test(raw)) return raw.toUpperCase()
  return raw
}

/** 一次物理按键 → 规范组合串（`Ctrl+Shift+K`）；只按了修饰键返回 null */
export function canonicalComboOf(input: {
  key: string
  control?: boolean
  alt?: boolean
  shift?: boolean
  meta?: boolean
}): string | null {
  const key = canonicalKeyOf(input.key)
  if (!key) return null
  const parts: string[] = []
  if (input.control) parts.push('Ctrl')
  if (input.alt) parts.push('Alt')
  if (input.shift) parts.push('Shift')
  if (input.meta) parts.push('Win')
  parts.push(key)
  return parts.join('+')
}

/** 物理按键 → 通道载荷（key 用规范名，渲染层合成的 KeyboardEvent 才认得出组合） */
export function guestKeyPayloadOf(
  input: { key: string; control?: boolean; alt?: boolean; shift?: boolean; meta?: boolean },
  type: GuestKeyPayload['type'],
): GuestKeyPayload | null {
  const key = canonicalKeyOf(input.key)
  if (!key) return null
  return {
    type,
    key,
    ctrl: !!input.control,
    alt: !!input.alt,
    shift: !!input.shift,
    meta: !!input.meta,
  }
}

/** 宿主推下来的组合串数组 → 干净的集合（去空、去重、限长，坏值一律丢） */
export function normalizeForwardList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const text = item.trim()
    if (!text || text.length > 40) continue
    out.add(text)
    if (out.size >= 64) break
  }
  return [...out]
}

/**
 * 宿主还**没**推转发集时的兜底：等于 src/lib/shortcuts.ts 里那张 SHORTCUT_DEFS 的默认绑定。
 *
 * 为什么要有兜底：转发集是渲染层推上来的（web:forward-keys），推送发生在工作区挂上、
 * 以及任何一次「登记面变化」之后。只要这条上行链某一环没跑（早期版本、页面还没挂工作区、
 * 或推送本身出错），主进程手里就是一张空表——于是网页页签里一个快捷键都不响应，
 * 现象正好是「键盘事件没传给宿主」，而且一点提示都没有。
 *
 * 兜底只在**空表**时生效：一旦宿主推了（哪怕是空数组，说明它确实算过了），就以宿主为准。
 * 这张表与 shortcuts.ts 的一致性由 tests/keyForwardDefaults.test.ts 核对，两边不许漂。
 */
export const BUILTIN_FORWARD_COMBOS: readonly string[] = [
  'Ctrl+S', // learn.save 保存
  'Ctrl+F', // doc.find 查找
  'Ctrl+H', // doc.replace 替换
  'Ctrl+E', // doc.export 导出
  'Ctrl+W', // learn.closeTab 关页签
  'Ctrl+B', // learn.back 返回上一浏览页面
  'Alt+R', // view.explorer 资源管理器
  'F1', // tools.screenshot 截屏
  'F2', // learn.structPopout 拓扑浮层
  'Ctrl+L', // web.newTab 新建网页页签
  'Ctrl+-', // source.foldCurrent 折叠
  'Ctrl+=', // source.unfoldCurrent 展开
]
