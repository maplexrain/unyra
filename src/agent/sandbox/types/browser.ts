/**
 * What this file owns: the sandbox type contract's **browser (agent browser)** group — tab
 * snapshots, page reads, DOM interactions and screenshots, each method's args/returns, plus the
 * host implementation BrowserOps (see learn/web/browserOps).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are unchanged
 * and everything is re-exported verbatim through the src/agent/sandbox/types.ts facade, so
 * callers keep their import paths.
 */

/** Element of browser.tabs: a snapshot of one live browser tab (an ordinary user tab or an agent-scoped tab) */
export interface BrowserTabInfo {
  tabId: string
  url: string
  title: string
  active: boolean
  /** Id of the document group the tab belongs to (an agent tab also really lives in some grid cell) */
  group: string
  /** Source marker: file node / user-opened / the agent's own browser tab */
  source?: 'fileNode' | 'user' | 'agent'
  /** Scope id when source=agent (agent id) */
  agentId?: string
  fileNodeId?: string
  fileNodeTitle?: string
  goalId?: string
  /** State field of the old backend session; no longer produced after the document tab model lands as a tab */
  phase?: string
  control?: 'agent' | 'user' | 'paused'
  currentAction?: string
}

export type BrowserTarget = number | string

export interface BrowserIndexOpts {
  focus?: BrowserTarget
  target?: BrowserTarget
  maxDepth?: number
  collapse?: boolean
  full?: boolean
  expand?: number[]
}

export interface BrowserIndexResult {
  text: string
  count: number
  title: string
  url: string
  lines?: string[]
  error?: string
}

export interface BrowserTextOpts {
  maxChars?: number
  offset?: number
}

export interface BrowserTextResult {
  ok: boolean
  id: BrowserTarget
  text: string
  totalChars: number
  offset?: number
  hasMore?: boolean
  nextOffset?: number
  error?: string
}

export interface BrowserInspectOpts {
  nth?: number
}

export interface BrowserInspectResult {
  ok: boolean
  id: BrowserTarget
  matchCount?: number
  tag: string
  resolvedTag?: string
  idAttr?: string
  className?: string
  text?: string
  value?: string
  placeholder?: string
  href?: string
  checked?: boolean
  disabled?: boolean
  visible?: boolean
  warning?: string
  isEditable?: boolean
  rect?: { x: number; y: number; width: number; height: number }
  error?: string
}

export interface BrowserClickOpts {
  waitAfterMs?: number
}

export interface BrowserClickResult {
  ok: boolean
  tag?: string
  resolvedTag?: string
  visible?: boolean
  warning?: string
  openedTabId?: string
  navigated?: boolean
  error?: string
}

export interface BrowserFillOpts {
  clear?: boolean
  pressEnter?: boolean
}

export interface BrowserFillResult {
  ok: boolean
  tag?: string
  resolvedTag?: string
  resolvedType?: string
  wrote?: number
  readback?: string
  hint?: string
  error?: string
}

export interface BrowserTypeOpts {
  delayMs?: number
}

export interface BrowserTypeResult {
  ok: boolean
  tag?: string
  resolvedTag?: string
  typedChars?: number
  error?: string
}

export interface BrowserPressResult {
  ok: boolean
  key?: string
  dispatched?: boolean
  warning?: string
  error?: string
}

export interface BrowserScrollOpts {
  to?: 'top' | 'bottom'
  by?: number
  target?: BrowserTarget
}

export interface BrowserScrollResult {
  ok: boolean
  scrollY?: number
  scrollHeight?: number
  atBottom?: boolean
  containerScrollY?: number
  containerScrollHeight?: number
  containerAtBottom?: boolean
  documentScrollY?: number
  documentScrollHeight?: number
  documentAtBottom?: boolean
  error?: string
}

export interface BrowserQueryItem {
  id: number
  tag: string
  cls?: string
  idAttr?: string
  text: string
  href?: string
  value?: string
  placeholder?: string
  visible: boolean
  isEditable: boolean
  rect: { x: number; y: number; width: number; height: number }
}

export interface BrowserQueryOpts {
  limit?: number
}

export interface BrowserQueryResult {
  ok: boolean
  selector: string
  count: number
  matches: BrowserQueryItem[]
  error?: string
}

export interface BrowserWaitForOpts {
  timeoutMs?: number
  timeout?: number
  visible?: boolean
}

