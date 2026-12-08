/**
 * 网页页内标注：与**文档页同一套口径**（见 learn/types 的 Annotation 与 lib/annotation）。
 *
 * 口径照抄的部分（不要另发明一套）：
 * - 一条标注 = `{ term, body, kind: 'understand' | 'note', style?, occurrence?, thread? }`；
 *   `thread` 只属于「了解」的多轮追问，网页层只负责把它原样存回节点，不画进 guest 页面；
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
import { FIND_UTIL, TEXT_MAP_UTIL } from './webMarkText'
import { ANNOT_TIP } from './annotationTipDefs'
import { FOLLOW_UP_DOTS, FOLLOW_UP_PATH, sanitizeFollowUpThread, type FollowUpTurn } from './understandFollowUp'

// 划词菜单拆在 webSelectionMenu：注入别人的页面，和「画标注」是两条独立脚本
export { buildSelectionWatcherScript } from './webSelectionMenu'

/** 标注种类：与 learn/types 的 AnnotationKind 同值（understand=了解，note=注解/标记） */
export type WebAnnotKind = 'understand' | 'note'

/** 网页文字锚点：页面文字流的绝对偏移；与文档页的 doc anchor 分开，坐标系不同 */
export interface WebTextAnchor {
  type: 'web'
  start: number
  end: number
  quote: string
  prefix?: string
  suffix?: string
}

/** 一条标注在网页上需要的全部信息（Annotation 结构上兼容，渲染层直接传过来即可） */
export interface WebAnnotSpec {
  term: string
  body: string
  kind: WebAnnotKind
  /** 第几次出现（从 0 起）；anchor 缺失时兼容旧数据 */
  occurrence?: number
  /** 精确区间；有它就不再只按 term + occurrence 猜 */
  anchor?: WebTextAnchor
  /**
   * 谁画的这一层：内置标注是 `builtin`（省略即它），插件是 `plugin:<uuid>`。
   * 多源共存的关键——每层只拆自己上一轮包的 span，不会把别人的擦掉。
   */
  owner?: string
  /** 插件侧的标注 id：卡片上的按钮被点时原样带回去 */
  id?: string
  /** 卡片形态：标题 / 按钮（内置注解用动作「修改」，插件可带更多） */
  card?: WebMarkCardSpec
}

/** 悬停卡片上的一个按钮 */
export interface WebMarkCardAction {
  id: string
  label: string
  /** 图标后跟的短文案（例如「2 条追问」）；省略则只显示图标 */
  text?: string
}

export interface WebMarkCardSpec {
  title?: string
  body?: string
  actions?: WebMarkCardAction[]
}

/**
 * 网页卡持久化用的标注：比 WebAnnotSpec 多一份追问记录。
 *
 * 只给 `webKindSpec.toData` / 磁盘校验用；`paintMarks` 与 guest 注入只接受
 * WebAnnotSpec，不要把这个类型直接传给插件页面，避免把对话内容带进别人的网页。
 */
export interface WebAnnotRecord extends WebAnnotSpec {
  thread?: FollowUpTurn[]
}

/**
 * 网页 HUD 的配色。它画在 guest 页面里，拿不到宿主的 CSS 变量，
 * 必须由渲染层把当前主题算成实际颜色再随脚本送进来。
 * `mark / note / understand` 用 `r,g,b` 三元组，方便继续拼 `rgba(...)`；
 * 其余是可直接写进 style 的颜色字符串。
 */
export interface WebMarkTheme {
  card: string
  ink: string
  soft: string
  line: string
  /** 主题印章色：划词菜单的保存按钮等强调动作使用 */
  accent: string
  mark: string
  note: string
  understand: string
}

/** 三个内置动作（与文档页划词菜单的三项一一对应） */
export type WebAnnotAction = 'understand' | 'note' | 'mark'

export const WEB_ANNOT_ACTIONS: WebAnnotAction[] = ['understand', 'note', 'mark']

/** 主进程 → 渲染层：网页里点了某一项 */
export interface WebSelectionPayload {
  wcId: number
  /** 内置三项是 WebAnnotAction；插件贡献的菜单项是 `plugin:<uuid>:<id>`（原样带回） */
  action: string
  /** 选区文字（原样） */
  text: string
  /** 词条（按选区重新取的，跨元素时与 text 不同） */
  term: string
  /** 这是词条在页面里第几次出现（从 0 起） */
  occurrence: number
  /** 划词菜单里就地写下的注解内容；旧菜单不带这个字段 */
  body?: string
  /** 选区在页面文本里的绝对区间（左闭右开） */
  start?: number
  end?: number
}

