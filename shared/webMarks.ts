/**
 * 网页页内标注：与**文档页同一套口径**（见 learn/types 的 Annotation 与 lib/annotation）。
 *
 * 口径照抄的部分（不要另发明一套）：
 * - 一条标注 = `{ term, body, kind: 'understand' | 'note', style?, occurrence? }`；
 *   「标记」不是第三种东西，就是 `kind:'note'` 且 `body` 为空的那条（文档页也是这么存的，
 *   见 NodeNote 的 runAction —— 再次标记即删除那一处，所以会「取消标记」）。
 * - 「第几次出现」用 `occurrence`（从 0 起），不用 DOM 位置：网页刷新一次 DOM 就是新的，
 *   能留下来的只有「哪段字 + 它是第几次出现」，与文档页正文重渲染后的处境完全一样。
 * - 绘制**不改网页 DOM**：文档页那里是我们自己的渲染结果，可以直接包 span；网页是别人的
 *   页面，插 span 可能把它的脚本/排版踩坏，所以只在 `<html>` 上挂一层 fixed 覆盖层按
 *   `Range.getClientRects()` 画色块。语义（哪段字、第几次、什么样式）与文档页一致。
 *
 * 本文件是纯字符串/纯函数，不碰 electron 与 React，测试可以直接跑。
 */
import { UNDERSTAND_SELECTION_MAX_CHARS } from './readingLimits'

/** 标注种类：与 learn/types 的 AnnotationKind 同值（understand=了解，note=注解/标记） */
export type WebAnnotKind = 'understand' | 'note'

/** 一条标注在网页上需要的全部信息（Annotation 结构上兼容，渲染层直接传过来即可） */
export interface WebAnnotSpec {
  term: string
  body: string
  kind: WebAnnotKind
  /** 第几次出现（从 0 起）；省略 = 第一次 */
  occurrence?: number
  /**
   * 谁画的这一层：内置标注是 `builtin`（省略即它），插件是 `plugin:<uuid>`。
   * 多源共存的关键——每层只拆自己上一轮包的 span，不会把别人的擦掉。
   */
  owner?: string
  /** 插件侧的标注 id：卡片上的按钮被点时原样带回去 */
  id?: string
  /** 卡片形态：标题 / 按钮（内置标注只用 body，插件可以带标题与动作） */
  card?: WebMarkCardSpec
}

/** 悬停卡片上的一个按钮 */
export interface WebMarkCardAction {
  id: string
  label: string
}

export interface WebMarkCardSpec {
  title?: string
  body?: string
  actions?: WebMarkCardAction[]
}

/** 四个右键动作（与文档页划词菜单的四个 key 一一对应） */
export type WebAnnotAction = 'understand' | 'note' | 'ask' | 'mark'

export const WEB_ANNOT_ACTIONS: WebAnnotAction[] = ['understand', 'note', 'ask', 'mark']

/** 主进程 → 渲染层：网页里点了某一项 */
export interface WebSelectionPayload {
  wcId: number
  /** 内置四项是 WebAnnotAction；插件贡献的菜单项是 `plugin:<uuid>:<id>`（原样带回） */
  action: string
  /** 选区文字（原样，给「询问」复述用） */
  text: string
  /** 词条（按选区重新取的，跨元素时与 text 不同） */
  term: string
  /** 这是词条在页面里第几次出现（从 0 起） */
  occurrence: number
  /** 选区在页面文本里的绝对区间（左闭右开） */
  start?: number
  end?: number
}

/** 划词菜单里由插件贡献的一项 */
export interface SelectionMenuExtra {
  /** 完整动作名：`plugin:<uuid>:<id>`，点中后原样回传 */
  action: string
  label: string
  /** 内联 SVG 字符串（与内置四项同一套尺寸口径）；省略则只显示文字 */
  icon?: string
  /**
   * 只在这些条件下出现：短词条（≤40 字、无句读）。默认 false＝任何选区都出现。
   * 反过来「只给长句」没有现实场景，需要时再加。
   */
  shortOnly?: boolean
}

/** 主进程 → 渲染层：选区变化（插件订阅 page:selection 用；插件没有订阅时也只是丢掉） */
export interface PageSelectionPayload {
  wcId: number
  text: string
  term: string
  occurrence: number
  /** 选区在 guest 视口里的矩形；渲染层加 webview 偏移才是窗口坐标 */
  rect: { left: number; top: number; width: number; height: number }
}

/** 主进程 → 渲染层：插件标注卡片上的按钮被点了 */
export interface PageMarkActionPayload {
  wcId: number
  owner: string
  markId: string
  actionId: string
}

