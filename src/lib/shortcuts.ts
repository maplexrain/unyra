/**
 * 快捷键模块：注册、改键、重置、冲突检测。
 *
 * 组合键本身的解析与显示在 lib/keyCombo（纯函数、不依赖 React）；
 * 这一层管的是「谁登记了哪个组合、按下时该叫醒谁」。三条设计取舍：
 *
 * 1. **只有一个全局监听**。模块自己挂一对 document 上的 keydown / keyup，
 *    各功能通过 subscribeShortcut 登记回调——而不是每个功能各自 addEventListener。
 *    这样「谁占了这个组合」只有一个地方说得清，冲突检测才有意义；
 *    监听是懒挂的：一个订阅都没有的时候不装监听器。
 *
 * 2. **组合键用字符串存**（`Ctrl+Shift+K`），不是对象。setting.yaml 是给人看的，
 *    字符串最直白；解析/格式化都收在 lib/keyCombo 里，外部只见字符串。
 *
 * 3. **按住型与点按型共用一套**。回调分成 down / up 两个，点按型只用 down 就行
 *    （up 传不传随意）。自动重复（长按一个键时的连续 keydown）一律忽略，
 *    否则「按住」类功能会不停重启。
 *
 * 还有一条规矩写在 shouldFire：**焦点在输入框里时，不带修饰键的组合不触发**。
 * 否则把某个功能绑到「K」上之后，聊天框里就打不出这个字母了。
 */

import { t } from '../i18n'
import { readUserSettings, writeUserSettings } from './userSettings'
import {
  canonicalCombo,
  comboFromEvent,
  comboLabel,
  formatCombo,
  normalizeKeyName,
  parseCombo,
  type KeyCombo,
} from './keyCombo'

/*
 * 组合键那几个纯函数从这里转出去：调用方（设置面板）只认 lib/shortcuts 这一个门，
 * 不必知道它们其实住在 keyCombo 里。
 */
export {
  canonicalCombo,
  comboFromEvent,
  comboLabel,
  formatCombo,
  keyLabel,
  normalizeKeyName,
  parseCombo,
} from './keyCombo'
export type { KeyCombo } from './keyCombo'

export interface ShortcutDef {
  id: string
  /** 设置面板里显示的名字 */
  label: string
  /** 一句话说明它是干什么的 */
  hint: string
  /** 默认组合（规范写法，见 formatCombo） */
  def: string
}

/**
 * 全部可注册的快捷键。**加功能就在这里加一条**，设置面板与运行时都读它。
 * id 是存储用的键，一旦发布就别改（改了等于把用户的改键丢掉）。
 */
export const SHORTCUT_DEFS: ShortcutDef[] = [

  {
    id: 'learn.save',
    label: '保存文档',
    hint: '把当前这份文档保存下来：源码视图里的改动先进暂存区，这一下才写进文档（本地文件写回原文件）',
    def: 'Ctrl+S',
  },
  {
    id: 'doc.find',
    label: '文档内查找',
    hint: '在文档区打开查找条，命中处会被标出来（预览与源码都支持）',
    def: 'Ctrl+F',
  },
  {
    id: 'doc.replace',
    label: '文档内替换',
    hint: '打开查找条并展开替换行；替换只在源码视图里可用（预览是只读的）',
    def: 'Ctrl+H',
  },
  {
    id: 'doc.export',
    label: '导出文档',
    hint: '把当前这份文档导出成 Markdown 源文件、HTML 网页或 PDF',
    def: 'Ctrl+E',
  },
  {
    id: 'learn.closeTab',
    label: '关闭当前标签页',
    hint: '关掉焦点那一格里正看着的页签；有没保存的改动时照旧先问一声（同页签上那颗 ×）',
    def: 'Ctrl+W',
  },
  {
    id: 'learn.back',
    label: '返回上一浏览页面',
    hint: '按实际浏览顺序回到刚才看过的页签；连续按可一直往前退，不改变页签的排列',
    def: 'Ctrl+B',
  },
  {
    id: 'view.explorer',
    label: '资源管理器',
    hint: '开 / 关左侧全局浮动资源管理器；顶栏那三条杠按钮是同一个动作',
    def: 'Alt+R',
  },
  {
    id: 'tools.screenshot',
    label: '屏幕截图',
    hint: '快速唤出截图工具进行区域截屏、取色与批注',
    def: 'F1',
  },
  {
    id: 'learn.structPopout',
    label: '弹出节点宇宙',
    hint: '把当前目标的节点宇宙弹到文档区上方（浮层，不切页签）；按键或双击 Ctrl 唤出，Esc 收回',
    def: 'F2',
  },
  {
    id: 'web.newTab',
    label: '新建网页页签',
    hint: '在焦点格里开一个网页页签（内置浏览器）；焦点已经在网页页签上时，把光标挪到它的地址栏',
    def: 'Ctrl+L',
  },
  {
    id: 'source.foldCurrent',
    label: '折叠当前代码块',
    hint: '折叠当前光标所在或包裹的最内层代码块',
    def: 'Ctrl+-',
  },
  {
    id: 'source.unfoldCurrent',
    label: '展开当前代码块',
    hint: '展开当前光标所在或覆盖的代码块',
    def: 'Ctrl+=',
  },
]

