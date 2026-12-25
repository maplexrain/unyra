/**
 * In-page web annotations: the same convention as the **document page** (see Annotation in
 * learn/types and lib/annotation).
 *
 * The copied-over conventions (don't invent a second scheme):
 * - One annotation = `{ term, body, kind: 'understand' | 'note', style?, occurrence?, thread? }`;
 *   `thread` belongs only to the "understand" multi-turn follow-up; the web layer only stores it
 *   back on the node as-is and doesn't draw it into the guest page.
 *   A "marker" isn't a third kind: it's the entry with `kind:'note'` and an empty `body` (the
 *   document page stores it the same way; see NodeNote's runAction — marking the spot again
 *   removes it, hence "unmarking").
 * - "Which occurrence" uses `occurrence` (starting at 0), not DOM position: a web refresh yields
 *   a brand-new DOM, and only "which text + which occurrence" survives — the exact same
 *   situation as after the document body re-renders.
 * - Drawing **does not change the web DOM**: a web page belongs to someone else, so wrapping text in
 *   spans can break its layout / typography (e.g. a flex heading treats every child as a flex item).
 *   Marks are painted as Ranges in the CSS Custom Highlight API (`CSS.highlights` + `::highlight`)
 *   and hover/click hit-testing uses those Ranges' client rects — no nodes inserted or moved.
 *   Semantics (which text, which occurrence, which style) match the document page.
 *
 * This file is plain strings / pure functions; it doesn't touch electron or React, so tests can
 * run directly.
 */
import { FIND_UTIL, TEXT_MAP_UTIL } from './webMarkText'
import { ANNOT_TIP } from './annotationTipDefs'
import { FOLLOW_UP_DOTS, FOLLOW_UP_PATH, sanitizeFollowUpThread, type FollowUpTurn } from './understandFollowUp'
import { HIGHLIGHT_COLORS, highlightBackgroundCss, normalizeHighlightColor, type HighlightColorKey } from './annotationHighlights'

// The selection menu lives in webSelectionMenu: a separate script injected into the other page, independent of "drawing annotations"
export { buildSelectionWatcherScript } from './webSelectionMenu'

/** Annotation kind: same values as AnnotationKind in learn/types (understand=understand, note=note/marker) */
export type WebAnnotKind = 'understand' | 'note'

/** Web text anchor: absolute offsets into the page text stream; separate from the doc page's doc anchor, different coordinate system */
export interface WebTextAnchor {
  type: 'web'
  start: number
  end: number
  quote: string
  prefix?: string
  suffix?: string
}

/** Everything one annotation needs on the web (structurally compatible with Annotation; the render layer can pass it through directly) */
export interface WebAnnotSpec {
  term: string
  body: string
  kind: WebAnnotKind
  /** Which occurrence (starting at 0); compat for old data without an anchor */
  occurrence?: number
  /** Precise range; when present, don't guess by term + occurrence alone */
  anchor?: WebTextAnchor
  /**
   * Who drew this layer: built-in annotations are `builtin` (the default when omitted); plugins
   * are `plugin:<uuid>`.
   * Key to multi-source coexistence — each layer owns its own CSS highlight entries / style and
   * pointer listeners, never erasing someone else's.
   */
  owner?: string
  /** Explicit selection-mark color; omitted = follow app theme */
  highlight?: HighlightColorKey
  /** Plugin-side annotation id: carried back as-is when the card button is clicked */
  id?: string
  /** Card shape: title / actions (built-in notes use the "edit" action; plugins may add more) */
  card?: WebMarkCardSpec
}

/** One button on the hover card */
export interface WebMarkCardAction {
  id: string
  label: string
  /** Short caption after the icon (e.g. "2 follow-ups"); icon-only when omitted */
  text?: string
}

export interface WebMarkCardSpec {
  title?: string
  body?: string
  actions?: WebMarkCardAction[]
}

/**
 * Annotation persisted in the web card: one follow-up record more than WebAnnotSpec.
 *
 * Only for `webKindSpec.toData` / disk validation; `paintMarks` and guest injection accept
 * WebAnnotSpec only. Don't pass this type straight to the plugin page, to avoid leaking chat
 * content into someone else's web page.
 */
export interface WebAnnotRecord extends WebAnnotSpec {
  thread?: FollowUpTurn[]
  style?: { highlight?: HighlightColorKey }
}

/**
 * Web HUD colors. It is painted inside the guest page and can't read the host's CSS variables,
 * so the render layer must resolve the current theme to actual colors and send them in with the
 * script.
 * `mark / note / understand` use `r,g,b` triples for easy `rgba(...)` composition; the rest
 * are color strings writable directly into style.
 */