/** 一段被选中的文字 + 它落在页面文本里的位置 */
export interface WebSelection {
  text: string
  term: string
  occurrence: number
  /** 选区的视口矩形（guest 坐标系，渲染层加上 webview 元素偏移才是窗口坐标） */
  rect: { left: number; top: number; width: number; height: number }
}

/**
 * 页面里的公用小工具：把整页文本按 DOM 顺序摊平，并记住每个 text node 落在哪个区间。
 * 取选区、定位标注、绘制三处共用同一份源码（三处口径必须一致，否则就会「标到别处」）。
 */
const TEXT_MAP_UTIL = `
  const unyraTextMap = () => {
    const nodes = [];
    let full = "";
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        const tag = p.tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEXTAREA") return NodeFilter.FILTER_REJECT;
        if (p.closest && p.closest("#unyra-marks-layer,[data-unyra-card]")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (walker.nextNode()) {
      const n = walker.currentNode;
      const s = n.nodeValue || "";
      if (!s) continue;
      nodes.push({ node: n, start: full.length, end: full.length + s.length });
      full += s;
    }
    return { nodes, full };
  };
`

const FIND_UTIL = `
  const unyraFindAll = (full, text) => {
    const out = [];
    if (!text) return out;
    let i = full.indexOf(text);
    while (i !== -1 && out.length < 500) {
      out.push(i);
      i = full.indexOf(text, i + 1);
    }
    return out;
  };
`

/** 把摊平文本里的 offset 区间还原成 DOM Range */
const RANGE_UTIL = `
  const unyraRange = (nodes, span) => {
    const pick = (offset) => {
      for (const n of nodes) {
        if (offset >= n.start && offset <= n.end) return { node: n.node, off: Math.min(offset - n.start, (n.node.nodeValue || "").length) };
      }
      const last = nodes[nodes.length - 1];
      return last ? { node: last.node, off: (last.node.nodeValue || "").length } : null;
    };
    const a = pick(span.start);
    const b = pick(span.end);
    if (!a || !b) return null;
    try {
      const r = document.createRange();
      r.setStart(a.node, a.off);
      r.setEnd(b.node, b.off);
      return r;
    } catch (e) { return null; }
  };
`

/** 按 term + occurrence 定位一段文字；occurrence 越界时退回最后一次出现 */
const LOCATE_UTIL = `
  const unyraLocate = (full, term, occurrence) => {
    const hits = unyraFindAll(full, term);
    if (!hits.length) return null;
    const i = Math.min(Math.max(0, occurrence || 0), hits.length - 1);
    return { start: hits[i], end: hits[i] + term.length };
  };
`

/**
 * 取当前选区。返回脚本是**表达式**：执行结果 `WebSelection | null`。
 *
 * 只取「词条 + 第几次出现 + 矩形」，与文档页的选择口径一致（文本压成单行、去首尾空白）；
 * 不做 markdown 源码映射——网页没有源文可映射。
 */
export function buildSelectionScript(): string {
  return [
    '(() => {',
    TEXT_MAP_UTIL,
    FIND_UTIL,
    '  const sel = window.getSelection();',
    '  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;',
    '  const text = String(sel).replace(/\\s+/g, " ").trim();',
    '  if (!text) return null;',
    '  const range = sel.getRangeAt(0);',
    '  const { nodes, full } = unyraTextMap();',
    '  const hits = unyraFindAll(full, text);',
    '  // 选区起点在摊平文本里的绝对位置：同一个词出现好几回时，靠它认「划的是第几处」',
    '  let selStart = -1;',
    '  for (const n of nodes) {',
    '    if (n.node === range.startContainer) { selStart = n.start + range.startOffset; break; }',
    '  }',
    '  let occurrence = 0;',
    '  if (selStart >= 0 && hits.length) {',
    '    for (let i = 0; i < hits.length; i++) {',
    '      if (selStart >= hits[i] && selStart <= hits[i] + text.length) { occurrence = i; break; }',
    '    }',
    '  }',
    '  const r = range.getBoundingClientRect();',
    '  let selEnd = selStart;',
    '  if (selStart >= 0) {',
    '    for (const n of nodes) {',
    '      if (n.node === range.endContainer) { selEnd = n.start + range.endOffset; break; }',
    '    }',
    '    if (selEnd < selStart) selEnd = selStart + text.length;',
    '  }',
    '  return { text: text, term: text, occurrence: occurrence, start: selStart, end: selEnd, rect: { left: r.left, top: r.top, width: r.width, height: r.height } };',
    '})()',
  ].join('\n')
}

/** 划词菜单的文案（与文档页四项同名） */
export interface SelectionMenuLabels {
  understand: string
  note: string
  ask: string
  mark: string
}

