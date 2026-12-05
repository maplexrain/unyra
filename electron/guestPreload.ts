/**
 * 网页 guest 的**最小**预载脚本（与主窗口的 preload.ts 完全两回事）。只做四件事：
 *
 * 1. 把鼠标指针事件原样上报主进程（web:guest-input），好让「网页里触发的事件」能冒泡到宿主：
 *    右键横划换页签那一类手势，原本靠文档区的 DOM 事件，网页页签把这些事件吃进了 guest 进程，
 *    手势就断了。
 * 2. 记一个「最后指针在哪」（页面坐标系）。自绘右键菜单就用它定位：
 *    主进程 `context-menu` 事件给的 params 坐标与本页 CSS 像素不是同一套（DPI 缩放、
 *    视口边界回收都会错位），只有页面自己的 clientX/clientY 才和菜单摆放的坐标系一致。
 * 3. 往页面世界挂一个 `window.__unyraMenuPick(action)`，给**自绘右键菜单**用
 *    （菜单是注入进页面的 HTML，见 electron/app/webSession/guestMenu）：
 *    点在菜单上只能发一个动作字符串回来，别的什么也做不了。
 * 4. **宿主认领的按键**：主进程把「当前宿主登记的快捷键组合」推下来（unyra:host-keys），
 *    这里在 window 的**捕获阶段**先看一眼：命中就 preventDefault + stopPropagation
 *    （页面拿不到这枚键），再把组合报回主进程转给宿主。
 *
 * 为什么第 4 条不走主进程的 `before-input-event`：那条路在键盘上虽然也能看见按键，
 * 但它是**异步**的——主进程收到时页面已经把键用掉了；而且它是否触发受焦点、嵌入方式影响，
 * 一旦不触发就是「宿主什么也收不到，且没有任何报错」。在页面里同步拦一次是唯一能保证
 * 「页面不吃、宿主能收」的位置，代价只是每个键多一次集合查找。
 *
 * 安全口径（见 electron/app/webSession 的 will-attach-webview）：node 关死、
 * contextIsolation 默认开——页面世界摸不到这个世界里的 ipcRenderer。
 * 第 3 条是唯一一次「页面能主动发消息」的出口，因此刻意只收一个字符串：
 * 主进程侧再按动作白名单 + 「这只 guest 刚开过菜单」+ wcId 三重复核（见 handleGuestMenuPick），
 * 页面伪造最坏也只是让自己重载 / 复制一次。第 2 条只是把鼠标位置交给页面自己的菜单脚本读，
 * 不产生任何特权。第 4 条的按键也只是一条「哪一枚键被按了」的事实，主进程侧还要再对一遍表。
 */
import { contextBridge, ipcRenderer } from 'electron'
import { canonicalComboOf, guestKeyPayloadOf, type GuestKeyPayload } from '../shared/keyForward'

/** 最后指针位置（页面 CSS 像素，与 clientX/clientY 同一套；t 用来判断新鲜度） */
const pointer = { x: 0, y: 0, t: 0 }

const report = (type: string) => (raw: Event): void => {
  const e = raw as PointerEvent
  if (e.pointerType !== 'mouse') return
  pointer.x = e.clientX
  pointer.y = e.clientY
  pointer.t = Date.now()
  ipcRenderer.send('web:guest-input', {
    type,
    button: e.button,
    buttons: e.buttons,
    x: e.clientX,
    y: e.clientY,
  })
}

for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
  window.addEventListener(type, report(type), { capture: true, passive: true })
}

/* ---------- 宿主认领的按键（见文件头第 4 条） ---------- */

/** 宿主此刻登记的快捷键组合（规范形，见 shared/keyForward）；主进程推什么就是什么 */
let hostCombos = new Set<string>()

ipcRenderer.on('unyra:host-keys', (_e, list: unknown) => {
  hostCombos = new Set(
    Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && !!x && x.length <= 40) : [],
  )
})

const shapeOf = (e: KeyboardEvent): { key: string; control: boolean; alt: boolean; shift: boolean; meta: boolean } => ({
  key: e.key,
  control: e.ctrlKey,
  alt: e.altKey,
  shift: e.shiftKey,
  meta: e.metaKey,
})