/**
 * 占用的组合：系统或应用本来就要用的，不许绑。
 * 不拦的话用户会把复制绑掉，然后以为是程序坏了。
 */
const RESERVED: Array<{ combo: string; why: string }> = [
  { combo: 'Ctrl+C', why: '复制' },
  { combo: 'Ctrl+V', why: '粘贴' },
  { combo: 'Ctrl+X', why: '剪切' },
  { combo: 'Ctrl+A', why: '全选' },
  { combo: 'Ctrl+Z', why: '撤销' },
  { combo: 'Ctrl+Y', why: '重做' },
  { combo: 'Ctrl+F', why: '查找' },
  { combo: 'Ctrl+H', why: '替换' },
  { combo: 'Ctrl+E', why: '导出文档' },
  { combo: 'Ctrl+P', why: '打印' },
  { combo: 'Ctrl+R', why: '重新加载窗口' },
  { combo: 'Ctrl+Shift+R', why: '重新加载窗口' },
  { combo: 'Ctrl+Shift+I', why: '开发者工具' },
  { combo: 'F12', why: '开发者工具' },
  { combo: 'Alt+F4', why: '关闭窗口' },
  { combo: 'Escape', why: '关闭当前弹窗' },
]

/* ---------- 状态（内存 + setting.yaml） ---------- */

/** id → 组合串；缺省用 def。载入时归一一次，坏值直接丢掉 */
let bindings: Record<string, string> = {}

function normalizeBindings(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw || typeof raw !== 'object') return out
  const known = new Set(SHORTCUT_DEFS.map((d) => d.id))
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!known.has(id) || typeof value !== 'string') continue
    const combo = canonicalCombo(value)
    if (combo) out[id] = combo
  }
  return out
}

/**
 * 截图热键还有一层系统级实现：screenHelper 的低级键盘钩子脱离页面焦点工作。
 * 改键/启动载入后必须把新组合同步过去，否则旧 F1 仍会在任意应用里唤起截图。
 * Node 探针没有 window/native 桥，这里静默跳过。
 */
function syncGlobalScreenshotShortcut(): void {
  if (typeof window === 'undefined') return
  const win = window as unknown as {
    unyraNative?: { tools?: { setScreenshotShortcut?: (combo: string) => Promise<{ ok: boolean; error?: string }> } }
    mojiNative?: { tools?: { setScreenshotShortcut?: (combo: string) => Promise<{ ok: boolean; error?: string }> } }
  }
  const tools = (win.unyraNative ?? win.mojiNative)?.tools
  if (!tools?.setScreenshotShortcut) return
  try {
    void tools.setScreenshotShortcut(bindingOf('tools.screenshot')).catch(() => {})
  } catch {
    // 桥不可用时截图仍可用页面内快捷键，不影响主流程
  }
}

const bindingListeners = new Set<() => void>()

/** 改键 / 重置 / 切换用户后通知展示层（如工具菜单里的快捷键徽标）刷新 */
export function subscribeShortcutBindings(listener: () => void): () => void {
  bindingListeners.add(listener)
  return () => bindingListeners.delete(listener)
}

function notifyBindingsChanged(): void {
  for (const listener of bindingListeners) {
    try {
      listener()
    } catch {
      // 展示层订阅失败不影响快捷键本身
    }
  }
}