/**
 * 四项的图标（内联 SVG 字符串，直接塞进注入页面的按钮里）。
 * 为什么在脚本里手写 SVG 而不用图标库：这段代码跑在**别人的网页**里，
 * 拿不到构建期的 React 组件，也不该往页面里注入外部资源（离线、CSP 都会挂）。
 * 统一 14×14、`stroke:currentColor`，跟着按钮文字色走（深色页面也看得清）。
 */
const SEL_MENU_ICONS: Record<string, string> = {
  understand:
    '<svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 13.2a3.3 3.3 0 1 0-1.9-6.1 3.3 3.3 0 0 0 1.9 6.1Z"/><path d="M7.7 15.2h2.6"/><path d="M9 1.6v1.4M3.4 3.4l1 1M14.6 3.4l-1 1M2 9h1.3M14.7 9H16"/></svg>',
  note: '<svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12.3 2.9l2.2 2.2L6 13.6l-3 .8.8-3z"/><path d="M10.9 4.3l2.2 2.2"/></svg>',
  ask: '<svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15.2 10.6a2 2 0 0 1-2 2H6.4L3 15.2V5a2 2 0 0 1 2-2h8.2a2 2 0 0 1 2 2z"/><path d="M6.6 7h4.8M6.6 9.6h3.2"/></svg>',
  mark: '<svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 11.6l2-4.4 4.6-4.6 3 3-4.6 4.6z"/><path d="M3 15.4h7.4"/></svg>',
}

/**
 * 划词菜单：**选中文字就浮在选区上方**，横排四项，Esc / 点别处 / 滚动收起。
 *
 * 为什么不放右键菜单里（原来那版）：文档页的四项就是「划完就出现」的，
 * 网页里也照这个手感——选区一有，菜单就来，不用先右键。
 *
 * 横排 + 数字键：四项并排（图标在上、文字在下），菜单开着时按 1~4 直接触发对应项——
 * 和文档页边选边按数字的手感一致，只是这边全在 guest 页面里，所以键盘监听也在这里。
 *
 * 菜单是页面里的一个自绘层（与右键菜单同一套做法：原生 Menu 没有宽度/圆角参数）。
 * 点击时把这一发的选区缓存到 `window.__unyraPickSel`，再走已有的
 * `__unyraMenuPick(action)` 回执通道——主进程收到后把它读走，所以不需要新 IPC 通道。
 */
