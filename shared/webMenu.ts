/**
 * 网页右键菜单的**数据与脚本**（纯函数，不碰 electron，因此测试能直接跑）。
 *
 * 菜单不用原生 `Menu.popup`：系统画的原生菜单没有宽度 / 圆角参数，而产品口径是
 * 「固定 300px、直角」。这里把菜单编成数据、再由一段注入页面的脚本画成 HTML——
 * 和选中文本的翻译卡片（src/learn/web/guestTranslate）同一条路：
 * fixed + 最高 z-index，天然压在网页内容之上，几何完全自己说了算。
 *
 * 宿主侧（electron/app/webSession/guestMenu）负责翻译文案、注入、以及点击回流后的动作分发。
 */

/** 菜单项能发出的动作（同时也是宿主侧的白名单） */
export type GuestMenuAction =
  | 'copy'
  | 'paste'
  | 'reload'
  | 'inspect'
  | 'translate:selection:fast'
  | 'translate:selection:ai'
  | 'translate:page:fast'
  | 'translate:page:ai'
  | 'translate:toggle'
  | 'translate:clear'
  | 'selection:mark'
  | 'selection:note'
  | 'selection:learn'
  | 'selection:ask'
  | 'makeNode'

/** 菜单图标：SVG 由本文件的常量给，随菜单数据传进 guest（不用 emoji） */
export type GuestMenuIcon =
  | 'translate'
  | 'zap'
  | 'bot'
  | 'copy'
  | 'paste'
  | 'refresh'
  | 'node'
  | 'code'
  | 'eye'
  | 'trash'

export type GuestMenuNode =
  | { kind: 'act'; label: string; action: GuestMenuAction; icon?: GuestMenuIcon; accel?: string; disabled?: boolean }
  | {
      kind: 'sub'
      label: string
      icon?: GuestMenuIcon
      items: Array<{ label: string; action: GuestMenuAction; icon?: GuestMenuIcon }>
    }
  | { kind: 'sep' }

/** 菜单宽度是产品口径（固定，不随文案伸缩）；高度自适应，越界就往回收 */
export const GUEST_MENU_WIDTH = 300

/**
 * 菜单图标（14px，stroke 跟随菜单前景色）。用内联 SVG 而不是 emoji：
 * emoji 由系统字体上色、每个平台长得不一样，深色菜单里还会自带一块彩色底。
 */
const GUEST_MENU_ICONS: Record<GuestMenuIcon, string> = {
  translate:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>',
  zap:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  bot:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>',
  copy:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>',
  paste:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 14h6"/><path d="M9 18h6"/></svg>',
  refresh:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>',
  node:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/></svg>',
  code:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
  eye:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>',
}

/** 文案由调用方给（宿主侧用 i18n 的 t() 填，测试填中文即可） */
export interface GuestMenuLabels {
  translateSelection: string
  /** 四项内置页内标注（标记 / 注解 / 了解 / 询问） */
  mark: string
  note: string
  learn: string
  ask: string
  fastSelection: string
  aiSelection: string
  copy: string
  paste: string
  translatePage: string
  fastPage: string
  aiPage: string
  toggleBilingual: string
  clearPage: string
  reload: string
  makeNode: string
  inspect: string
}

/**
 * 菜单项清单。顺序沿用原来的原生菜单：翻译选中 → 复制粘贴 → 整页双语 → 刷新 →
 * 生成节点 → 检查元素。「生成节点」是应用自己的动作（把这一页落成拓扑图上的卡），
 * 排在刷新之后、检查元素之前——它不是开发工具，紧挨导航这一类。
 */