/**
 * 已经被宿主认领、还没松手的键（按物理键标识 code/key 记录**按下时的那条组合**）。
 *
 * 为什么要有这张台账：keyup 上的修饰键状态和 keydown 上不一定一样。典型翻车是
 * 「按住 Ctrl 按 S，先松 Ctrl 再松 S」——S 的 keyup 到这儿时 ctrlKey 已经是 false，
 * 算出来的组合是 `S`、不在表里，于是这条 keyup 根本不发；宿主那边这枚组合就永远停在
 * 「按住」状态（快捷键模块拿 active 去重），从此这个快捷键再也不响，且没有任何报错。
 * 乱按一顿最容易踩到的就是这个。
 * 所以松手时不做匹配，而是查这张台账、把按下时的那条组合原样报回去。
 */
const heldKeys = new Map<string, GuestKeyPayload>()

/** 物理键的身份：code 最稳（不受 Shift 影响），退化时用 key */
const keyIdOf = (e: KeyboardEvent): string => e.code || e.key

const intercept = (type: 'keydown' | 'keyup') => (raw: Event): void => {
  const e = raw as KeyboardEvent
  /*
   * 输入法组字过程里的键不算快捷键。但**只放行「裸键」那一类**：组字时按的字母本来也不在
   * 转发表里，不值得为它把 Ctrl+S 一起吞掉——以前是「只要在组字就全部跳过」，于是页面上
   * 一个没结束的输入法组字状态（乱按最容易留一个）会让所有快捷键静默失效，直到组字被取消。
   */
  if (e.isComposing && !e.ctrlKey && !e.altKey && !e.metaKey) return

  if (type === 'keyup') {
    const id = keyIdOf(e)
    const down = heldKeys.get(id)
    if (down) {
      heldKeys.delete(id)
      // 松手也要喂给页面之外：这枚键本来就被宿主认领了，keyup 一起吞掉才算成对
      e.preventDefault()
      e.stopImmediatePropagation()
      ipcRenderer.send('unyra:guest-key', { ...down, type: 'keyup' })
      return
    }
  }

  const combo = canonicalComboOf(shapeOf(e))
  if (!combo || !hostCombos.has(combo)) return
  if (type === 'keydown') {
    /*
     * 页面不该再看见这枚键：宿主认领了（复制/粘贴/全选那些组合进不了这张表，见 shortcuts）。
     * 用 stopImmediatePropagation 而不是 stopPropagation：后者只挡「更里层的节点」，
     * 同一个 window 上后注册的捕获监听照样收得到（实测页面在 window 捕获里还能看见 Ctrl+S）。
     */
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const payload = guestKeyPayloadOf(shapeOf(e), type)
  if (!payload) return
  if (type === 'keydown') heldKeys.set(keyIdOf(e), payload)
  ipcRenderer.send('unyra:guest-key', payload)
}

for (const type of ['keydown', 'keyup'] as const) {
  // 捕获阶段 + 先于页面脚本注册：页面自己的监听器轮不到
  window.addEventListener(type, intercept(type), { capture: true })
}

/* ---------- 双击裸修饰键（Shift / Control） ---------- */

/**
 * 这两个交互**不是快捷键**（没有组合串，进不了上面的转发表）：
 * 「双击 Shift 呼出 Vim 命令行」「双击 Ctrl 唤出节点宇宙浮层」历来都是消费方自己在 window 上
 * 听 keydown、数两次之间的间隔。焦点进了 guest 之后那两枚裸 Shift / Ctrl 全被页面吃掉，
 * 宿主一条 keydown 也收不到，于是它们一起哑掉。
 *
 * 数在这里做（而不是把裸修饰键丢给宿主自己数）：只有 guest 看得见页面里的全部按键，
 * 也就只有它知道「两下 Shift 之间用户是不是在打大写字母」。丢过去让宿主数，会出现
 * 「在网页搜索框里连打两个大写字母就弹出命令面板」这种误触。
 * 判定口径与消费方原来的实现一致：两下之间不得夹任何别的键、50~400ms、且不是长按 repeat。
 */
const TAP_MIN_MS = 50
const TAP_MAX_MS = 400
/** 上一次单独按下 Shift / Control 的时刻（0 = 没有「第一下」等着） */
const lastTap: Record<'Shift' | 'Control', number> = { Shift: 0, Control: 0 }
/** 这一对之间夹过别的键 / 别的修饰键：这对作废 */
let tapDirty = false

window.addEventListener(
  'keydown',
  (raw: Event): void => {
    const e = raw as KeyboardEvent
    /*
     * 「单独按下」要按**别的**修饰键有没有按着来判断：按下 Control 的那一记 keydown 里
     * ctrlKey 本来就是 true（按下的键自己算在内），照字面判会把每一次 Ctrl 都当成组合键。
     */
    const soloShift = e.key === 'Shift' && !e.ctrlKey && !e.altKey && !e.metaKey
    const soloControl = e.key === 'Control' && !e.altKey && !e.metaKey && !e.shiftKey
    if (soloShift || soloControl) {
      const kind = soloShift ? 'Shift' : 'Control'
      if (e.repeat) return
      const now = performance.now()
      const prev = lastTap[kind]
      if (!tapDirty && prev && now - prev >= TAP_MIN_MS && now - prev <= TAP_MAX_MS) {
        lastTap[kind] = 0
        tapDirty = false
        ipcRenderer.send('unyra:guest-double-mod', kind)
        return
      }
      lastTap[kind] = now
      /*
       * 记下「第一下」的同时必须把作废标记清掉：否则只要中间夹过一次别的键，
       * tapDirty 会永远停在 true，往后无论怎么双击都不再触发——「乱按一顿就彻底失效」
       * 就是这么来的（tidy 只在触发成功时才复位是不够的）。
       */
      tapDirty = false
      return
    }
    // 夹了别的键（含 Shift+A、Ctrl+C 这种组合、方向键、打字）→ 这对作废
    tapDirty = true
    lastTap.Shift = 0
    lastTap.Control = 0
  },
  { capture: true },
)

/*
 * 页面失去焦点（切页签、跳转、被销毁）：按住中的键再也等不到 keyup 了。
 * 不清台账的话，宿主那边那枚组合会永远停在「按住」状态——快捷键模块用 active 去重，
 * 于是这个功能从此按不动，且没有任何报错。
 */
window.addEventListener('blur', () => {
  heldKeys.clear()
  lastTap.Shift = 0
  lastTap.Control = 0
  tapDirty = false
})

/*
 * 报到：主进程据此知道「这只 guest 的按键由 preload 在页内拦」，于是不再用
 * before-input-event 转发（两条同时生效会让宿主把同一枚键处理两次）。
 */
ipcRenderer.send('unyra:guest-ready')

const pick = (action: string): void => {
  if (typeof action === 'string' && action) ipcRenderer.send('web:guestMenuPick', action)
}

/**
 * 选区上报（插件订阅 page:selection 用）：页面里的划词脚本调它。
 * 只转交文本 / 第几次出现 / 矩形，不附带任何可执行内容。
 */
const reportSelection = (p: unknown): void => {
  if (!p || typeof p !== 'object') return
  const raw = p as Record<string, unknown>
  if (typeof raw.text !== 'string' || !raw.text.trim()) return
  ipcRenderer.send('web:selection-report', {
    text: raw.text.slice(0, 4000),
    term: typeof raw.term === 'string' ? raw.term.slice(0, 4000) : raw.text.slice(0, 4000),
    occurrence: typeof raw.occurrence === 'number' && raw.occurrence > 0 ? Math.floor(raw.occurrence) : 0,
    rect: raw.rect && typeof raw.rect === 'object' ? raw.rect : null,
  })
}

/** 插件标注卡片上的按钮（宿主画的卡片 → 插件回调）：只回传三个字符串 */
const markAction = (owner: unknown, markId: unknown, actionId: unknown): void => {
  if (typeof owner !== 'string' || !owner) return
  if (typeof markId !== 'string' || !markId) return
  if (typeof actionId !== 'string' || !actionId) return
  ipcRenderer.send('web:mark-action', { owner, markId, actionId })
}

const readPointer = (): { x: number; y: number; t: number } => ({ ...pointer })

try {
  contextBridge.exposeInMainWorld('__unyraMenuPick', pick)
  contextBridge.exposeInMainWorld('__unyraPointer', readPointer)
  contextBridge.exposeInMainWorld('__unyraReportSelection', reportSelection)
  contextBridge.exposeInMainWorld('__unyraMarkAction', markAction)
} catch {
  // contextIsolation 被关掉时 contextBridge 不可用：页面世界与本世界是同一个，直接挂
  const w = window as unknown as {
    __unyraMenuPick?: typeof pick
    __unyraPointer?: typeof readPointer
    __unyraReportSelection?: typeof reportSelection
    __unyraMarkAction?: typeof markAction
  }
  w.__unyraMenuPick = pick
  w.__unyraPointer = readPointer
  w.__unyraReportSelection = reportSelection
  w.__unyraMarkAction = markAction
}
