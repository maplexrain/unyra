/**
 * This file owns the IPC contract for the **embedded browser (webview tabs)** channel group:
 * page snapshots, element targeting, DOM action receipts, full-page HTML, translate commands
 * and fast-translate results.
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and every symbol is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

/* ---------- Embedded browser (webview tabs) ---------- */

/** One interactive element in a page snapshot (an item of the browser.snapshot list).
 *  Used by: electron/app/webSession.ts (accessibility tree conversion, see shared/axTree.ts),
 *  preload's browser.snapshot, and src/learn/web/browserOps in the renderer. */
export interface WebSnapshotElement {
  /** Index, restarted at 1 on every snapshot; click / type targets can name it as { ref } */
  ref: number
  /** Accessibility role: button / link / textbox / heading … */
  role: string
  /** Accessible name (button label, link text, input label …) */
  name: string
  /** Current value of an input (text fields only) */
  value?: string
}

/** browser.snapshot result: the element list, or a plain-language error. Used by: see above. */
export type WebSnapshotResult =
  | { elements: WebSnapshotElement[]; truncated?: boolean }
  | { error: string }

/** browser.point result: the page scrolled to the target and highlighted it, or a plain-language error. Used by: see above. */
export type WebPointResult = { ok: true } | { error: string }

/** browser.dom result: receipt of a controlled DOM action (result is that action's own payload),
 *  or a plain-language error. Used by: see above. */
export type WebDomOpResult = { ok: true; result?: unknown } | { error: string }

/** First step of browser.read: the full-page HTML the main process pulled from the live DOM
 *  (the renderer converts it through the same markdown pipeline as webFetch).
 *  Used by: web:readHtml in electron/app/webSession.ts; src/learn/web/browserOps and
 *  src/learn/webDocs (livePageForAgent) in the renderer. */
export type WebReadHtmlResult = { html: string; url: string; title: string } | { error: string }

export type TranslationEngine = 'fast' | 'ai'

/** Payload of an embedded-browser translate command. Used by: electron/app/webSession.ts ↔ WebTabLayer in the renderer */
export interface WebTranslatePayload {
  wcId: number
  mode: 'selection' | 'page' | 'toggle' | 'clear'
  engine?: TranslationEngine
  text?: string
  x?: number
  y?: number
}

/** Result of a single or batched fast-translate request */
export type WebFastTranslateResult =
  | { ok: true; text: string; source?: string }
  | { ok: false; error: string }


/* ---------- Background capture (CDP screenshot in the main process) ---------- */

/**
 * Capture rectangle: CSS pixels relative to the **page viewport** (same scale as getBoundingClientRect).
 * Used by: the screenshot fallback in src/learn/web/browserOps.ts and electron/app/webSession/sessionCapture.
 */
export interface WebCaptureRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Capture a page image by webContents id (web:capture).
 *
 * Why it exists: when a `<webview>` is hidden by CSS or moved out of the viewport, Chromium emits
 * no frames for it and `webview.capturePage()` returns an empty image — an agent tab parked behind
 * the side panel cannot be captured either. The main process instead uses CDP's
 * Page.captureScreenshot (which forces a frame) and crops the rectangle itself.
 *
 * Used by: electron/app/webSession/sessionCapture.ts ↔ the captureTarget fallback in
 * src/learn/web/browserOps.ts.
 */
export type WebCaptureResult =
  | { ok: true; dataUrl: string; width: number; height: number }
  | { ok: false; error: string }