export function buildGuestMenuNodes(
  ctx: { hasSelection: boolean; canCopy: boolean; canPaste: boolean },
  l: GuestMenuLabels,
): GuestMenuNode[] {
  const nodes: GuestMenuNode[] = []
  if (ctx.hasSelection) {
    nodes.push(
      {
        kind: 'sub',
        label: l.translateSelection,
        icon: 'translate',
        items: [
          { label: l.fastSelection, action: 'translate:selection:fast', icon: 'zap' },
          { label: l.aiSelection, action: 'translate:selection:ai', icon: 'bot' },
        ],
      },
    )

    nodes.push({ kind: 'sep' })
  }
  nodes.push(
    { kind: 'act', label: l.copy, action: 'copy', icon: 'copy', accel: 'Ctrl+C', disabled: !ctx.canCopy },
    { kind: 'act', label: l.paste, action: 'paste', icon: 'paste', accel: 'Ctrl+V', disabled: !ctx.canPaste },
    { kind: 'sep' },
    {
      kind: 'sub',
      label: l.translatePage,
      icon: 'translate',
      items: [
        { label: l.fastPage, action: 'translate:page:fast', icon: 'zap' },
        { label: l.aiPage, action: 'translate:page:ai', icon: 'bot' },
        { label: l.toggleBilingual, action: 'translate:toggle', icon: 'eye' },
        { label: l.clearPage, action: 'translate:clear', icon: 'trash' },
      ],
    },
    { kind: 'sep' },
    { kind: 'act', label: l.reload, action: 'reload', icon: 'refresh' },
    { kind: 'act', label: l.makeNode, action: 'makeNode', icon: 'node' },
    { kind: 'sep' },
    { kind: 'act', label: l.inspect, action: 'inspect', icon: 'code' },
  )
  return nodes
}

export interface GuestMenuPaint {
  nodes: GuestMenuNode[]
  x: number
  y: number
  dark: boolean
}

/**
 * 注入用的脚本。菜单内容以 JSON 直传、页内脚本负责画——不拼 HTML 字符串，
 * 文案因此不需要转义。点击时只做一件事：把动作名交给
 * `window.__unyraMenuPick`（由 electron/guestPreload 经 contextBridge 挂在页面世界）。
 */