export function buildSelectionWatcherScript(
  labels: SelectionMenuLabels,
  opts: { dark?: boolean; extra?: SelectionMenuExtra[] } = {},
): string {
  const dark = opts.dark === true
  // 插件给的 SVG 要进别人的页面：去脚本、去事件属性，留下纯图形
  const extra = (opts.extra ?? []).map((it) => ({
    ...it,
    icon: it.icon
      ? String(it.icon)
          .replace(/<\s*script[\s\S]*?<\s*\/\s*script\s*>/gi, '')
          .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
          .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
      : undefined,
  }))
  return [
    '(() => {',
    TEXT_MAP_UTIL,
    FIND_UTIL,
    '  if (window.__unyraSelWatcher) { window.__unyraSelItems = ' + JSON.stringify(extra) + '; return; }',
    '  window.__unyraSelWatcher = true;',
    '  const L = ' + JSON.stringify(labels) + ';',
    '  const ICONS = ' + JSON.stringify(SEL_MENU_ICONS) + ';',
    '  const EXTRA = ' + JSON.stringify(extra) + ';',
    '  // 重新注入只换插件那几项，页面里的监听不重装（见上一条早退）',
    '  window.__unyraSelItems = EXTRA;',
    '  const dark = ' + (dark ? 'true' : 'false') + ';',
    '  const MENU_ID = "unyra-sel-menu";',
    '  let current = null;',
    '  let currentItems = [];',
    '',
    '  const hide = () => {',
    '    const el = document.getElementById(MENU_ID);',
    '    if (el) el.remove();',
    '    current = null;',
    '    currentItems = [];',
    '  };',
    '',
    '  const measure = (range) => {',
    '    const sel = window.getSelection();',
    '    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;',
    '    const text = String(sel).replace(/\\s+/g, " ").trim();',
    '    if (!text) return null;',
    '    const { nodes, full } = unyraTextMap();',
    '    const hits = unyraFindAll(full, text);',
    '    let start = -1;',
    '    for (const n of nodes) {',
    '      if (n.node === range.startContainer) { start = n.start + range.startOffset; break; }',
    '    }',
    '    let occurrence = 0;',
    '    if (start >= 0 && hits.length) {',
    '      for (let i = 0; i < hits.length; i++) {',
    '        if (start >= hits[i] && start <= hits[i] + text.length) { occurrence = i; break; }',
    '      }',
    '    }',
    '    const r = range.getBoundingClientRect();',
    '    return { text: text, term: text, occurrence: occurrence, rect: { left: r.left, top: r.top, width: r.width, height: r.height } };',
    '  };',
    '',
    '  const itemsOf = (sel) => {',
    '    // 「了解」允许到 1000 字：短术语到整段摘录都能就地解释（段落由提示词放宽输出）',
    '    const understandable = sel.text.length <= ' + UNDERSTAND_SELECTION_MAX_CHARS + ';',
    '    // 插件 shortOnly 仍是「短词条」语义：≤40 字且无句读，不跟着选区长上限一起放宽',
    '    const shortConcept = sel.text.length <= 40 && !/[\\n。！？；]/.test(sel.text);',
    '    const out = [];',
    '    if (understandable) out.push({ action: "selection:learn", label: L.understand, icon: "understand" });',
    '    out.push({ action: "selection:note", label: L.note, icon: "note" });',
    '    out.push({ action: "selection:ask", label: L.ask, icon: "ask" });',
    '    out.push({ action: "selection:mark", label: L.mark, icon: "mark" });',
    '    // 插件贡献的项（工具栏 / 单词本这一类）：内置四项之后顺延，数字键一起往后排',
    '    for (const it of (window.__unyraSelItems || EXTRA)) {',
    '      if (it.shortOnly && !shortConcept) continue;',
    '      out.push({ action: it.action, label: it.label, icon: "custom", custom: it.icon || "" });',
    '    }',
    '    return out;',
    '  };',
    '',
    '  const pick = (it) => {',
    '    const rich = current;',
    '    if (!rich) return;',
    '    window.__unyraPickSel = { text: rich.text, term: rich.term, occurrence: rich.occurrence, at: Date.now() };',
    '    hide();',
    '    if (typeof window.__unyraMenuPick === "function") window.__unyraMenuPick(it.action);',
    '  };',
    '',
    '  const show = (sel) => {',
    '    hide();',
    '    current = sel;',
    '    const items = itemsOf(sel);',
    '    currentItems = items;',
    '    // 选区一变就报给宿主：插件订阅 page:selection 用（没人订阅时宿主直接丢掉）',
    '    if (typeof window.__unyraReportSelection === "function") {',
    '      try { window.__unyraReportSelection({ text: sel.text, term: sel.term, occurrence: sel.occurrence, rect: sel.rect, at: Date.now() }); } catch (e) {}',
    '    }',
    '    const box = document.createElement("div");',
    '    box.id = MENU_ID;',
    '    box.style.cssText = [',
    '      "position:fixed",',
    '      "z-index:2147483600",',
    '      "display:flex",',
    '      "flex-direction:row",',
    '      "align-items:stretch",',
    '      "gap:2px",',
    '      "padding:4px",',
    '      "border-radius:9px",',
    '      "border:1px solid rgba(31,27,23,0.16)",',
    '      "background:" + (dark ? "#26221e" : "#fffdf9"),',
    '      "box-shadow:0 10px 26px rgba(0,0,0,0.22)",',
    '      "font:11px/1.1 -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif",',
    '      "opacity:0",',
    '      "transform:translateY(4px)",',
    '      "transition:opacity 0.12s ease, transform 0.12s ease",',
    '    ].join(";");',
    '    items.forEach((it, i) => {',
    '      const b = document.createElement("button");',
    '      b.type = "button";',
    '      b.title = it.label + "（" + (i + 1) + "）";',
    '      b.style.cssText = [',
    '        "position:relative",',
    '        "appearance:none",',
    '        "border:0",',
    '        "display:flex",',
    '        "flex-direction:column",',
    '        "align-items:center",',
    '        "gap:3px",',
    '        "min-width:46px",',
    '        "padding:6px 7px 5px",',
    '        "border-radius:6px",',
    '        "background:transparent",',
    '        "color:" + (dark ? "#f3efe8" : "#1f1b17"),',
    '        "font:11px/1.1 inherit",',
    '        "cursor:pointer",',
    '      ].join(";");',
    '      b.innerHTML = it.custom || ICONS[it.icon] || "";',
    '      const label = document.createElement("span");',
    '      label.textContent = it.label;',
    '      b.appendChild(label);',
    '      // 数字键提示：右上角那枚小号数字，和键盘上的 1~4 对上',
    '      const num = document.createElement("span");',
    '      num.textContent = String(i + 1);',
    '      num.style.cssText = [',
    '        "position:absolute",',
    '        "top:1px",',
    '        "right:3px",',
    '        "font:9px/1 inherit",',
    '        "color:" + (dark ? "rgba(243,239,232,0.45)" : "rgba(31,27,23,0.35)"),',
    '      ].join(";");',
    '      b.appendChild(num);',
    '      b.onmouseenter = () => { b.style.background = "rgba(162,58,36,0.10)"; };',
    '      b.onmouseleave = () => { b.style.background = "transparent"; };',
    '      b.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };',
    '      b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); pick(it); };',
    '      box.appendChild(b);',
    '    });',
    '    document.documentElement.appendChild(box);',
    '    // 摆在选区正上方居中；上方放不下就翻到下方，左右夹进视口',
    '    const w = box.offsetWidth;',
    '    const h = box.offsetHeight;',
    '    const r = sel.rect;',
    '    let left = r.left + r.width / 2 - w / 2;',
    '    left = Math.min(Math.max(8, left), Math.max(8, window.innerWidth - w - 8));',
    '    let top = r.top - h - 8;',
    '    if (top < 8) top = Math.min(r.bottom + 8, window.innerHeight - h - 8);',
    '    box.style.left = left + "px";',
    '    box.style.top = Math.max(8, top) + "px";',
    '    requestAnimationFrame(() => { box.style.opacity = "1"; box.style.transform = "translateY(0)"; });',
    '  };',
    '',
    '  document.addEventListener("mouseup", (e) => {',
    '    if (e.button !== 0) return;',
    '    if (e.target && e.target.closest && e.target.closest("#" + MENU_ID)) return;',
    '    // 等浏览器把选区落定（拖选结束时 mouseup 先到）',
    '    setTimeout(() => {',
    '      const sel = window.getSelection();',
    '      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) { hide(); return; }',
    '      const range = sel.getRangeAt(0);',
    '      const measured = measure(range);',
    '      if (!measured) { hide(); return; }',
    '      show(measured);',
    '    }, 0);',
    '  }, true);',
    '  document.addEventListener("mousedown", (e) => {',
    '    if (e.target && e.target.closest && e.target.closest("#" + MENU_ID)) return;',
    '    hide();',
    '  }, true);',
    '  document.addEventListener("contextmenu", hide, true);',
    '  window.addEventListener("keydown", (e) => {',
    '    if (!document.getElementById(MENU_ID)) return;',
    '    if (e.key === "Escape") { e.preventDefault(); hide(); return; }',
    '    // 数字键直选：菜单开着时才拦，且只认 1..n；别抢页面自己的按键',
    '    if (!e.metaKey && !e.ctrlKey && !e.altKey && /^[1-9]$/.test(e.key)) {',
    '      const it = currentItems[Number(e.key) - 1];',
    '      if (!it) return;',
    '      e.preventDefault();',
    '      e.stopPropagation();',
    '      pick(it);',
    '    }',
    '  }, true);',
    '  window.addEventListener("scroll", hide, true);',
    '  window.addEventListener("resize", hide);',
    '})()',
  ].join('\n')
}

