/**
 * **Data and script** for the web page context menu (pure functions, no electron, so tests run them
 * directly).
 *
 * The menu does not use the native `Menu.popup`: a system-drawn native menu takes no width or
 * corner-radius parameters, while the product spec is 'fixed 300px, square corners'. So the menu
 * is compiled into data and drawn as HTML by a script injected into the page — the same route as
 * the selection translation card (src/learn/web/guestTranslate): fixed + highest z-index, which
 * naturally sits above page content, with geometry entirely under our control.
 *
 * The host side (electron/app/webSession/guestMenu) translates the labels, injects, and dispatches
 * the action after a click comes back.
 */

/** Actions a menu item can emit (also the host-side whitelist) */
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
  | 'makeNode'

/** Menu icons: the SVG comes from constants in this file and travels into the guest with the menu data (no emoji) */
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

/** Menu width is a product decision (fixed, does not grow with the label); height adapts and pulls back when it overflows */
export const GUEST_MENU_WIDTH = 300

/**
 * Menu icons (14px, stroke follows the menu's foreground color). Inline SVG instead of emoji:
 * emoji are colored by the system font, look different on every platform, and bring their own
 * colored background into a dark menu.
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

/** Labels come from the caller (the host fills them via i18n t(); Chinese is fine in tests) */
export interface GuestMenuLabels {
  translateSelection: string
  /** The three built-in in-page annotations (mark / note / understand) */
  mark: string
  note: string
  learn: string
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
 * The item list. Order follows the old native menu: translate selection → copy/paste → whole-page
 * bilingual → reload → create node → inspect element. 'Create node' is the app's own action (turn
 * this page into a card on the topology), placed after reload and before inspect element — it is
 * not a developer tool, it belongs next to navigation.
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
 * The script used for injection. Menu content is passed as JSON and drawn by the in-page script — no
 * HTML strings are concatenated, so labels need no escaping. On click it does one thing: hand the
 * action name to `window.__unyraMenuPick` (hung on the page world by electron/guestPreload via
 * contextBridge).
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
    // Position comes from the **page's own pointer coordinates**: the main process's context-menu params
    // are a different space (DPI scaling and viewport recycling offset them), and only clientX/clientY
    // share a coordinate system with position:fixed here. Fall back to the main process's x/y only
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
    // when they are unavailable (keyboard invocation / stale coordinates).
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
     * When a submenu is reclaimed: before, only 'open another submenu' and 'close the whole menu'
     * reclaimed it, so once the pointer left the parent item the submenu stayed pinned on the page
     * (the reported 'it pops up and never retracts'). Two things are added here: (1) leaving the
     * parent item or the submenu itself → reclaim after a short delay (120ms covers moving diagonally
     * across the gap without making it feel stuck); (2) pointer entering the submenu or returning to
     * the parent → cancel that reclaim.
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
    // flush against the parent item's right edge; flip left when there is no room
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
    // pointer entered the submenu itself = the user is still on this branch, do not reclaim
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
    // pointing at another item: do not leave the previous item's submenu hanging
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
    // listen in the capture phase, one tick late: otherwise this right-click's mousedown closes it immediately
    '  setTimeout(() => {',
    '    document.addEventListener("mousedown", onDown, true);',
    '    document.addEventListener("keydown", onKey, true);',
    '    window.addEventListener("resize", close);',
    '    window.addEventListener("scroll", close, true);',
    '  }, 0);',
    '})()',
  ].join('\n')
}