/** 划词菜单里由插件贡献的一项 */
export interface SelectionMenuExtra {
  /** 完整动作名：`plugin:<uuid>:<id>`，点中后原样回传 */
  action: string
  label: string
  /** 内联 SVG 字符串（与内置三项同一套尺寸口径）；省略则只显示文字 */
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
  /** 页面文字流里的绝对区间（左闭右开）；旧页面脚本可能没有 */
  start?: number
  end?: number
  /** 选区的视口矩形（guest 坐标系，渲染层加上 webview 元素偏移才是窗口坐标） */
  rect: { left: number; top: number; width: number; height: number }
}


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

/** 划词菜单的文案（与文档页三项同名） */
export interface SelectionMenuLabels {
  understand: string
  note: string
  mark: string
}

/**
 * 悬停卡片末尾的小图标按钮。
 * 和划词菜单一样必须内联：这段代码住在别人的页面里，拿不到 React 图标，也不该加载外链。
 * 图只画形，动作名只进 title / aria-label，卡片里不再出现文字按钮。
 */
const MARK_HUD_ICONS: Record<string, string> = {
  edit: '<svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.3 2.9l2.2 2.2L6 13.6l-3 .8.8-3z"/><path d="M10.9 4.3l2.2 2.2"/></svg>',
  followup:
    '<svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" aria-hidden="true">' +
    `<path d="${FOLLOW_UP_PATH}"/>` +
    FOLLOW_UP_DOTS.map(
      ([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r=".95" fill="currentColor" stroke="none"/>`,
    ).join('') +
    '</svg>',
  more: '<svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 9h.01M9 9h.01M14 9h.01"/></svg>',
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
export function buildPaintScript(
  annots: WebAnnotSpec[],
  opts: { dark?: boolean; owner?: string; theme?: WebMarkTheme } = {},
): string {
  const payload = JSON.stringify(annots)
  const dark = opts.dark === true
  const owner = opts.owner ?? 'builtin'
  const theme: WebMarkTheme =
    opts.theme ??
    (dark
      ? {
          card: '#26221e',
          ink: '#f3efe8',
          soft: '#b9b0a3',
          line: '#4a433b',
          accent: '#c4553c',
          mark: '255,214,102',
          note: '122,190,255',
          understand: '138,226,168',
        }
      : {
          card: '#fffdf9',
          ink: '#1f1b17',
          soft: '#6e665b',
          line: '#d0c6b1',
          accent: '#a23a24',
          mark: '255,208,64',
          note: '70,150,235',
          understand: '60,190,120',
        })
  return [
    '(() => {',
    TEXT_MAP_UTIL,
    FIND_UTIL,
    LOCATE_UTIL,
    '  const annots = ' + payload + ';',
    '  const OWNER = ' + JSON.stringify(owner) + ';',
    '  const TIP = ' + JSON.stringify(ANNOT_TIP) + ';',
    '  const HUD_ICONS = ' + JSON.stringify(MARK_HUD_ICONS) + ';',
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
    '  const tone = ' + JSON.stringify({ mark: theme.mark, note: theme.note, understand: theme.understand }) + ';',
    '  const cardColor = ' + JSON.stringify(theme.card) + ';',
    '  const inkColor = ' + JSON.stringify(theme.ink) + ';',
    '  const lineColor = ' + JSON.stringify(theme.line) + ';',
    '  const accentColor = ' + JSON.stringify(theme.accent) + ';',
    '  const kindOf = (a) => (a.kind === "understand" ? "understand" : (a.body && a.body.trim()) ? "note" : "mark");',
    '',
    /*
     * 说明卡片：悬停时才出现，移开 320ms 收起（鼠标从字上挪到卡片里不算离开）。
     * 卡片是 fixed 的，但每次显示都按 span 的**实时**位置摆，所以不存在「滚动后留在原地」。
     * 卡片本身可停留、按钮可点；配色由宿主把当前主题算好送进来。
     */
    '  const hud = document.createElement("div");',
    '  hud.setAttribute("data-unyra-card", "hover");',
    '  hud.setAttribute("data-unyra-card-owner", OWNER);',
    '  hud.style.cssText = [',
    '    "position:fixed",',
    '    "left:-9999px",',
    '    "top:-9999px",',
    '    "width:max-content",',
    '    "max-width:" + TIP.understandWidth + "px",',
    '    "padding:" + TIP.paddingY + "px " + TIP.paddingX + "px",',
    '    "background:" + cardColor,',
    '    "color:" + inkColor,',
    '    "border:1px solid " + lineColor,',
    '    "border-radius:" + TIP.radius + "px",',
    '    "box-shadow:" + TIP.shadow,',
    '    "font:" + TIP.fontSize + "px/" + TIP.lineHeight + " -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif",',
    '    "z-index:2147483647",',
    '    "pointer-events:none",',
    '    "white-space:pre-wrap",',
    '    "overflow-wrap:anywhere",',
    '    "opacity:0",',
    '    "transform:translateY(4px) scale(0.985)",',
    '    "transition:opacity 0.16s ease, transform 0.16s ease",',
    '  ].join(";");',
    '  const hudBody = document.createElement("div");',
    '  hudBody.style.cssText = "min-width:0";',
    '  hud.appendChild(hudBody);',
    '  const hudArrow = document.createElement("span");',
    '  hudArrow.setAttribute("aria-hidden", "true");',
    '  hudArrow.style.cssText = [',
    '    "position:absolute",',
    '    "left:50%",',
    '    "bottom:-" + TIP.arrowInset + "px",',
    '    "width:" + TIP.arrowSize + "px",',
    '    "height:" + TIP.arrowSize + "px",',
    '    "background:" + cardColor,',
    '    "border-left:1px solid " + lineColor,',
    '    "border-top:1px solid " + lineColor,',
    '    "transform:translateX(-50%) rotate(225deg)",',
    '    "pointer-events:none",',
    '  ].join(";");',
    '  hud.appendChild(hudArrow);',
    '  document.documentElement.appendChild(hud);',
    '',
    '  let openKey = "";',
    '  let hideTimer = 0;',
    '  const keyOf = (a) => a.id || ((a.term || "") + "#" + (a.occurrence || 0));',
    '  const cancelHide = () => { if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; } };',
    '  const show = (a, rect) => {',
    '    const k = kindOf(a);',
    '    const kk = keyOf(a);',
    '    if (openKey !== kk) {',
    '      const card = a.card || {};',
    '      const isNote = k === "note";',
    '      hud.setAttribute("data-kind", k);',
    '      hud.style.maxWidth = isNote ? "min(" + TIP.noteWidth + "px,calc(100vw - 16px))" : "min(" + TIP.understandWidth + "px,calc(100vw - 16px))";',
    '      hud.style.padding = isNote ? "0" : TIP.paddingY + "px " + TIP.paddingX + "px";',
    '      hud.style.overflow = "visible";',
    '      hud.style.borderColor = k === "note" ? "rgba(" + tone.note + ",0.55)" : k === "understand" ? "rgba(" + tone.understand + ",0.45)" : lineColor;',
    '      hudArrow.style.borderColor = hud.style.borderColor;',
    '      hudBody.textContent = card.body || a.body || a.term;',
    '      hudBody.style.color = inkColor;',
    '      hudBody.style.padding = isNote ? TIP.bodyPaddingY + "px " + TIP.bodyPaddingX + "px" : "0";',
    '      hudBody.style.borderRadius = isNote ? TIP.noteBodyRadius + "px" : "0";',
    '      hudBody.style.maxHeight = isNote ? TIP.maxHeightVh + "vh" : "";',
    '      hudBody.style.overflowY = isNote ? "auto" : "";',
    '      const actions = card.actions || [];',
    '      hud.style.pointerEvents = actions.length ? "auto" : "none";',
    '      if (actions.length) {',
    '        const acts = document.createElement("span");',
    '        acts.style.cssText = "display:inline-flex;align-items:center;gap:2px;margin-left:6px;vertical-align:-4px";',
    '        for (const act of actions) {',
    '          const b = document.createElement("button");',
    '          b.type = "button";',
    '          b.title = act.label;',
    '          b.setAttribute("aria-label", act.label);',
    '          const actTone = act.id === "delete" ? "229,72,77" : tone[k];',
    '          b.style.cssText = [',
    '            "appearance:none",',
    '            "display:inline-flex",',
    '            "width:" + (act.text ? "auto" : "19px"),',
    '            "height:19px",',
    '            "align-items:center",',
    '            "justify-content:center",',
    '            "gap:" + (act.text ? "3px" : "0"),',
    '            "padding:" + (act.text ? "0 5px 0 2px" : "0"),',
    '            "border:0",',
    '            "border-radius:4px",',
    '            "background:transparent",',
    '            "color:rgba(" + actTone + ",0.68)",',
    '            "cursor:pointer",',
    '            "font:9.5px/1 -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif",',
    '            "white-space:nowrap",',
    '            "transition:background 0.12s ease,color 0.12s ease",',
    '          ].join(";");',
    '          b.innerHTML = (HUD_ICONS[act.id] || HUD_ICONS.more) + (act.text ? "<span>" + act.text + "</span>" : "");',
    '          b.onmouseenter = () => { b.style.background = "rgba(" + actTone + ",0.13)"; b.style.color = "rgba(" + actTone + ",1)"; };',
    '          b.onmouseleave = () => { b.style.background = "transparent"; b.style.color = "rgba(" + actTone + ",0.68)"; };',
    '          b.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };',
    '          b.onclick = (e) => {',
    '            e.preventDefault();',
    '            e.stopPropagation();',
    '            if (typeof window.__unyraMarkAction === "function") window.__unyraMarkAction(OWNER, a.id || a.term || "", act.id);',
    '            hide();',
    '          };',
    '          acts.appendChild(b);',
    '        }',
    '        hudBody.appendChild(acts);',
    '      }',
    '    }',
    '    openKey = kk;',
    '    const hw = hud.offsetWidth;',
    '    const hh = hud.offsetHeight;',
    '    const cx = rect.left + rect.width / 2;',
    '    const left = Math.max(TIP.viewportMargin, Math.min(cx - hw / 2, window.innerWidth - hw - TIP.viewportMargin));',
    '    let top = rect.top - hh - TIP.gap;',
    '    let side = "top";',
    '    if (top < TIP.viewportMargin) { top = rect.bottom + TIP.gap; side = "bottom"; }',
    '    hud.style.left = left + "px";',
    '    hud.style.top = top + "px";',
    '    hud.setAttribute("data-side", side);',
    '    hudArrow.style.left = Math.max(TIP.arrowMinInset, Math.min(cx - left, hw - TIP.arrowMinInset)) + "px";',
    '    hudArrow.style.bottom = side === "top" ? "-" + TIP.arrowInset + "px" : "auto";',
    '    hudArrow.style.top = side === "bottom" ? "-" + TIP.arrowInset + "px" : "auto";',
    '    hudArrow.style.transform = "translateX(-50%) rotate(" + (side === "top" ? "225" : "45") + "deg)";',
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
    '    hideTimer = setTimeout(() => { hideTimer = 0; hide(); }, 320);',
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
    '      const exact = (() => {',
    '        const an = a.anchor;',
    '        if (!an || !Number.isFinite(an.start) || !Number.isFinite(an.end)) return null;',
    '        if (an.start < 0 || an.end <= an.start || an.end > map.full.length) return null;',
    '        const got = map.full.slice(an.start, an.end).replace(/\\s+/g, " ").trim();',
    '        const want = String(an.quote || a.term || "").replace(/\\s+/g, " ").trim();',
    '        if (got && want && got !== want) return null;',
    '        return { start: an.start, end: an.end };',
    '      })();',
    '      const span = exact || unyraLocate(map.full, a.term, a.occurrence || 0);',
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
    '  const anchor = ' + JSON.stringify(annot.anchor ?? null) + ';',
    '  const exact = (() => {',
    '    if (!anchor || !Number.isFinite(anchor.start) || !Number.isFinite(anchor.end)) return null;',
    '    if (anchor.start < 0 || anchor.end <= anchor.start || anchor.end > full.length) return null;',
    '    const got = full.slice(anchor.start, anchor.end).replace(/\\s+/g, " ").trim();',
    '    const want = String(anchor.quote || "").replace(/\\s+/g, " ").trim();',
    '    if (got && want && got !== want) return null;',
    '    return { start: anchor.start, end: anchor.end };',
    '  })();',
    '  const span = exact || unyraLocate(full, ' + JSON.stringify(annot.term) + ', ' + (annot.occurrence ?? 0) + ');',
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
 * 把外来数据整理成 `WebAnnotRecord[]`：网页卡的标注可能来自磁盘或分享来的拓扑图，一律当不可信输入。
 * 与文档页同口径——`kind` 缺省视为 understand；空 term 丢弃。
 */
export function sanitizeWebAnnots(raw: unknown): WebAnnotRecord[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: WebAnnotRecord[] = []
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
    const id = typeof a.id === 'string' && a.id.trim() ? a.id : undefined
    const anchor = sanitizeWebAnchor(a.anchor, term)
    const thread = sanitizeFollowUpThread(a.thread)
    out.push({
      ...(id ? { id } : {}),
      term,
      body,
      kind,
      ...(occ ? { occurrence: occ } : {}),
      ...(anchor ? { anchor } : {}),
      ...(thread ? { thread } : {}),
    })
  }
  return out.length ? out : undefined
}

/** 只收连续的、坐标合法的网页锚点；旧数据没有 anchor 就继续用 occurrence */
function sanitizeWebAnchor(raw: unknown, term: string): WebTextAnchor | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const a = raw as Record<string, unknown>
  if (a.type !== 'web') return undefined
  const start = typeof a.start === 'number' && Number.isFinite(a.start) ? a.start : NaN
  const end = typeof a.end === 'number' && Number.isFinite(a.end) ? a.end : NaN
  if (!(start >= 0 && end > start)) return undefined
  const quote = typeof a.quote === 'string' && a.quote.trim() ? a.quote.trim() : term
  return {
    type: 'web',
    start: Math.floor(start),
    end: Math.floor(end),
    quote,
    ...(typeof a.prefix === 'string' && a.prefix ? { prefix: a.prefix } : {}),
    ...(typeof a.suffix === 'string' && a.suffix ? { suffix: a.suffix } : {}),
  }
}