/**
 * 注入脚本：把这一批标注**直接画进网页 DOM**——在命中文字的文本节点上包一层
 * `span[data-unyra-mark]`，颜色 / 下划线都是这层 span 自己的样式。
 *
 * 为什么不再用「fixed 覆盖层」：覆盖层是按**当时**的 getClientRects 画的一堆绝对定位色块，
 * 页面一滚动色块就留在原地不动（用户看到的「像贴上去的、滚动不同步」就是它）。
 * 包 span 是让标注跟着文字本身走——文字去哪，底色就去哪，滚动、重排、缩放全都自动同步。
 * 文档页本来就是这套做法（见 lib/annotation/dom），网页这边现在与它对齐。
 *
 * 三种长相：
 * - 标记（note + 空 body）：马克笔底色；
 * - 注解（note + 有 body）：同底色，悬停出卡片看内容；
 * - 了解（understand）：淡底 + 2px 虚线（只给一条细线时几乎看不见，用户反馈过）。
 *
 * 重复调用幂等：开画之前先把自己上一轮包的 span 全部拆回纯文字（并合并相邻文本节点），
 * 再按最新一批标注重包，所以不会叠层、偏移也不会漂。
 */
export function buildPaintScript(annots: WebAnnotSpec[], opts: { dark?: boolean; owner?: string } = {}): string {
  const payload = JSON.stringify(annots)
  const dark = opts.dark === true
  const owner = opts.owner ?? 'builtin'
  return [
    '(() => {',
    TEXT_MAP_UTIL,
    FIND_UTIL,
    LOCATE_UTIL,
    '  const annots = ' + payload + ';',
    '  const dark = ' + (dark ? 'true' : 'false') + ';',
    '  const OWNER = ' + JSON.stringify(owner) + ';',
    '  const OWN_SEL = "span[data-unyra-mark][data-unyra-owner=\\"" + OWNER + "\\"]";',
    '',
    /*
     * 每一层（内置 / 每个插件）各占一个清理名额：重画前只拆自己上一轮包的那层 span，
     * 别人的原封不动——否则内置标注与插件标注会互相擦除，谁后画谁赢。
     */
    '  const offs = (window.__unyraMarksOff && typeof window.__unyraMarksOff === "object") ? window.__unyraMarksOff : {};',
    '  window.__unyraMarksOff = offs;',
    '  if (typeof offs[OWNER] === "function") { try { offs[OWNER](); } catch (e) {} }',
    '  delete offs[OWNER];',
    '',
    /** 拆掉自己上一轮包的 span：把子节点搬回父级、删掉壳、合并相邻文本 */
    '  const unwrapOwn = () => {',
    '    const spans = Array.prototype.slice.call(document.querySelectorAll(OWN_SEL));',
    '    for (const sp of spans) {',
    '      const parent = sp.parentNode;',
    '      if (!parent) continue;',
    '      while (sp.firstChild) parent.insertBefore(sp.firstChild, sp);',
    '      parent.removeChild(sp);',
    '      if (parent.normalize) parent.normalize();',
    '    }',
    '  };',
    '  unwrapOwn();',
    '  document.querySelectorAll("[data-unyra-card-owner=\\"" + OWNER + "\\"]").forEach((n) => n.remove());',
    '  if (!annots.length) { offs[OWNER] = () => {}; return; }',
    '',
    '  const tone = dark',
    '    ? { mark: "255,214,102", note: "122,190,255", understand: "138,226,168" }',
    '    : { mark: "255,208,64", note: "70,150,235", understand: "60,190,120" };',
    '  const kindOf = (a) => (a.kind === "understand" ? "understand" : (a.body && a.body.trim()) ? "note" : "mark");',
    '',
    /*
     * 说明卡片：悬停时才出现，移开 120ms 收起（鼠标从字上挪到卡片里不算离开）。
     * 卡片是 fixed 的，但每次显示都按 span 的**实时**位置摆，所以不存在「滚动后留在原地」。
     * 有按钮时卡片可点，没有按钮时纯展示、不吃指针。
     */
    '  const hud = document.createElement("div");',
    '  hud.setAttribute("data-unyra-card", "hover");',
    '  hud.setAttribute("data-unyra-card-owner", OWNER);',
    '  hud.style.cssText = [',
    '    "position:fixed",',
    '    "left:-9999px",',
    '    "top:-9999px",',
    '    "min-width:150px",',
    '    "max-width:340px",',
    '    "padding:9px 11px",',
    '    "background:" + (dark ? "#26221e" : "#fffdf9"),',
    '    "color:" + (dark ? "#f3efe8" : "#1f1b17"),',
    '    "border:1px solid transparent",',
    '    "border-radius:8px",',
    '    "box-shadow:0 12px 30px rgba(0,0,0,0.26)",',
    '    "font:12.5px/1.6 -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif",',
    '    "z-index:2147483647",',
    '    "pointer-events:none",',
    '    "white-space:pre-wrap",',
    '    "opacity:0",',
    '    "transform:translateY(4px) scale(0.985)",',
    '    "transition:opacity 0.16s ease, transform 0.16s ease",',
    '  ].join(";");',
    '  const hudHead = document.createElement("div");',
    '  hudHead.style.cssText = "font-size:11px;opacity:0.6;margin-bottom:4px";',
    '  const hudBody = document.createElement("div");',
    '  const hudActions = document.createElement("div");',
    '  hudActions.style.cssText = "display:flex;gap:6px;margin-top:8px";',
    '  hud.appendChild(hudHead);',
    '  hud.appendChild(hudBody);',
    '  hud.appendChild(hudActions);',
    '  document.documentElement.appendChild(hud);',
    '',
    '  let openKey = "";',
    '  let hideTimer = 0;',
    '  const keyOf = (a) => (a.id || a.term) + "#" + (a.occurrence || 0);',
    '  const cancelHide = () => { if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; } };',
    '  const show = (a, rect) => {',
    '    const k = kindOf(a);',
    '    const kk = keyOf(a);',
    '    if (openKey !== kk) {',
    '      const card = a.card || {};',
    '      hudHead.textContent = card.title || (k === "understand" ? "了解" : "注解");',
    '      hudBody.textContent = card.body || a.body || a.term;',
    '      hudActions.textContent = "";',
    '      const actions = card.actions || [];',
    '      hud.style.pointerEvents = actions.length ? "auto" : "none";',
    '      for (const act of actions) {',
    '        const b = document.createElement("button");',
    '        b.type = "button";',
    '        b.textContent = act.label;',
    '        b.style.cssText = [',
    '          "appearance:none",',
    '          "border:1px solid rgba(" + tone[k] + ",0.65)",',
    '          "background:transparent",',
    '          "color:inherit",',
    '          "font:11.5px/1 inherit",',
    '          "padding:4px 8px",',
    '          "border-radius:6px",',
    '          "cursor:pointer",',
    '        ].join(";");',
    '        b.onclick = (e) => {',
    '          e.preventDefault();',
    '          e.stopPropagation();',
    '          if (typeof window.__unyraMarkAction === "function") window.__unyraMarkAction(OWNER, a.id || "", act.id);',
    '        };',
    '        hudActions.appendChild(b);',
    '      }',
    '      hud.style.borderColor = "rgba(" + tone[k] + ",0.75)";',
    '    }',
    '    openKey = kk;',
    '    hud.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 360)) + "px";',
    '    hud.style.top = Math.min(rect.bottom + 8, window.innerHeight - 140) + "px";',
    '    hud.style.opacity = "1";',
    '    hud.style.transform = "translateY(0) scale(1)";',
    '  };',
    '  const hide = () => {',
    '    if (!openKey) return;',
    '    openKey = "";',
    '    hud.style.opacity = "0";',
    '    hud.style.transform = "translateY(4px) scale(0.985)";',
    '  };',
    '  const scheduleHide = () => {',
    '    if (!openKey || hideTimer) return;',
    '    hideTimer = setTimeout(() => { hideTimer = 0; hide(); }, 120);',
    '  };',
    '  hud.addEventListener("mouseenter", cancelHide);',
    '  hud.addEventListener("mouseleave", scheduleHide);',
    '',
    /* 不该往里插 span 的容器：输入框、脚本样式、可编辑区（改了会坏页面自己的状态）。
       已经包过的 span 只跳过**自己这一层**：内置与插件可能标同一处，允许嵌套，
       否则后画的那层会因为上一层挡住了文本而画不出来。 */
    '  const SKIP = "input,textarea,select,script,style,noscript,option,[contenteditable=\\"true\\"]," + OWN_SEL;',
    '  const canWrap = (node) => {',
    '    const p = node.parentElement;',
    '    if (!p) return false;',
    '    return !(p.closest && p.closest(SKIP));',
    '  };',
    '',
    '  const decoOf = (k) => (k === "understand"',
    '    ? "background:rgba(" + tone[k] + ",0.18);border-bottom:2px dashed rgba(" + tone[k] + ",0.95)"',
    '    : "background:rgba(" + tone[k] + ",0.30);border-bottom:2px solid rgba(" + tone[k] + ",0.85)");',
    '',
    /* 把 [start,end) 按文本节点一段段包起来（跨段、跨元素都能标全） */
    '  const wrapOne = (a, k) => {',
    '    let made = 0;',
    '    for (let guard = 0; guard < 400; guard++) {',
    '      const map = unyraTextMap();',
    '      const span = unyraLocate(map.full, a.term, a.occurrence || 0);',
    '      if (!span) break;',
    '      let hit = null;',
    '      let hs = 0;',
    '      let he = 0;',
    '      for (const n of map.nodes) {',
    '        if (n.end <= span.start) continue;',
    '        if (n.start >= span.end) break;',
    '        const s0 = Math.max(span.start, n.start) - n.start;',
    '        const e0 = Math.min(span.end, n.end) - n.start;',
    '        if (e0 > s0 && canWrap(n.node)) { hit = n.node; hs = s0; he = e0; break; }',
    '      }',
    '      if (!hit) break;',
    '      const r = document.createRange();',
    '      r.setStart(hit, hs);',
    '      r.setEnd(hit, he);',
    '      const el = document.createElement("span");',
    '      el.setAttribute("data-unyra-mark", k);',
    '      el.setAttribute("data-unyra-owner", OWNER);',
    '      el.setAttribute("data-unyra-term", a.term);',
    '      if (a.id) el.setAttribute("data-unyra-mark-id", a.id);',
    '      if (a.body) el.setAttribute("data-unyra-body", a.body);',
    '      el.style.cssText = decoOf(k) + ";border-radius:2px;box-decoration-break:clone;-webkit-box-decoration-break:clone";',
    '      try { r.surroundContents(el); } catch (e) { break; }',
    '      made++;',
    '      const hasCard = !!(a.body || (a.card && (a.card.title || a.card.body || (a.card.actions || []).length)));',
    '      if (hasCard) {',
    '        el.addEventListener("mouseenter", () => { cancelHide(); show(a, el.getBoundingClientRect()); });',
    '        el.addEventListener("mousemove", () => { if (openKey === keyOf(a)) show(a, el.getBoundingClientRect()); });',
    '        el.addEventListener("mouseleave", scheduleHide);',
    '      }',
    '    }',
    '    return made;',
    '  };',
    '',
    '  for (const a of annots) {',
    '    if (!a.term) continue;',
    '    wrapOne(a, kindOf(a));',
    '  }',
    '',
    '  offs[OWNER] = () => {',
    '    unwrapOwn();',
    '    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }',
    '    if (hud.parentNode) hud.parentNode.removeChild(hud);',
    '  };',
    '})()',
  ].join('\n')
}

