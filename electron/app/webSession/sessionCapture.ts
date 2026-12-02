/**
 * 后台网页抓图（web:capture）：给「没有显示在屏幕上」的 guest 截图。
 *
 * 问题：智能体浏览器（src/learn/web/agentBrowser）的会话常驻全局 host，
 * 没被「网页」页展示时元素是 `visibility:hidden` 且被移到屏幕外——Chromium
 * 对这种页面不产帧，渲染层的 `webview.capturePage()` 只会回一张空图，
 * 于是 `api.browser.screenshot` 在后台会话上等于失效。
 *
 * 做法：主进程走 CDP 的 `Page.captureScreenshot`（fromSurface:true，会强制
 * 渲染一帧，不依赖元素在不在可视区），整视口抓回来之后按矩形自己裁——
 * 不用 CDP 的 clip 是因为它的坐标系（页面坐标 / 视口坐标）在不同版本上口径不一，
 * 主进程裁更好控制。CDP 通道不可用（比如这个页签开着开发者工具）时，
 * 退回 `capturePage`：那是前台页面的正常路径。
 *
 * 与 sessionCdp 的分工：调试通道的挂载、超时、占用让位都在那里，这里只管截图。
 */
import { ipcMain, nativeImage, type NativeImage, type WebContents } from 'electron'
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
 * 整视口截一张，再按 CSS 像素矩形裁；返回 null 表示这一路拿不到图。
 *
 * 缩放系数：CDP 给的是**设备像素**，传入的矩形是 CSS 像素（与
 * getBoundingClientRect 同标度）。视口宽度从 Page.getLayoutMetrics 取，
 * 图宽 / 视口宽就是系数；取不到就按 1 处理（隐藏页面通常是 1）。
 */
async function captureViaCdp(wc: WebContents, rect?: WebCaptureRect): Promise<NativeImage | null> {
  const dbg = ensureDebugger(wc)
  // Page 域没开会话也能拍，但显式 enable 一次能避免首帧拿到空白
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
  // 越界会让 crop 抛错：先夹进图里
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
  ipcMain.handle('web:capture', async (_e, wcId: unknown, rect: unknown): Promise<WebCaptureResult> => {
    if (typeof wcId !== 'number' || !Number.isInteger(wcId) || wcId <= 0) {
      return { ok: false, error: '网页进程 id 不合法' }
    }
    const wc = guestOf(wcId)
    if (!wc) return { ok: false, error: '这一页签的网页已经不在了' }
    const r = isRect(rect) ? rect : undefined

    // 先走 CDP：后台页面只有这一条能保证有帧
    try {
      const img = await captureViaCdp(wc, r)
      if (img && !img.isEmpty()) return okResult(img)
    } catch {
      /* 调试通道被占（开着开发者工具）或页面没响应：交给下面的可见态兜底 */
    }

    try {
      const img = await wc.capturePage(r)
      if (!img.isEmpty()) return okResult(img)
    } catch {
      /* 页面已销毁：落到统一的失败文案 */
    }

    return {
      ok: false,
      error: '这张网页抓不到画面：页面没有渲染帧（在后台的会话请稍后重试，或先把「网页」页打开看它一眼）',
    }
  })
}