export interface WebMarkTheme {
  card: string
  ink: string
  soft: string
  line: string
  /** Theme accent color: emphasis actions such as the save button in the selection menu */
  accent: string
  mark: string
  note: string
  understand: string
}

/** Three built-in actions (one-to-one with the three items in the document page selection menu) */
export type WebAnnotAction = 'understand' | 'note' | 'mark'

export const WEB_ANNOT_ACTIONS: WebAnnotAction[] = ['understand', 'note', 'mark']

/** Main process → render layer: an item was clicked on the web page */
export interface WebSelectionPayload {
  wcId: number
  /** The three built-in items are WebAnnotAction; plugin-contributed menu items are `plugin:<uuid>:<id>` (carried back as-is) */
  action: string
  /** Selection text (as-is) */
  text: string
  /** Term (re-derived from the selection; differs from text when spanning elements) */
  term: string
  /** Which occurrence of the term in the page (starting at 0) */
  occurrence: number
  /** Note content written inline in the selection menu; old menus don't carry this field */
  body?: string
  /** Absolute range of the selection in the page text (half-open) */
  start?: number
  end?: number
}

/** One item contributed by a plugin to the selection menu */
export interface SelectionMenuExtra {
  /** Full action name: `plugin:<uuid>:<id>`, echoed back as-is on click */
  action: string
  label: string
  /** Inline SVG string (same size convention as the three built-in items); text-only when omitted */
  icon?: string
  /**
   * Shown only under these conditions: short terms (≤40 chars, no sentence punctuation).
   * Default false = shown for any selection. The reverse "sentences only" has no real use case
   * yet; add it when needed.
   */
  shortOnly?: boolean
}

/** Main process → render layer: selection changed (for plugins subscribing to page:selection; dropped if not subscribed) */
export interface PageSelectionPayload {
  wcId: number
  text: string
  term: string
  occurrence: number
  /** Selection rectangle in the guest viewport; the render layer adds the webview offset to get window coordinates */
  rect: { left: number; top: number; width: number; height: number }
}

/** Main process → render layer: a button on a plugin annotation card was clicked */
export interface PageMarkActionPayload {
  wcId: number
  owner: string
  markId: string
  actionId: string
}

/** Main process → render layer: a guest mark was hovered; rect is in guest viewport coordinates */
export interface PageMarkHoverPayload {
  wcId: number
  owner: string
  markId: string
  rect: { left: number; top: number; width: number; height: number }
}

/** Main process → render layer: pointer left a guest mark */
export interface PageMarkLeavePayload {
  wcId: number
  owner: string
  markId: string
}

/** Guest selection snapshot for host-rendered browse-layer menus (rect in guest viewport coordinates) */
export interface WebBrowseSelection {
  text: string
  term: string
  occurrence: number
  start?: number
  end?: number
  rect: { left: number; top: number; width: number; height: number }
}

/** Main process → render layer: guest selection appeared / changed / cleared */
export interface PageBrowseSelectionPayload {
  wcId: number
  selection: WebBrowseSelection | null
}

/** One selected text + its position in the page text */
export interface WebSelection {
  text: string
  term: string
  occurrence: number
  /** Absolute range in the page text stream (half-open); may be absent in old page scripts */
  start?: number
  end?: number
  /** Selection viewport rectangle (guest coordinate system; render layer adds the webview element offset for window coordinates) */
  rect: { left: number; top: number; width: number; height: number }
}


/** Restore an offset range in the flattened text back into a DOM Range */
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

/** Locate a text segment by term + occurrence; fall back to the last occurrence when occurrence is out of bounds */
const LOCATE_UTIL = `
  const unyraLocate = (full, term, occurrence) => {
    const hits = unyraFindAll(full, term);
    if (!hits.length) return null;
    const i = Math.min(Math.max(0, occurrence || 0), hits.length - 1);
    return { start: hits[i], end: hits[i] + term.length };
  };
`

/**
 * Get the current selection. The returned script is an **expression**: its result is
 * `WebSelection | null`.
 *
 * Takes only "term + occurrence + rectangle", matching the document page selection convention
 * (text flattened to one line, trimmed); no markdown source mapping — the web page has no
 * source to map against.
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
    '  // Absolute start of the selection in the flattened text: when a word repeats, this identifies which occurrence is selected',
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

/** Selection menu labels: understand / note / marker, the three items */
export interface SelectionMenuLabels {
  mark: string
  /** Label when the selection already has a marker */
  markMarked?: string
  /** Understand: marker + AI gloss */
  understand?: string
  /** Note: marker + open gloss management */
  note?: string
}