/** 跳到某条标注并闪一下（单词本 / 注解列表点条目时用） */
export function buildRevealScript(annot: WebAnnotSpec): string {
  return [
    '(() => {',
    TEXT_MAP_UTIL,
    FIND_UTIL,
    LOCATE_UTIL,
    RANGE_UTIL,
    '  const { nodes, full } = unyraTextMap();',
    '  const span = unyraLocate(full, ' + JSON.stringify(annot.term) + ', ' + (annot.occurrence ?? 0) + ');',
    '  if (!span) return false;',
    '  const r = unyraRange(nodes, span);',
    '  if (!r) return false;',
    /*
     * 标了的话优先闪那几层 span[data-unyra-mark] 本身：它跟着文字走，滚动/重排都不会错位。
     * 没标（例如刚划完还没重画）才退回一块临时色块。
     */
    '  const hit = Array.prototype.slice.call(document.querySelectorAll("span[data-unyra-mark]")).filter((el) => {',
    '    try { return r.intersectsNode(el); } catch (e) { return false; }',
    '  });',
    '  if (hit.length) {',
    '    hit[0].scrollIntoView({ block: "center", behavior: "smooth" });',
    '    for (const el of hit) {',
    '      el.style.transition = "outline-color .45s";',
    '      el.style.outline = "2px solid rgba(255,170,0,0.95)";',
    '      el.style.outlineOffset = "1px";',
    '    }',
    '    setTimeout(() => { for (const el of hit) el.style.outlineColor = "transparent"; }, 900);',
    '    setTimeout(() => { for (const el of hit) { el.style.outline = ""; el.style.outlineOffset = ""; } }, 1400);',
    '    return true;',
    '  }',
    '  const rect = r.getBoundingClientRect();',
    '  window.scrollBy({ top: rect.top - window.innerHeight / 2, behavior: "smooth" });',
    '  const flash = document.createElement("div");',
    '  flash.style.cssText = [',
    '    "position:fixed",',
    '    "left:" + rect.left + "px",',
    '    "top:" + rect.top + "px",',
    '    "width:" + rect.width + "px",',
    '    "height:" + rect.height + "px",',
    '    "background:rgba(255,208,64,0.6)",',
    '    "box-shadow:0 0 0 4px rgba(255,208,64,0.4)",',
    '    "z-index:2147483647",',
    '    "pointer-events:none",',
    '    "transition:opacity 0.6s",',
    '  ].join(";");',
    '  document.documentElement.appendChild(flash);',
    '  setTimeout(() => { flash.style.opacity = "0"; }, 700);',
    '  setTimeout(() => flash.remove(), 1500);',
    '  return true;',
    '})()',
  ].join('\n')
}

/**
 * 把外来数据整理成 `WebAnnotSpec[]`：网页卡的标注可能来自磁盘或分享来的拓扑图，一律当不可信输入。
 * 与文档页同口径——`kind` 缺省视为 understand；空 term 丢弃。
 */
export function sanitizeWebAnnots(raw: unknown): WebAnnotSpec[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: WebAnnotSpec[] = []
  for (const item of raw) {
    if (out.length >= 2000) break
    if (!item || typeof item !== 'object') continue
    const a = item as Record<string, unknown>
    const term = typeof a.term === 'string' ? a.term.trim() : ''
    if (!term) continue
    const body = typeof a.body === 'string' ? a.body : ''
    const kind: WebAnnotKind = a.kind === 'note' ? 'note' : 'understand'
    if (kind === 'understand' && !body.trim()) continue
    const occ = typeof a.occurrence === 'number' && Number.isInteger(a.occurrence) && a.occurrence > 0 ? a.occurrence : undefined
    out.push({ term, body, kind, ...(occ ? { occurrence: occ } : {}) })
  }
  return out.length ? out : undefined
}
