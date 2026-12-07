/**
 * 网页卡的两张「活的图」：页面截图与站点 logo。
 *
 * 都走同一条路——问主进程要（`native().web.capture` / `web.fetchBinary`），到这里再压小，
 * 最后变成 data URL 写进节点数据。压小是必须的：这两张图跟着 state.json 落盘、跟着
 * 分享包走，原尺寸 PNG 一张就是几百 KB，几十张卡就能把存档撑爆。
 *
 * 画质口径（产品原话「画质不需要太高」）：截图长边 420、JPEG 0.55；logo 缩到 32 见方。
 *
 * 纯浏览器能力（Image + canvas），因此放在渲染层；拿不到画布（测试环境）时返回 undefined，
 * 调用方当作「这一轮没截到」，不影响其它字段。
 */

/** 截图最长边（卡面宽 208，两倍像素密度够了） */
const SHOT_MAX_W = 420
/** 截图 JPEG 质量：低画质，够看出是哪一页 */
const SHOT_QUALITY = 0.55
/** logo 边长的上限 */
const ICON_MAX = 32

function canDraw(): boolean {
  return typeof document !== 'undefined' && typeof Image !== 'undefined'
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片解不开'))
    img.src = src
  })
}

/** 等比缩到 maxW 以内，输出 JPEG data URL；已经够小就原样返回（避免二次损失） */
export async function shrinkToJpeg(dataUrl: string, maxW = SHOT_MAX_W, quality = SHOT_QUALITY): Promise<string | undefined> {
  if (!canDraw() || !dataUrl) return undefined
  try {
    const img = await loadImage(dataUrl)
    const w = img.naturalWidth || img.width
    const h = img.naturalHeight || img.height
    if (!w || !h) return undefined
    if (w <= maxW && dataUrl.startsWith('data:image/jpeg')) return dataUrl
    const scale = Math.min(1, maxW / w)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', quality)
  } catch {
    return undefined
  }
}

/** 等比缩到 maxPx 的方框内，输出 PNG data URL（logo 常常是透明底，别转 JPEG） */
export async function shrinkIcon(dataUrl: string, maxPx = ICON_MAX): Promise<string | undefined> {
  if (!canDraw() || !dataUrl) return undefined
  try {
    const img = await loadImage(dataUrl)
    const w = img.naturalWidth || img.width
    const h = img.naturalHeight || img.height
    if (!w || !h) return undefined
    if (w <= maxPx && h <= maxPx && dataUrl.length < 12_000) return dataUrl
    const scale = Math.min(1, maxPx / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } catch {
    return undefined
  }
}

/** 页面截图：压小后的 data URL + 原图高宽比（卡面按这个比例完整展开） */
export interface PageShot {
  dataUrl: string
  aspect: number
}

/** 这一页整视口截一张（后台页签也能截，见 electron/app/webSession/sessionCapture），再压小 */
export async function grabPageShot(capture: () => Promise<{ ok: true; dataUrl: string; width: number; height: number } | { ok: false; error: string }>): Promise<PageShot | undefined> {
  try {
    const r = await capture()
    if (!r.ok) return undefined
    const dataUrl = await shrinkToJpeg(r.dataUrl)
    if (!dataUrl) return undefined
    const aspect = r.width > 0 && r.height > 0 ? r.height / r.width : 0
    return { dataUrl, aspect: aspect > 0 ? aspect : 0.62 }
  } catch {
    return undefined
  }
}

/** 抓一个 favicon 地址的字节并缩成小图；站点没给 / 抓不到就返回 undefined */
export async function grabIcon(
  url: string,
  fetchBinary: (url: string) => Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }>,
): Promise<string | undefined> {
  if (!url) return undefined
  try {
    const r = await fetchBinary(url)
    if (!r.ok) return undefined
    return await shrinkIcon(r.dataUrl)
  } catch {
    return undefined
  }
}
