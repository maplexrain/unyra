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

export type GuestMenuNode =
  | { kind: 'act'; label: string; action: GuestMenuAction; accel?: string; disabled?: boolean }
  | { kind: 'sub'; label: string; items: Array<{ label: string; action: GuestMenuAction }> }
  | { kind: 'sep' }

/** 菜单宽度是产品口径（固定，不随文案伸缩）；高度自适应，越界就往回收 */
export const GUEST_MENU_WIDTH = 300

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
        items: [
          { label: l.fastSelection, action: 'translate:selection:fast' },
          { label: l.aiSelection, action: 'translate:selection:ai' },
        ],
      },
    )

    nodes.push({ kind: 'sep' })
  }
  nodes.push(
    { kind: 'act', label: l.copy, action: 'copy', accel: 'Ctrl+C', disabled: !ctx.canCopy },
    { kind: 'act', label: l.paste, action: 'paste', accel: 'Ctrl+V', disabled: !ctx.canPaste },
    { kind: 'sep' },
    {
      kind: 'sub',
      label: l.translatePage,
      items: [
        { label: l.fastPage, action: 'translate:page:fast' },
        { label: l.aiPage, action: 'translate:page:ai' },
        { label: l.toggleBilingual, action: 'translate:toggle' },
        { label: l.clearPage, action: 'translate:clear' },
      ],
    },
    { kind: 'sep' },
    { kind: 'act', label: l.reload, action: 'reload' },
    { kind: 'act', label: l.makeNode, action: 'makeNode' },
    { kind: 'sep' },
    { kind: 'act', label: l.inspect, action: 'inspect' },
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
  return [
    '(() => {',
    '  const p = ' + payload + ';',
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
    '      row.textContent = it.label;',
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
    '    const label = document.createElement("span");',
    '    label.textContent = node.label;',
    '    row.appendChild(label);',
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