/** 启动 / 切换用户时调用（见 lib/boot）；未登录时回到全默认 */
export function refreshShortcuts(): void {
  bindings = normalizeBindings(readUserSettings('shortcuts'))
  notifyBindingsChanged()
  syncGlobalScreenshotShortcut()
}

/** 当前的组合串：没改过就是默认值 */
export function bindingOf(id: string): string {
  const def = SHORTCUT_DEFS.find((d) => d.id === id)
  if (!def) return ''
  return bindings[id] ?? def.def
}

function commit(): void {
  writeUserSettings('shortcuts', bindings)
  notifyBindingsChanged()
  syncGlobalScreenshotShortcut()
}

/** 占了同一个组合的另一条（返回 id 与名字） */
function conflictWith(id: string, combo: string): { id: string; label: string } | null {
  for (const def of SHORTCUT_DEFS) {
    if (def.id === id) continue
    if (bindingOf(def.id) === combo) return { id: def.id, label: def.label }
  }
  return null
}

function reservedWith(combo: string): string | null {
  const hit = RESERVED.find((r) => r.combo === combo)
  return hit ? hit.why : null
}

export interface ShortcutRow extends ShortcutDef {
  combo: string
  /** 改过没有（设置面板据此显示「重置」） */
  custom: boolean
  /** 与谁撞了（正常情况下是空——设值时就会拦住；这里兜手工改坏的设置文件） */
  conflict: string | null
}

export function shortcutRows(): ShortcutRow[] {
  return SHORTCUT_DEFS.map((def) => {
    const combo = bindingOf(def.id)
    const other = conflictWith(def.id, combo)
    return { ...def, combo, custom: combo !== def.def, conflict: other ? other.label : null }
  })
}

export type SetShortcutResult = { ok: true } | { ok: false; error: string }

/** 改键。冲突与占用一律当场拒绝——让用户换一个，而不是先存下再说 */
export function setShortcut(id: string, raw: string): SetShortcutResult {
  const def = SHORTCUT_DEFS.find((d) => d.id === id)
  if (!def) return { ok: false, error: t('没有这个快捷键') }
  const combo = canonicalCombo(raw)
  if (!combo) return { ok: false, error: t('至少要有一个主键，例如 Ctrl+K') }
  const parsed = parseCombo(combo) as KeyCombo
  const hasMod = parsed.ctrl || parsed.alt || parsed.meta
  const fkey = /^F\d{1,2}$/.test(parsed.key)
  if (!hasMod && !fkey) {
    return { ok: false, error: t('请带上 Ctrl / Alt / Win，或改用 F1~F12——单独一个字母会和打字冲突') }
  }
  /*
   * 被占用的组合不许绑——**除非那就是它自己的默认值**：
   * 「文档内查找」默认就是 Ctrl+F，而 Ctrl+F 又在占用表里（占用表拦的是「别人来抢」）。
   * 不多这一句的话，用户改走再想改回来会被自己拦下，提示还写着「Ctrl+F 是查找用的」。
   * 报错在这里拼好（显示侧拿到的就是成品），占用原因与冲突名也各自过一遍 t()。
   */
  const why = reservedWith(combo)
  if (why && def.def !== combo)
    return { ok: false, error: t('{0} 是「{1}」用的，换一个', comboLabel(combo), t(why)) }
  const other = conflictWith(id, combo)
  if (other) return { ok: false, error: t('和「{0}」撞了，换一个', t(other.label)) }
  bindings = { ...bindings, [id]: combo }
  commit()
  return { ok: true }
}

/** 重置一条 */
export function resetShortcut(id: string): void {
  const def = SHORTCUT_DEFS.find((d) => d.id === id)
  if (!def || !(id in bindings)) return
  const next = { ...bindings }
  delete next[id]
  bindings = next
  commit()
}

/** 全部重置 */
export function resetAllShortcuts(): void {
  bindings = {}
  commit()
}

/* ---------- 运行时 ---------- */

export interface ShortcutHandlers {
  /** 按下。自动重复不会重复调用 */
  down?: (e: KeyboardEvent) => void
  /** 松开（按住型用；点按型可以不传） */
  up?: (e: KeyboardEvent) => void
  /**
   * 这次事件该不该由这条快捷键认领。返回 false 时不 preventDefault、不登记按住状态，
   * 键会照常落到下层（例如源码编辑器的 Vim Ctrl+B 翻页）。
   */
  when?: (e: KeyboardEvent) => boolean
}

