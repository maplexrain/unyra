/**
 * webview 的事件面：guest 指针事件桥（electron/guestPreload 上报 → 校验后转主窗口）、
 * 新窗口拦截、右键菜单（注入页面自绘，见 ./guestMenu）、before-input-event 快捷键转发。
 */
import { ipcMain, shell, webContents, type WebContents } from 'electron'
import { canOpenExternal } from '../../link-core'
import { BUILTIN_FORWARD_COMBOS, canonicalComboOf, guestKeyPayloadOf, normalizeForwardList } from '../../../shared/keyForward'
import { mainWindow } from '../mainWindow'
import { handleGuestMenuPick, injectSelectionWatcher, openGuestMenu, setPluginSelectionItems } from './guestMenu'

/**
 * 焦点在网页里也要能用的应用快捷键（guest 进程吃掉按键，宿主的 keydown 收不到，
 * 见 before-input-event 里的转发）——**不在主进程写死名单**，由宿主把「当前真正
 * 登记着的绑定」推上来（见 web:forward-keys、渲染层 useGuestKeyBridge）：
 * 用户改键、换了焦点所在的页签，转发集就跟着变，主进程只负责比对。
 * 复制 / 粘贴 / 全选那些组合根本进不了这张表（快捷键模块的占用表挡着），
 * 所以网页自己的编辑键不会被抢。
 */
let forwardCombos = new Set<string>()

/**
 * 已经把「页内拦截」接上的 guest（wcId）。preload 起来后会报到（unyra:guest-ready）。
 *
 * 报到过的 guest，按键由页面里的 preload 在捕获阶段同步拦下再报上来（见 guestPreload）；
 * 没报到的（preload 没加载、或报到消息还没到）才退回 before-input-event 转发。
 * 两条同时生效会让宿主把同一枚键执行两次，所以这里必须二选一。
 */
const preloadAlive = new Set<number>()

/** 此刻该让 guest 拦哪些组合（规范形）：和按键判定共用一张表（见 activeCombos） */
function hostKeyList(): string[] {
  return [...activeCombos()]
}

/** 把组合表推给所有网页 guest。改键、guest 报到时都要推一次——preload 不推就不知道拦哪些 */
function pushHostKeys(): void {
  const list = hostKeyList()
  for (const c of webContents.getAllWebContents()) {
    if (c.getType() !== 'webview' || c.isDestroyed()) continue
    c.send('unyra:host-keys', list)
  }
}

/** 宿主推下来的转发集（见 ipcMain.on('web:forward-keys')） */
function setForwardCombos(list: unknown): void {
  forwardCombos = new Set(normalizeForwardList(list))
  pushHostKeys()
}

/**
 * 这一刻该拦哪些组合。
 *
 * 宿主推上来的表为空时用兜底表（见 shared/keyForward 的 BUILTIN_FORWARD_COMBOS）。
 * 「空」有两种来历：渲染层刚挂上、一条绑定都还没登记就推了一次（这时推的是 []，
 * 真等它补齐就要求用户先点开某个页签触发一次重推）；或者上行链根本没跑通。
 * 两种都表现成「网页页签里一个快捷键都不响」，而且没有任何报错——兜底让它至少有最常用的那几条。
 */
function activeCombos(): Set<string> {
  return forwardCombos.size ? forwardCombos : new Set(BUILTIN_FORWARD_COMBOS)
}

/** 右键按下后的横向位移台账（wcId → 起点 x 与是否已算「划过」）：划过的右键不弹菜单 */
const markDrag = new Map<number, { x0: number; moved: boolean }>()

/**
 * guest 的指针事件上报（见 electron/guestPreload）：校验形状后原样转给主窗口，
 * 渲染层据此在对应的 <webview> 元素上合成可冒泡的 PointerEvent——「网页里触发的事件
 * 冒泡到宿主」走的就是这一条（右键横划换页签那一类手势因此能在网页页签里用）。
 * preload 只上报、不把 ipcRenderer 交给页面世界（contextIsolation 下页面摸不到它；
 * 唯一对外的口子是菜单回执 `__unyraMenuPick`，见 guestMenu），
 * 所以这条通道的攻击面就只有「伪造指针事件」，伪造出来的也不过是让手势动一动。
 */