export interface BrowserWaitForResult {
  ok: boolean
  elapsedMs: number
  id?: number
  tag?: string
  visible?: boolean
  error?: string
}

export interface BrowserToImageOpts {
  /** Whether to auto-isolate/hide floating overlays, sticky headers, and modals covering the target element (default true) */
  isolate?: boolean
  /** Whether to capture the full height of long content (e.g. an overlong article auto-scrolled in segments and seamlessly stitched into a long image, default true) */
  full?: boolean
  /** Surrounding whitespace margin for the screenshot (pixels, default 0) */
  padding?: number
  /** Max total height cap for the stitched long image (default 16000px, preventing infinite-scroll pages from blowing up memory) */
  maxHeight?: number
  /** Image save name (default 'DOM element screenshot' or the element description) */
  name?: string
  /** Export format (default 'png') */
  format?: 'png' | 'jpeg'
  /** JPEG quality (1-100, only applies when format is jpeg) */
  quality?: number
}

export interface BrowserToImageResult {
  ok: boolean
  url?: string
  uuid?: string
  path?: string
  width?: number
  height?: number
  tag?: string
  selector?: string
  slices?: number
  error?: string
  hint?: string
}

export interface BrowserScreenshotOpts {
  /** Optional: specify the target DOM element to capture (ID or selector); if given, auto-handle as a long image from that DOM element */
  target?: BrowserTarget
  /** Whether to isolate occluders (only applies when target is specified, default true) */
  isolate?: boolean
  /** Whether to capture the element's full height (default true) */
  full?: boolean
  /** Surrounding whitespace margin (pixels, default 0) */
  padding?: number
  /** Max total height cap for the stitched long image (default 16000px) */
  maxHeight?: number
  /** Custom name */
  name?: string
  path?: string
}

export interface BrowserScreenshotResult {
  ok: boolean
  path?: string
  url?: string
  uuid?: string
  width?: number
  height?: number
  error?: string
}

export interface BrowserToMarkdownOpts {
  /** Optional: write the converted Markdown directly to a given file (e.g. '@files/article.md' or an external absolute path); the receipt returns only char and line counts, keeping large text from flooding context */
  saveTo?: string
  maxChars?: number
}

export interface BrowserToMarkdownResult {
  ok: boolean
  markdown?: string
  chars?: number
  lines?: number
  saved?: boolean
  path?: string
  rel?: string
  diagnostics?: {
    images: number
    headings: number
    paragraphs: number
    codeBlocks: number
  }
  note?: string
  error?: string
}

/**
 * Ask the person to do something in a live page (login, captcha, payment confirmation, a step only
 * a human can do).
 *
 * Does **not** block: the request is posted under the page and the receipt comes back right away.
 * The runtime then parks itself at the next hop boundary (nothing in flight is cut off) and stays
 * parked until the person presses Continue or sends a message.
 */
export interface BrowserHandoffOpts {
  /** Target tab; the agent's preferred tab when omitted */
  tabId?: string
  /** Very short label shown above the description (one line) */
  title: string
  /** What the user should do, step by step */
  description: string
}

export interface BrowserHandoffResult {
  ok: boolean
  tabId?: string
  /** The request is on screen; the run pauses before its next step and resumes on Continue */
  waiting?: boolean
  /** Handed back to the model as the tool receipt */
  note?: string
  error?: string
}

export interface BrowserEvalOpts {
  /** Optional: write the code execution result directly to a given file (e.g. '@files/result.json'); the receipt returns only char and line counts, keeping large text from flooding context */
  saveTo?: string
}

export interface BrowserEvalResult {
  ok: boolean
  result?: unknown
  saved?: boolean
  path?: string
  rel?: string
  chars?: number
  lines?: number
  note?: string
  error?: string
}

/**
 * Host implementation of the agent browser (browser.*) (see learn/web/browserOps).
 * In agent mode it manages **web tabs in this agent's scope within the document-area tab bar**:
 * shares TabRef / WebView with user web tabs, isolated only by owner + agentId;
 * covers lifecycle (open / tabs / activate / close) and basic read-write
 * (index / text / inspect / click / fill / type / press / scroll / query / waitFor / screenshot / eval).
 */