export function buildGuestMenuScript(p: GuestMenuPaint): string {
  const payload = JSON.stringify({ nodes: p.nodes, dark: p.dark, width: GUEST_MENU_WIDTH, x: p.x, y: p.y })
  const icons = JSON.stringify(GUEST_MENU_ICONS)
  return [
    '(() => {',
    '  const p = ' + payload + ';',
    '  const icons = ' + icons + ';',
    "  const ID = 'unyra-page-menu';",
    '  const old = document.getElementById(ID);',
    '  if (old) old.remove();',
    '  const fg = p.dark ? "#f3efe8" : "#1f1b17";',
    '  const bg = p.dark ? "#26221e" : "#fffdf9";',
    '  const bd = p.dark ? "rgba(255,255,255,0.14)" : "rgba(31,27,23,0.14)";',
    '  const hv = p.dark ? "rgba(255,255,255,0.09)" : "rgba(31,27,23,0.06)";',
    '  const dim = p.dark ? "rgba(255,255,255,0.34)" : "rgba(31,27,23,0.32)";',
    '  const root = document.createElement("div");',
    '  root.id = ID;',
    '  root.setAttribute("role", "menu");',
    '  root.style.cssText = [',
    '    "position:fixed",',
    '    "z-index:2147483647",',
    '    "width:" + p.width + "px",',
    '    "box-sizing:border-box",',
    '    "padding:4px",',
    '    "background:" + bg,',
    '    "color:" + fg,',
    '    "border:1px solid " + bd,',
    '    "border-radius:0",',
    '    "box-shadow:0 14px 38px rgba(0,0,0,0.30)",',
    '    "font:12.5px/1.4 -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif",',
    '    "user-select:none",',
    '    "-webkit-user-select:none"',
    '  ].join(";");',
    // 位置以**页面自己的指针坐标**为准：主进程 context-menu 的 params 与本页 CSS 像素
    // 不是同一套（DPI 缩放、视口回收都会错开一截），只有 clientX/clientY 与这里的
    // position:fixed 共用坐标系。取不到（键盘唤起 / 坐标过期）才退回主进程给的 x/y。
    '  let px = p.x;',
    '  let py = p.y;',
    '  try {',
    '    const read = window.__unyraPointer;',
    '    if (typeof read === "function") {',
    '      const q = read();',
    '      if (q && typeof q.x === "number" && typeof q.y === "number" && Math.abs(Date.now() - q.t) < 3000) {',
    '        px = q.x;',
    '        py = q.y;',
    '      }',
    '    }',
    '  } catch (e) {}',
    // 右边界往回收，别让菜单自己跑出视口（底部越界在挂上去之后再量）
    '  const left = Math.max(4, Math.min(px, window.innerWidth - p.width - 6));',
    '  root.style.left = left + "px";',
    '  root.style.top = Math.max(4, py) + "px";',
    '',
    '  const rowStyle = (node) => [',
    '    "display:flex",',
    '    "align-items:center",',
    '    "justify-content:space-between",',
    '    "gap:8px",',
    '    "height:30px",',
    '    "padding:0 10px",',
    '    "cursor:default",',
    '    "white-space:nowrap",',
    '    "opacity:" + (node && node.disabled ? "0.42" : "1")',
    '  ].join(";");',
    '',
    '  const iconEl = (name) => {',
    '    if (!name || !icons[name]) return null;',
    '    const box = document.createElement("span");',
    '    box.style.cssText = "display:flex;flex:0 0 14px;width:14px;height:14px;align-items:center;justify-content:center";',
    '    box.innerHTML = icons[name];',
    '    return box;',
    '  };',
    '  const rowLeft = (node) => {',
    '    const left = document.createElement("span");',
    '    left.style.cssText = "display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden";',
    '    const ic = iconEl(node && node.icon);',
    '    if (ic) left.appendChild(ic);',
    '    const label = document.createElement("span");',
    '    label.textContent = node.label;',
    '    label.style.cssText = "overflow:hidden;text-overflow:ellipsis";',
    '    left.appendChild(label);',
    '    return left;',
    '  };',
    '',
    '  let openSub = null;',
    /*
     * 二级菜单的回收时机：以前只有「开另一个二级菜单」和「整个菜单关掉」两处会收，
     * 于是鼠标从父项移开之后，那个二级菜单就钉在页面上了（用户报的「弹出后无法自动收回」）。
     * 这里补两件事：① 离开父项 / 离开子菜单本身 → 延迟一点再收（120ms 够斜着走完那段空隙，
     * 又不至于让人以为它卡住）；② 指针进入子菜单或回到父项 → 取消这次回收。
     */
    '  let subTimer = 0;',
    '  const cancelSubClose = () => { if (subTimer) { clearTimeout(subTimer); subTimer = 0; } };',
    '  const scheduleSubClose = () => { cancelSubClose(); subTimer = setTimeout(() => { subTimer = 0; closeSub(); }, 120); };',
    '  const closeSub = () => { cancelSubClose(); if (openSub) { openSub.remove(); openSub = null; } };',
    '',
    '  const showSub = (host, items) => {',
    '    cancelSubClose();',
    '    if (openSub) { openSub.remove(); openSub = null; }',
    '    const box = document.createElement("div");',
    '    box.style.cssText = [',
    '      "position:absolute",',
    '      "min-width:220px",',
    '      "padding:4px",',
    '      "background:" + bg,',
    '      "color:" + fg,',
    '      "border:1px solid " + bd,',
    '      "border-radius:0",',
    '      "box-shadow:0 14px 38px rgba(0,0,0,0.30)"',
    '    ].join(";");',
    '    const hostBox = host.getBoundingClientRect();',
    '    const rootBox = root.getBoundingClientRect();',
    '    box.style.top = hostBox.top - rootBox.top + "px";',
    // 贴住父项右侧；右边放不下就翻到左边
    '    if (hostBox.right + 218 > window.innerWidth - 6) {',
    '      box.style.left = "auto";',
    '      box.style.right = p.width + "px";',
    '    } else {',
    '      box.style.left = p.width + "px";',
    '    }',
    '    for (const it of items) {',
    '      const row = document.createElement("div");',
    '      row.style.cssText = rowStyle(it);',
    '      row.appendChild(rowLeft(it));',
    '      row.onmouseenter = () => { cancelSubClose(); row.style.background = hv; };',
    '      row.onmouseleave = () => { row.style.background = "transparent"; };',
    '      row.onclick = (e) => { e.preventDefault(); e.stopPropagation(); pick(it.action); };',
    '      box.appendChild(row);',
    '    }',
    // 指针走进子菜单本身 = 用户还在这一支上，别收
    '    box.onmouseenter = () => cancelSubClose();',
    '    box.onmouseleave = () => scheduleSubClose();',
    '    root.appendChild(box);',
    '    openSub = box;',
    '  };',
    '',
    '  const close = () => {',
    '    closeSub();',
    '    root.remove();',
    '    document.removeEventListener("mousedown", onDown, true);',
    '    document.removeEventListener("keydown", onKey, true);',
    '    window.removeEventListener("resize", close);',
    '    window.removeEventListener("scroll", close, true);',
    '  };',
    '  const pick = (action) => {',
    '    close();',
    '    const send = window.__unyraMenuPick;',
    '    if (typeof send === "function") send(action);',
    '  };',
    '  const onDown = (e) => { if (!root.contains(e.target)) close(); };',
    '  const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); close(); } };',
    '',
    '  for (const node of p.nodes) {',
    '    if (node.kind === "sep") {',
    '      const hr = document.createElement("div");',
    '      hr.style.cssText = "height:1px;margin:4px 8px;background:" + bd;',
    '      root.appendChild(hr);',
    '      continue;',
    '    }',
    '    const row = document.createElement("div");',
    '    row.style.cssText = rowStyle(node);',
    '    row.appendChild(rowLeft(node));',
    '    const tail = document.createElement("span");',
    '    tail.style.cssText = "font-size:11px;color:" + dim;',
    '    if (node.kind === "sub") {',
    '      tail.textContent = "\\u203a";',
    '      row.appendChild(tail);',
    '      row.onmouseenter = () => { row.style.background = hv; showSub(row, node.items); };',
    '      row.onmouseleave = () => { row.style.background = "transparent"; scheduleSubClose(); };',
    '    } else {',
    '      if (node.accel) tail.textContent = node.accel;',
    '      if (tail.textContent) row.appendChild(tail);',
    // 指到别的项上：不要还挂着上一个项的子菜单
    '      row.onmouseenter = () => { scheduleSubClose(); if (!node.disabled) row.style.background = hv; };',
    '      row.onmouseleave = () => { row.style.background = "transparent"; };',
    '      row.onclick = (e) => {',
    '        e.preventDefault();',
    '        e.stopPropagation();',
    '        if (node.disabled) return;',
    '        pick(node.action);',
    '      };',
    '    }',
    '    root.appendChild(row);',
    '  }',
    '',
    '  document.body.appendChild(root);',
    '  const box = root.getBoundingClientRect();',
    '  if (box.bottom > window.innerHeight - 6) {',
    '    root.style.top = Math.max(4, window.innerHeight - box.height - 6) + "px";',
    '  }',
    // capture 阶段挂监听、晚一拍生效：不然这一发右键的 mousedown 会立刻把自己关掉
    '  setTimeout(() => {',
    '    document.addEventListener("mousedown", onDown, true);',
    '    document.addEventListener("keydown", onKey, true);',
    '    window.addEventListener("resize", close);',
    '    window.addEventListener("scroll", close, true);',
    '  }, 0);',
    '})()',
  ].join('\n')
}