const handlers = new Map<string, ShortcutHandlers>()
/** 正按着的：id → 当时的组合。keyup 时靠它决定该结束谁 */
const active = new Map<string, KeyCombo>()
let listening = false

/**
 * 编程式主动触发已登记的快捷键动作（供 Vim 冒号命令模式或外部调用）
 */
export function triggerShortcutAction(id: string): boolean {
  const h = handlers.get(id)
  if (h?.down) {
    try {
      const evt = typeof KeyboardEvent !== 'undefined' ? new KeyboardEvent('keydown') : ({} as any)
      h.down(evt)
      return true
    } catch {
      return false
    }
  }
  return false
}

/** 焦点在能打字的地方吗（输入框、文本域、可编辑区域） */
function typingTarget(): boolean {
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/**
 * 这次事件该不该触发。
 * 唯一的例外写在上面：正在打字时，不带 Ctrl/Alt/Win 的组合一律放过（让键照常进输入框）。
 *
 * **F1~F12 是第二条例外**：功能键不会往输入框里落字，而它们绑的多半是「整个界面的事」
 * （开发者工具这类）。光标恰好在源码编辑器或对话输入框里时按不动 F11，
 * 用户只会以为这个快捷键坏了。这与 setShortcut 放行单独绑 F 键是同一条口径
 * （见那里「或改用 F1~F12」那句）。
 */
function shouldFire(combo: KeyCombo): boolean {
  if (!typingTarget()) return true
  if (combo.ctrl || combo.alt || combo.meta) return true
  return /^F\d{1,2}$/.test(combo.key)
}

/**
 * macOS 上把绑定里的 Ctrl 当 Cmd 使：Windows 上的习惯写法是 Ctrl+S，Mac 上按的是 Cmd+S，
 * 两边都该响。只换主修饰键，Shift/Alt 不动（Cmd+Shift+I 与 Ctrl+Shift+I 是两回事）。
 */
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent)

function idsFor(combo: KeyCombo): string[] {
  const wanted = new Set([formatCombo(combo)])
  if (IS_MAC) wanted.add(formatCombo({ ...combo, ctrl: combo.meta, meta: combo.ctrl }))
  return SHORTCUT_DEFS.filter((d) => handlers.has(d.id) && wanted.has(bindingOf(d.id))).map((d) => d.id)
}

function releaseAll(e?: KeyboardEvent): void {
  for (const [id, combo] of [...active]) {
    active.delete(id)
    const h = handlers.get(id)
    if (h?.up) h.up(e ?? new KeyboardEvent('keyup', { key: combo.key }))
  }
}

/** 设置面板的「按一下新组合」正在录键：这期间一律不触发、也不拦事件 */
let recording = false

export function setShortcutRecording(on: boolean): void {
  recording = on
}