/**
 * Small icon buttons at the end of the hover card.
 * Like the selection menu, they must be inline: this code lives in someone else's page, with no
 * React icons available, and no external assets should be loaded. The icon draws the shape
 * only; the action name goes into title / aria-label, and no text button appears in the card.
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
 * Injection script: paint this batch of annotations via the CSS Custom Highlight API.
 * Each annotation becomes a DOM Range registered in `CSS.highlights`; colors come from a generated
 * `::highlight(...)` stylesheet. Unlike wrapping nodes in spans, this never changes the page DOM —
 * it follows scrolling/reflow/zoom without forcing extra flex/grid items or inheriting the page's
 * `span` CSS rules. Hover is resolved by hit-testing the stored Ranges' client rects (so it needs
 * no DOM element either); a point hit-test helper is exposed for the selection watcher.
 *
 * Three appearances (kindOf):
 * - Marker (kind note + empty body): highlighter background;
 * - Note (kind note + body): same background; hover shows the card with the content;
 * - Understand: lighter background (0.12 alpha).
 *
 * Repeated calls are idempotent: the previous layer for this owner is disposed first (its
 * `CSS.highlights` entries, style element and pointer listeners are removed), then the latest
 * batch is painted, so no layers stack and other owners stay untouched.
 */
export function buildPaintScript(
  annots: WebAnnotSpec[],
  opts: {
    dark?: boolean
    owner?: string
    theme?: WebMarkTheme
    /**
     * Guest surfaces whose host renders the shared GlossPanel (super-doc): skip the in-guest
     * hover card and relay marker hover/leave + rect to the host through `__unyraMarkHover` /
     * `__unyraMarkLeave` instead, so the tip is the exact same component as every other tab.
     */
    externalHover?: boolean
  } = {},
): string {
  const payload = JSON.stringify(annots)
  const dark = opts.dark === true
  const owner = opts.owner ?? 'builtin'
  const externalHover = opts.externalHover === true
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
    RANGE_UTIL,
    '  const annots = ' + payload + ';',
    '  const OWNER = ' + JSON.stringify(owner) + ';',
    '  const EXTERNAL_HOVER = ' + JSON.stringify(externalHover) + ';',
    '  const TIP = ' + JSON.stringify(ANNOT_TIP) + ';',
    '  const HUD_ICONS = ' + JSON.stringify(MARK_HUD_ICONS) + ';',
    '  const HL_BG = ' + JSON.stringify(Object.fromEntries(HIGHLIGHT_COLORS.flatMap((d) => {
      const bg = highlightBackgroundCss(d.key)
      return bg ? [[d.key, bg]] : []
    }))) + ';',
    '  const OWN_SEL = "span[data-unyra-mark][data-unyra-owner=\\"" + OWNER + "\\"]";',
    '',
    /*
     * Each layer (built-in / each plugin) gets one cleanup slot: before repainting, only unwrap
     * the span layer this own layer wrapped last round, leaving others untouched — otherwise
     * built-in and plugin annotations erase each other, and whoever draws last wins.
     */
    '  const offs = (window.__unyraMarksOff && typeof window.__unyraMarksOff === "object") ? window.__unyraMarksOff : {};',
    '  window.__unyraMarksOff = offs;',
    '  if (typeof offs[OWNER] === "function") { try { offs[OWNER](); } catch (e) {} }',
    '  delete offs[OWNER];',
    '',
    /** Unwrap the spans this own layer wrapped last round: move child nodes back to the parent, delete the shell, merge adjacent text */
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
     * Note card: appears only on hover, collapses 320ms after moving away (moving the mouse from
     * the text into the card doesn't count as leaving). The card is fixed, but it is repositioned
     * at the span's **live** position each time it shows, so there's no "left behind after
     * scrolling". The card itself can be hovered and buttons clicked; colors are resolved by the
     * host and sent in.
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
    '  if (!EXTERNAL_HOVER) document.documentElement.appendChild(hud);',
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
    /*
     * Paint marks with the CSS Custom Highlight API instead of wrapping text nodes in spans.
     * Wrapping mutates the page DOM: inside flex/grid containers (e.g. a heading laid out as
     * `display:flex; flex-direction:column`) every wrapper becomes its own flex item, splitting
     * one line into stacked rows and shrinking the container; site rules like `h1 span { ... }`
     * also restyle the mark. Ranges in CSS.highlights paint exact text fragments without altering
     * layout, typography, or page scripts. Pointer interactions are resolved by hit-testing the
     * stored Ranges' client rects, so no DOM element is needed for hover/click either.
     */
    '  const { nodes, full } = unyraTextMap();',
    '  const entries = [];',
    '  for (const a of annots) {',
    '    if (!a.term) continue;',
    '    const exact = (() => {',
    '      const an = a.anchor;',
    '      if (!an || !Number.isFinite(an.start) || !Number.isFinite(an.end)) return null;',
    '      if (an.start < 0 || an.end <= an.start || an.end > full.length) return null;',
    '      const got = full.slice(an.start, an.end).replace(/\\s+/g, " ").trim();',
    '      const want = String(an.quote || a.term || "").replace(/\\s+/g, " ").trim();',
    '      if (got && want && got !== want) return null;',
    '      return { start: an.start, end: an.end };',
    '    })();',
    '    const span = exact || unyraLocate(full, a.term, a.occurrence || 0);',
    '    if (!span) continue;',
    '    const range = unyraRange(nodes, span);',
    '    if (!range) continue;',
    '    const k = kindOf(a);',
    '    const hasCard = !!(a.body || (a.card && (a.card.title || a.card.body || (a.card.actions || []).length)));',
    '    const hl = (typeof a.highlight === "string" && HL_BG[a.highlight]) ? a.highlight : "";',
    '    entries.push({ a: a, k: k, key: keyOf(a), range: range, hasCard: hasCard, hl: hl });',
    '  }',
    '',
    '  const hlRegistry = (typeof CSS !== "undefined" && CSS && CSS.highlights && typeof Highlight === "function") ? CSS.highlights : null;',
    '  const hlState = (window.__unyraHlLayers && typeof window.__unyraHlLayers === "object") ? window.__unyraHlLayers : { seq: 0, layerIds: {}, owners: {} };',
    '  window.__unyraHlLayers = hlState;',
    '  if (!hlState.seq) hlState.seq = 0;',
    '  if (!hlState.layerIds || typeof hlState.layerIds !== "object") hlState.layerIds = {};',
    '  if (!hlState.owners || typeof hlState.owners !== "object") hlState.owners = {};',
    '  const hlId = hlState.layerIds[OWNER] || (hlState.layerIds[OWNER] = "u" + (++hlState.seq));',
    '  const byKind = {};',
    '  for (const e of entries) {',
    '    const gid = e.k + "-" + (e.hl || "theme");',
    '    e.gid = gid;',
    '    (byKind[gid] || (byKind[gid] = [])).push(e.range);',
    '  }',
    '  const hlNames = [];',
    '  const hlNameOf = (gid) => "unyra-" + hlId + "-" + (gid.endsWith("-theme") ? gid.slice(0, -6) : gid);',
    '  if (hlRegistry) {',
    '    for (const gid in byKind) {',
    '      const name = hlNameOf(gid);',
    '      const hl = new Highlight();',
    '      for (const r of byKind[gid]) hl.add(r);',
    '      try { hlRegistry.set(name, hl); } catch (e) {}',
    '      hlNames.push(name);',
    '    }',
    '  }',
    '  const hlStyle = document.createElement("style");',
    '  hlStyle.setAttribute("data-unyra-hl-style", OWNER);',
    '  hlStyle.textContent = Object.keys(byKind).map((gid) => {',
    '    const k = gid.split("-")[0];',
    '    const hl = gid.slice(k.length + 1);',
    '    const bg = (hl !== "theme" && HL_BG[hl]) ? HL_BG[hl] : "rgba(" + tone[k] + (k === "understand" ? ",0.12)" : ",0.20)");',
    '    return "::highlight(" + hlNameOf(gid) + "){background-color:" + bg + ";}";',
    '  }).join("\\n");',
    '  if (hlStyle.textContent) (document.head || document.documentElement).appendChild(hlStyle);',
    '',
    /* Hit-test highlighted text by geometry: a mark is hit when the pointer is inside one of its Range client rects */
    '  const hitAt = (x, y) => {',
    '    for (let i = entries.length - 1; i >= 0; i--) {',
    '      const e = entries[i];',
    '      let rects;',
    '      try { rects = e.range.getClientRects(); } catch (err) { continue; }',
    '      for (let j = 0; j < rects.length; j++) {',
    '        const r = rects[j];',
    '        if (!r || r.width <= 0 || r.height <= 0) continue;',
    '        if (x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height) {',
    '          return { e: e, rect: { left: r.left, top: r.top, width: r.width, height: r.height } };',
    '        }',
    '      }',
    '    }',
    '    return null;',
    '  };',
    '',
    '  const hidOf = (a) => a.id || a.term || "";',
    '  const sendHover = (e, rect) => {',
    '    if (EXTERNAL_HOVER) {',
    '      if (typeof window.__unyraMarkHover === "function") window.__unyraMarkHover(OWNER, hidOf(e.a), rect);',
    '    } else if (e.hasCard) {',
    '      cancelHide();',
    '      show(e.a, rect);',
    '    }',
    '  };',
    '  const fireLeave = (e) => {',
    '    if (EXTERNAL_HOVER) {',
    '      if (typeof window.__unyraMarkLeave === "function") window.__unyraMarkLeave(OWNER, hidOf(e.a));',
    '    } else if (e.hasCard) {',
    '      scheduleHide();',
    '    }',
    '  };',
    '  let hoverEntry = null;',
    '  const leaveHover = () => {',
    '    if (!hoverEntry) return;',
    '    const prev = hoverEntry;',
    '    hoverEntry = null;',
    '    fireLeave(prev);',
    '  };',
    '  const onPointerMove = (ev) => {',
    '    if (!EXTERNAL_HOVER && hud.parentNode && ev.target && hud.contains && hud.contains(ev.target)) return;',
    '    const hit = hitAt(ev.clientX, ev.clientY);',
    '    if (!hit) { leaveHover(); return; }',
    '    if (hoverEntry !== hit.e) {',
    '      if (hoverEntry) fireLeave(hoverEntry);',
    '      hoverEntry = hit.e;',
    '    }',
    '    sendHover(hit.e, hit.rect);',
    '  };',
    '  const onPointerLeaveWindow = () => { leaveHover(); };',
    '  document.addEventListener("mousemove", onPointerMove, true);',
    '  document.documentElement.addEventListener("mouseleave", onPointerLeaveWindow);',
    '  window.addEventListener("blur", onPointerLeaveWindow);',
    '',
    /* Point hit-test registry for the selection watcher's "clicked a mark → keep tip" check */
    '  const hitLayers = (window.__unyraLayerHits && typeof window.__unyraLayerHits === "object") ? window.__unyraLayerHits : {};',
    '  window.__unyraLayerHits = hitLayers;',
    '  hitLayers[OWNER] = (x, y) => !!hitAt(x, y);',
    '  if (typeof window.__unyraMarkAtPoint !== "function") {',
    '    window.__unyraMarkAtPoint = (x, y) => {',
    '      const layers = window.__unyraLayerHits || {};',
    '      for (const k in layers) { try { if (layers[k] && layers[k](x, y)) return true; } catch (e) {} }',
    '      return false;',
    '    };',
    '  }',
    '',
    '  offs[OWNER] = () => {',
    '    document.removeEventListener("mousemove", onPointerMove, true);',
    '    document.documentElement.removeEventListener("mouseleave", onPointerLeaveWindow);',
    '    window.removeEventListener("blur", onPointerLeaveWindow);',
    '    if (hlRegistry) { for (const name of hlNames) { try { hlRegistry.delete(name); } catch (e) {} } }',
    '    if (hlStyle.parentNode) hlStyle.parentNode.removeChild(hlStyle);',
    '    if (hitLayers[OWNER]) delete hitLayers[OWNER];',
    '    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }',
    '    if (hud.parentNode) hud.parentNode.removeChild(hud);',
    '    unwrapOwn();',
    '  };',
    '})()',
  ].join('\n')
}

/** Jump to one annotation and flash it (used when clicking an entry in the word book / note list) */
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
    /* Highlights do not create an element to outline, so scroll to the Range and flash a temporary color block */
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
 * Turn incoming data into `WebAnnotRecord[]`: web-card annotations may come from disk or a
 * shared topology graph, and are all treated as untrusted input.
 * Same convention as the document page — `kind` defaults to understand; an empty term is dropped.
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
    const rawStyle = a.style && typeof a.style === 'object' ? (a.style as Record<string, unknown>) : undefined
    const highlight = normalizeHighlightColor(rawStyle?.highlight) ?? normalizeHighlightColor(a.highlight)
    out.push({
      ...(id ? { id } : {}),
      term,
      body,
      kind,
      ...(occ ? { occurrence: occ } : {}),
      ...(anchor ? { anchor } : {}),
      ...(thread ? { thread } : {}),
      ...(highlight ? { highlight, style: { highlight } } : {}),
    })
  }
  return out.length ? out : undefined
}

/** Keep only contiguous, coordinate-valid web anchors; old data without an anchor keeps using occurrence */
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
