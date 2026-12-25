/**
 * Background web capture (web:capture): screenshot a guest that is "not on screen".
 *
 * Problem: agent browser tabs and ordinary web tabs share the document area; with the side panel
 * collapsed / in top-bar mode the whole layer is hidden via `visibility:hidden`. Chromium produces
 * no frames for such a page, and the renderer's `webview.capturePage()` returns only an empty image,
 * so `api.browser.screenshot` is effectively broken on non-visible tabs.
 *
 * Approach: the main process uses CDP `Page.captureScreenshot` (fromSurface:true, which forces a
 * frame regardless of whether elements are in the visible area), captures the whole viewport, and
 * crops to the rectangle itself. CDP's clip is not used because its coordinate system (page vs
 * viewport coordinates) varies across versions; cropping in the main process is easier to control.
 * When the CDP channel is unavailable (e.g. devtools open on this tab), fall back to `capturePage`,
 * the normal path for foreground pages.
 *
 * Split with sessionCdp: debug-channel attach, timeout, and occupancy yielding live there; this file
 * only handles the screenshot.
 */
import { rpcMain } from '../../rpc/main'
import { nativeImage, type NativeImage, type WebContents } from 'electron'
import type { WebCaptureRect, WebCaptureResult } from '../../../shared/ipc'
import { cdp, ensureDebugger, guestOf } from './sessionCdp'

function isRect(v: unknown): v is WebCaptureRect {
  const r = v as Partial<WebCaptureRect> | null
  return (
    !!r &&
    typeof r.x === 'number' &&
    typeof r.y === 'number' &&
    typeof r.width === 'number' &&
    typeof r.height === 'number' &&
    Number.isFinite(r.x + r.y + r.width + r.height) &&
    r.width > 0 &&
    r.height > 0
  )
}

/**
 * Capture the whole viewport, then crop to a CSS-pixel rectangle; null means this path could not get
 * an image.
 *
 * Scale factor: CDP returns **device pixels**, while the passed rectangle is in CSS pixels (same
 * scale as getBoundingClientRect). Viewport width comes from Page.getLayoutMetrics; image width /
 * viewport width is the factor. If unavailable, treat it as 1 (hidden pages are usually 1).
 */
async function captureViaCdp(wc: WebContents, rect?: WebCaptureRect): Promise<NativeImage | null> {
  const dbg = ensureDebugger(wc)
  // The Page domain can capture without an open session, but an explicit enable once avoids a blank first frame
  await cdp(dbg, 'Page.enable').catch(() => {})
  const shot = await cdp<{ data?: string }>(dbg, 'Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
  })
  if (!shot?.data) return null
  const full = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
  if (full.isEmpty()) return null
  if (!rect) return full

  const size = full.getSize()
  let cssWidth = 0
  try {
    const metrics = await cdp<{ cssLayoutViewport?: { clientWidth?: number }; cssVisualViewport?: { clientWidth?: number } }>(
      dbg,
      'Page.getLayoutMetrics',
    )
    cssWidth = metrics.cssLayoutViewport?.clientWidth ?? metrics.cssVisualViewport?.clientWidth ?? 0
  } catch {
    cssWidth = 0
  }
  const scale = cssWidth > 0 ? size.width / cssWidth : 1
  const crop = {
    x: Math.max(0, Math.round(rect.x * scale)),
    y: Math.max(0, Math.round(rect.y * scale)),
    width: Math.max(1, Math.round(rect.width * scale)),
    height: Math.max(1, Math.round(rect.height * scale)),
  }
  // Out-of-bounds would make crop throw: clamp into the image first
  crop.width = Math.min(crop.width, Math.max(1, size.width - crop.x))
  crop.height = Math.min(crop.height, Math.max(1, size.height - crop.y))
  try {
    return full.crop(crop)
  } catch {
    return full
  }
}

function okResult(img: NativeImage): WebCaptureResult {
  const size = img.getSize()
  return { ok: true, dataUrl: img.toDataURL(), width: size.width, height: size.height }
}

export function registerCaptureIpc(): void {
  rpcMain.handle('web:capture', async (_e, wcId: unknown, rect: unknown): Promise<WebCaptureResult> => {
    if (typeof wcId !== 'number' || !Number.isInteger(wcId) || wcId <= 0) {
      return { ok: false, error: 'Invalid page process id' }
    }
    const wc = guestOf(wcId)
    if (!wc) return { ok: false, error: 'The web page for this tab is no longer available' }
    const r = isRect(rect) ? rect : undefined

    // CDP first: it is the only path that guarantees a frame for background pages
    try {
      const img = await captureViaCdp(wc, r)
      if (img && !img.isEmpty()) return okResult(img)
    } catch {
      /* Debug channel occupied (devtools open) or page unresponsive: hand off to the visible-state fallback below */
    }

    try {
      const img = await wc.capturePage(r)
      if (!img.isEmpty()) return okResult(img)
    } catch {
      /* Page destroyed: fall through to the shared failure message */
    }

    return {
      ok: false,
      error: 'No frame could be captured for this page: it has not rendered a frame yet (retry shortly, or switch to the agent tab and open the side panel to take a look)',
    }
  })
}