export function registerGuestInputIpc(): void {
  ipcMain.on('web:guest-input', (e, raw: unknown) => {
    const p = raw as Partial<Record<'type' | 'x' | 'y' | 'button' | 'buttons', unknown>> | null
    if (!p || typeof p !== 'object') return
    const type = p.type
    if (type !== 'pointerdown' && type !== 'pointermove' && type !== 'pointerup') return
    const { x, y, button, buttons } = p
    if (typeof x !== 'number' || typeof y !== 'number' || typeof button !== 'number' || typeof buttons !== 'number') return
    // 右键台账：划动判定在这里记一份——右键菜单由这里弹，只有它知道「刚刚是不是手势」
    if (type === 'pointerdown' && button === 2) markDrag.set(e.sender.id, { x0: x, moved: false })
    else if (type === 'pointermove' && button === 2) {
      const d = markDrag.get(e.sender.id)
      if (d && Math.abs(x - d.x0) >= 4) d.moved = true
    }
    // 只记 down / up：move 一次拖动就是上百条，打出来只会把有用的那几行冲掉
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:guest-input', { type, x, y, button, buttons, wcId: e.sender.id })
  })

  /*
   * 页面自绘右键菜单里点了某一项（electron/guestPreload 的 contextBridge 上报）。
   * 页面世界只能发一个动作字符串，复核在 handleGuestMenuPick 里做：
   * 动作名白名单 + 「这只 guest 刚刚确实开过菜单」+ 一切只作用于 e.sender 自己。
   */
  ipcMain.on('web:guestMenuPick', (e, action: unknown) => handleGuestMenuPick(e.sender, action))

  /*
   * 选区上报（guestPreload → 这里 → 渲染层）：插件订阅 page:selection 用。
   * 页面世界能伪造它，但伪造出来的也只是「一段文字 + 一个矩形」，
   * 渲染层只把它当只读事实转给插件，不据此产生任何特权动作。
   */
  ipcMain.on('web:selection-report', (e, raw: unknown) => {
    const p = raw as Partial<Record<'text' | 'term' | 'occurrence' | 'rect', unknown>> | null
    if (!p || typeof p !== 'object') return
    if (typeof p.text !== 'string' || !p.text) return
    const rect = p.rect as Partial<Record<'left' | 'top' | 'width' | 'height', unknown>> | null
    const nums = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:selection-change', {
      wcId: e.sender.id,
      text: p.text,
      term: typeof p.term === 'string' && p.term ? p.term : p.text,
      occurrence: nums(p.occurrence),
      rect: {
        left: nums(rect?.left),
        top: nums(rect?.top),
        width: nums(rect?.width),
        height: nums(rect?.height),
      },
    })
  })

  /*
   * 标注卡片上的按钮（注入脚本 → guestPreload → 这里 → 渲染层）。
   * 内置注解的「修改」也走同一条；插件回调再用 owner 前缀区分。
   * 三个字段都只用于「在注册表里找对应的回调」，找不到就丢。
   */
  ipcMain.on('web:mark-action', (e, raw: unknown) => {
    const p = raw as Partial<Record<'owner' | 'markId' | 'actionId', unknown>> | null
    if (!p || typeof p !== 'object') return
    if (typeof p.owner !== 'string' || typeof p.markId !== 'string' || typeof p.actionId !== 'string') return
    if (!p.owner.startsWith('plugin:') && p.owner !== 'builtin') return
    if (p.markId.length > 400 || p.actionId.length > 100) return
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:mark-action', {
      wcId: e.sender.id,
      owner: p.owner,
      markId: p.markId,
      actionId: p.actionId,
    })
  })

  /*
   * 插件贡献的划词菜单项（渲染层 → 主进程）：菜单画在 guest 里，只能由这边重注入。
   * 只收纯数据（动作名 / 文案 / SVG 字符串），上限截断，别让一个插件把菜单撑爆。
   */
  ipcMain.on('web:plugin-selection-items', (_e, raw: unknown) => {
    if (!Array.isArray(raw)) return
    const items = raw
      .filter((it): it is Record<string, unknown> => !!it && typeof it === 'object')
      .map((it) => ({
        action: String(it.action ?? '').slice(0, 160),
        label: String(it.label ?? '').slice(0, 40),
        icon: typeof it.icon === 'string' ? it.icon.slice(0, 4000) : undefined,
        shortOnly: it.shortOnly === true,
      }))
      .filter((it) => it.action.startsWith('plugin:') && it.label)
      .slice(0, 8)
    setPluginSelectionItems(items)
  })

  /*
   * 宿主的「这些组合归我」清单：带修饰键的组合串（Ctrl+Shift+K 这种规范形），
   * 由快捷键模块里**当前真有登记**的绑定算出来，改键后重推。只存字符串、只做比对，
   * 没有任何执行能力——伪造这一条最多让主进程少给网页几个按键。
   */
  ipcMain.on('web:forward-keys', (_e, list: unknown) => setForwardCombos(list))

  /*
   * guest 的 preload 起来了（electron/guestPreload）：记一笔，把组合表回给它，
   * 并且从这个时刻起不再用 before-input-event 转发（见 preloadAlive 的注释）。
   */
  ipcMain.on('unyra:guest-ready', (e) => {
    preloadAlive.add(e.sender.id)
    e.sender.send('unyra:host-keys', hostKeyList())
  })

  /*
   * 页面里拦下的宿主按键（electron/guestPreload → unyra:guest-key）。
   * 只认形状对、且**真的在当前转发表里**的组合：preload 已经对过一遍表，这里再对一遍，
   * 是因为页面世界能伪造 IPC 的可能性必须按「有」来设计——即便伪造成功，能做的也只是
   * 让宿主执行一条本就在快捷键表里、用户自己也能按出来的功能。
   */
  ipcMain.on('unyra:guest-key', (_e, raw: unknown) => {
    const p = raw as Partial<Record<'type' | 'key' | 'ctrl' | 'alt' | 'shift' | 'meta', unknown>> | null
    if (!p || typeof p !== 'object') return
    if (p.type !== 'keydown' && p.type !== 'keyup') return
    if (typeof p.key !== 'string' || !p.key || p.key.length > 24) return
    const combo = canonicalComboOf({
      key: p.key,
      control: !!p.ctrl,
      alt: !!p.alt,
      shift: !!p.shift,
      meta: !!p.meta,
    })
    if (!combo || !activeCombos().has(combo)) return
    const payload = guestKeyPayloadOf(
      { key: p.key, control: !!p.ctrl, alt: !!p.alt, shift: !!p.shift, meta: !!p.meta },
      p.type,
    )
    if (!payload) return
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:guest-key', payload)
  })

  /*
   * 页面里数出来的「双击了裸 Shift / Control」（electron/guestPreload）：
   * 这两个交互不是快捷键、没有组合串，靠的就是这一条语义消息。
   * 只认这两个键名——别的值一律丢，页面伪造也只能让宿主弹一次它本来就能弹的面板。
   */
  ipcMain.on('unyra:guest-double-mod', (_e, kind: unknown) => {
    if (kind !== 'Shift' && kind !== 'Control') return
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:guest-double-mod', kind)
  })
}