export interface BrowserOps {
  /** Open one web tab in this agent's scope (a bare keyword is used as the search term); returns tabId, docked in the side panel or landed silently */
  open(url: string): Promise<{ tabId: string; sessionId?: string; url: string; note?: string }>
  /** Live tabs (envelope { tabs } — same interface shape across the group, do not return a bare array) */
  tabs(): { tabs: BrowserTabInfo[] }
  /** Mark one tab in this scope as the active tab; does not change the document area's current active tab */
  activate(tabId: string): { ok: true }
  /** Close tabs in this agent's scope (no confirm prompt); an array closes in batch; never close a user web tab */
  close(tabId: string | string[]): Promise<{ ok: true }>
  /**
   * Post a request for the person to act on a live page. Returns immediately; the run pauses at the
   * next hop boundary and resumes when they press Continue or send a message.
   */
  handoff(opts: BrowserHandoffOpts): Promise<BrowserHandoffResult>
  /** Get the compressed semantic outline of the current page (with [id] numbering and Shadow DOM piercing) */
  index(tabId?: string, opts?: BrowserIndexOpts): Promise<BrowserIndexResult>
  /** Read collapsed body or a given node's text in depth (supports long text in segments) */
  text(tabId: string | undefined, target: BrowserTarget, opts?: BrowserTextOpts): Promise<BrowserTextResult>
  /** Probe a given node's detailed attributes (tag, value, placeholder, href, checked, rect, etc.; supports nth selectors) */
  inspect(tabId: string | undefined, target: BrowserTarget, opts?: BrowserInspectOpts): Promise<BrowserInspectResult>
  /** Auto-scroll into view and smart-click a given node */
  click(tabId: string | undefined, target: BrowserTarget, opts?: BrowserClickOpts): Promise<BrowserClickResult>
  /** Smart text input (supports controlled components, native components, and rich text boxes; self-checking readback prevents false positives) */
  fill(tabId: string | undefined, target: BrowserTarget, text: string, opts?: BrowserFillOpts): Promise<BrowserFillResult>
  /** Per-character key simulation and IME input emulation (a robust input channel tailored for Bilibili, Zhihu, and other Shadow DOM complex rich text boxes) */
  type(tabId: string | undefined, target: BrowserTarget, text: string, opts?: BrowserTypeOpts): Promise<BrowserTypeResult>
  /** Simulate a keyboard key (Enter, Escape, Tab, ArrowDown, etc.) */
  press(tabId: string | undefined, key: string, target?: BrowserTarget): Promise<BrowserPressResult>
  /** Scroll the page or a given local container */
  scroll(tabId?: string, opts?: BrowserScrollOpts): Promise<BrowserScrollResult>
  /** Retrieve a selector across the whole Shadow DOM and return matching candidates (each with [id], text, href, rect, visible, etc.) */
  query(tabId: string | undefined, selector: string, opts?: BrowserQueryOpts): Promise<BrowserQueryResult>
  /** Smart-wait for a selector node or given text to appear (solves the blind hard-wait problem with async loading) */
  waitFor(tabId: string | undefined, targetOrText: string, opts?: BrowserWaitForOpts): Promise<BrowserWaitForResult>
  /** Capture the current web view and save it to the static asset library, returning the image's moji:static access address */
  screenshot(tabId?: string, opts?: BrowserScreenshotOpts): Promise<BrowserScreenshotResult>
  /** Convert a given DOM element (ID or selector, Shadow DOM piercing) to an image saved in the asset library; auto-removes occluding layers, supports seamless long-image stitching for overlong articles */
  toImage(tabId: string | undefined, target: BrowserTarget, opts?: BrowserToImageOpts): Promise<BrowserToImageResult>
  /** Alias: elementImage / elementScreenshot supported in sync */
  elementImage?: (tabId: string | undefined, target: BrowserTarget, opts?: BrowserToImageOpts) => Promise<BrowserToImageResult>
  elementScreenshot?: (tabId: string | undefined, target: BrowserTarget, opts?: BrowserToImageOpts) => Promise<BrowserToImageResult>
  /** Safely execute controlled code in the visitor page context and return JSON (read-only/enumeration/inspection ultimate fallback weapon) */
  /** Convert a given DOM element (ID or selector, Shadow DOM piercing) to Markdown text, preserving images, formulas, tables, and layout as much as possible; supports saveTo for disk write */
  toMarkdown(tabId?: string, target?: BrowserTarget, opts?: BrowserToMarkdownOpts): Promise<BrowserToMarkdownResult>
  eval(tabId: string | undefined, code: string, opts?: BrowserEvalOpts): Promise<BrowserEvalResult>
}