function onKeyDown(e: KeyboardEvent): void {
  if (recording) return
  const combo = comboFromEvent(e)
  if (!combo || !shouldFire(combo)) return
  const ids = idsFor(combo).filter((id) => handlers.get(id)?.when?.(e) !== false)
  if (ids.length) {
    // 认领这次事件：不 preventDefault 的话，Ctrl+S 之类会被浏览器/外壳顺手做掉
    e.preventDefault()
    e.stopPropagation()
    for (const id of ids) {
      if (active.has(id)) continue
      active.set(id, combo)
      handlers.get(id)?.down?.(e)
    }
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (!active.size) return
  const released = normalizeKeyName(e.key)
  const modsUp = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
  for (const [id, combo] of [...active]) {
    // 松开主键，或者修饰键先松（四个都松了）——都算这次「按住」结束
    if (released === combo.key || (modsUp && released === null)) {
      active.delete(id)
      handlers.get(id)?.up?.(e)
    }
  }
}

function onBlur(): void {
  // 切走窗口时 keyup 收不到：不收尾的话「按住说话」会一直录下去
  releaseAll()
}

/**
 * 直接按组合触发一次（**不经过 DOM 事件**）。
 *
 * 为什么需要这个口子：焦点在内置浏览器的 <webview> 里时，按键根本到不了宿主文档——
 * 那枚键由 guest 进程吃掉，宿主连 keydown 都收不到。主进程把组合转回来之后，如果还在
 * 宿主文档上合成一枚 KeyboardEvent 再指望它一路冒泡到 window 的捕获监听，任何一环
 * （合成事件的 target、冒泡路径、别的监听器 stopPropagation）出问题都会静默失败，
 * 而这类失败没有任何错误可看。所以转发回来的键走这里：按组合直接查登记表、直接调用，
 * 少掉整整一层「事件能不能传到」的不确定性。
 *
 * 语义与 onKeyDown 一致：录制改键时不触发；焦点在输入框里时只认带修饰键（或 F 键）的组合；
 * 同一个 id 在 keyup 之前不重复触发（按住不会连发）。
 * 返回「有没有被宿主认领」，供日志与调用方判断。
 */
export function fireShortcut(combo: KeyCombo, e?: KeyboardEvent): boolean {
  if (recording) return false
  if (!shouldFire(combo)) return false
  const ids = idsFor(combo).filter((id) => {
    const h = handlers.get(id)
    return !h?.when || !e || h.when(e)
  })
  if (!ids.length) return false
  for (const id of ids) {
    if (active.has(id)) continue
    active.set(id, combo)
    handlers.get(id)?.down?.(e as KeyboardEvent)
  }
  return true
}

/** 与 fireShortcut 配对的松手：把这次按下的 id 收尾（按住型功能的 up 在这里回调） */
export function releaseShortcut(combo: KeyCombo, e?: KeyboardEvent): void {
  const ids = idsFor(combo)
  if (!ids.length) return
  for (const id of ids) {
    if (!active.has(id)) continue
    active.delete(id)
    handlers.get(id)?.up?.(e as KeyboardEvent)
  }
}

/**
 * 把所有「按住中」的组合一次性收尾。
 *
 * 用于「松手事件永远不会来了」的场合：网页页签被关掉 / 页面跳走时，
 * 里面按着的键再也发不出 keyup，宿主这边那枚组合就会一直停在按住状态，
 * 而这个状态是**去重**用的——从此那个快捷键按不动，且没有任何报错。
 */
export function releaseAllShortcuts(): void {
  releaseAll()
}

function ensureListening(): void {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  window.addEventListener('blur', onBlur)
}

function maybeStopListening(): void {
  if (!listening || handlers.size) return
  listening = false
  window.removeEventListener('keydown', onKeyDown, true)
  window.removeEventListener('keyup', onKeyUp, true)
  window.removeEventListener('blur', onBlur)
}

/** 登记一个快捷键；返回取消登记的函数。同一个 id 可以登记多份（都收得到） */
export function subscribeShortcut(id: string, h: ShortcutHandlers): () => void {
  handlers.set(id, h)
  ensureListening()
  // 登记面变了，转发集也跟着变（见 components/learn/workspace/guestKeyBridge）
  notifyBindingsChanged()
  return () => {
    handlers.delete(id)
    active.delete(id)
    maybeStopListening()
    notifyBindingsChanged()
  }
}

/**
 * 焦点在网页页签里时**值得转发**的组合（规范串）。
 *
 * 只算「真有登记」的绑定：没挂监听的组合转发过去也没人接，反而白拦网页的按键。
 * 主进程拿这张表比对 `before-input-event`（经 web:forward-keys 推过去），
 * 所以它必须与改键同步——`subscribeShortcutBindings` 会在改键与登记面变化时通知，
 * 见 guestKeyBridge。
 */
export function forwardableCombos(): string[] {
  const out = new Set<string>()
  for (const def of SHORTCUT_DEFS) {
    if (!handlers.has(def.id)) continue
    const combo = canonicalCombo(bindingOf(def.id))
    if (combo) out.add(combo)
  }
  return [...out]
}

/*
 * 这里没有 useShortcut：React 那个包装在 lib/useShortcut 里。
 * 分开是为了让本文件保持「不依赖 React」——Node 探针（scripts/agent-ops.test.ts）
 * 要 import 注册表与纯函数，把 React 拖进去它就跑不起来了。
 */

/** 测试用：清掉运行时状态（设置面板的「全部重置」走的是 resetAllShortcuts） */
export function __resetRuntime(): void {
  releaseAll()
  handlers.clear()
  maybeStopListening()
  notifyBindingsChanged()
}