/** 页签挂上后的三件事件接线：新窗口拦截 / 右键自绘菜单 / 快捷键转发（装配入口按序调用） */
export function attachGuestEventHandlers(contents: WebContents): void {
  // wcId 会被回收复用：不清理的话，新 guest 万一没报上 preload，却因为同号被当成「已接管」
  // 而跳过 before-input-event 兜底，键盘就整只哑掉
  const wcId = contents.id
  contents.once('destroyed', () => {
    preloadAlive.delete(wcId)
    markDrag.delete(wcId)
    // 页签被关掉时里面按住不放的键再也发不出 keyup：让宿主把「按住中」全部收尾，
    // 否则那枚组合在快捷键模块里永远算按着的，之后一直按不动
    mainWindow()?.webContents.send('web:guest-reset-keys', wcId)
  })
  // 页面跳走同理（同一次按住跨不过一次跳转）
  contents.on('did-start-navigation', () => {
    mainWindow()?.webContents.send('web:guest-reset-keys', wcId)
  })
  // 网页想开新窗口：一律不开原生窗——http(s) 落成应用里的新 web 页签，mailto 给系统，
  // 其余（data:、blob:…）直接拒
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('mailto:')) void shell.openExternal(url)
    else if (canOpenExternal(url)) mainWindow()?.webContents.send('web:openTab', url, contents.id)
    return { action: 'deny' }
  })

  /*
   * guest 的右键菜单：**注入页面自绘**（见 ./guestMenu），不再是原生 Menu。
   * 原生菜单由系统画，宽度和圆角没有参数可用，而产品要的是固定 300px、直角；
   * 注入的 HTML 挂在页面自己的层里，压得住网页内容，几何完全自己说了算。
   * 复制 / 粘贴 / 检查元素在点击回调里作用于这只 guest（点击经 guestPreload 回来）。
   * 右键横划是换页签的手势（渲染层在文档区接；事件经 web:guest-input 上来）：
   * 划过了就不弹，否则每划一次都跳出一份菜单。
   */
  /*
   * 划词菜单：选中文字就浮在选区上方（不再塞进右键菜单），Esc / 点别处 / 滚动收起。
   * 每只页面注入一次；跳转会换文档，所以 dom-ready 每次都补一份（脚本内部自去重）。
   */
  contents.on('dom-ready', () => injectSelectionWatcher(contents))

  contents.on('context-menu', (e2, params) => {
    e2.preventDefault()
    const d = markDrag.get(contents.id)
    markDrag.delete(contents.id)
    if (d?.moved) return

    openGuestMenu(contents, {
      x: params.x,
      y: params.y,
      selectionText: (params.selectionText ?? '').trim(),
      canCopy: params.editFlags.canCopy,
      canPaste: params.editFlags.canPaste,
    })
  })

  contents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' && input.type !== 'keyUp') return
    // 只认真在组合表里的：表由宿主推上来（见 web:forward-keys），随改键同步；
    // 宿主还没推过就用兜底表（见 activeCombos），别让「上行链没跑通」表现成键盘全哑
    const combo = canonicalComboOf(input)
    const hit = !!combo && activeCombos().has(combo)
    if (!combo || !hit) return
    /*
     * preload 接管的 guest：**这里不转发、也不 preventDefault**。
     * 页面里的捕获监听才是「页面还没用掉这枚键」的时机；这里再转发一次就是同一枚键执行两遍。
     * 保留这一支只为两种情况兜底：preload 没加载（报到就不会来）、或报到还没送到。
     */
    if (preloadAlive.has(contents.id)) return
    if (input.type === 'keyDown') e.preventDefault()
    const payload = guestKeyPayloadOf(input, input.type === 'keyDown' ? 'keydown' : 'keyup')
    if (!payload) return
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:guest-key', payload)
  })
}
