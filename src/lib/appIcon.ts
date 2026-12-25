/**
 * Runtime recoloring of the app icon (window / taskbar / Alt-Tab / tray): swap the design source
 * logo.svg's default seal red for the current theme's accent color, rasterize it, and hand it to the
 * main process `setAppIcon`.
 *
 * The taskbar / tray version needs a rounded backing plate under the mark (on a dark taskbar a
 * transparent background blurs into a blob); the plate follows the current theme's paper color. The
 * geometry matches scripts/make-icons.cjs' logo-badge.png, so the startup static image and the
 * recolored runtime image do not jump. The macOS menu-bar tray is a template image and the dock keeps
 * the brand original, so no backing plate there.
 *
 * Why this detour: the main process has no DOM, and nativeImage cannot parse SVG, yet the shell icon
 * must follow the theme. The split is — the main process reads the SVG original back from dist (public
 * in dev), **replaces #A23A24 with the accent color**, here it is drawn into a canvas and exported as
 * a PNG data URL back (data: URLs do not pollute the canvas, toDataURL is not rejected). The design
 * source stays a single public/logo.svg (npm run icons also generates brand images, plated tray
 * images and installer icons from it).
 *
 * One swap is enough: every gradient in the mark uses currentColor as ink, tuned by color-mix, and
 * currentColor comes from the root node's single `color="#A23A24"` — the string replacement hits it,
 * and the whole mark (all four gradients) recolors together. So the default value in the design source
 * must be written verbatim as #A23A24; changing it breaks this chain.
 *
 * Best effort: if any step fails (SVG unreadable, canvas unavailable, main process unavailable), it
 * silently gives up and the taskbar stays on the startup `logo-badge.png` (seal red + default paper
 * plate) — icon color is a nice-to-have, not worth interrupting anyone for. Results for the same
 * accent color are cached by color; theme toggling back and forth does not redraw.
 */
import { isElectron, native } from './native'

let logoSource: Promise<string> | null = null
const tinted = new Map<string, Promise<string>>()

/** Normal tray icon painted for the current theme; the unread red dot overlays on top, and it can be repainted on theme change */
let normalIconDataUrl: string | null = null
let trayUnread: TrayUnreadState | null = null

export interface TrayUnreadState {
  count: number
  entries: Array<{ name: string; count: number }>
}

/**
 * Side length of the recoloring canvas.
 *
 * 64 rather than 256: this image only feeds the taskbar (16/32px) and tray (16px, see the main
 * process resize); the extra pixels are unused. PNG export cost scales with area, and 256² is 16×
 * 64² — and this is synchronous work on the **startup path** (drawn in the renderer, via main
 * process setIcon); measured, dropping from 256 to 64 took this step from ~76 ms to ~10 ms.
 */
const ICON_PX = 64

/** Same rule as scripts/make-icons.cjs' logo-badge.png: 18% corner radius, mark centered by ink after filling the canvas. */
const PLATE_RADIUS = Math.round(ICON_PX * 0.18)
const LOGO_SCALE = 1
/** Backing-plate color of the static badge at startup: paper color of the default light theme, overwritten at runtime by the current theme. */
const DEFAULT_PLATE = '#f5f2eb'

function tintedIcon(color: string, plate: string): Promise<string> {
  const cacheKey = color + '|' + plate
  const hit = tinted.get(cacheKey)
  if (hit) return hit
  const job = (async () => {
    const raw = (logoSource ??= native().window.logoSource())
    const source = (await raw).replace(/#A23A24/gi, color)
    const image = new Image()
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source)
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ICON_PX
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D context is unavailable')
    /*
     * The taskbar / tray carries a rounded backing plate: the plate follows the current theme's paper
     * color (not a fixed white), so it does not flash a white block in the taskbar under a dark theme.
     * After the mark fills the canvas, it is centered by the bounding box of the **visible ink** — the
     * SVG canvas itself is asymmetrically padded vertically, so drawing it directly would sit low.
     *
     * macOS skips the plate: the status-bar tray icon is a template image, and a plate would become a
     * color block that does not invert with system light/dark; the dock also keeps the brand original
     * (main process applyIcon only touches the dock on darwin).
     */
    if (native().platform !== 'darwin') {
      ctx.beginPath()
      ctx.roundRect(0, 0, ICON_PX, ICON_PX, PLATE_RADIUS)
      ctx.fillStyle = plate
      ctx.fill()
      const side = ICON_PX * LOGO_SCALE
      const off = (ICON_PX - side) / 2
      // First draw to a temp canvas to measure alpha, then translate the whole block (including transparent edges) to center by the ink bounding box
      const art = document.createElement('canvas')
      art.width = art.height = ICON_PX
      const actx = art.getContext('2d')
      if (actx) {
        actx.drawImage(image, off, off, side, side)
        try {
          const px = actx.getImageData(0, 0, ICON_PX, ICON_PX).data
          let minX = ICON_PX, minY = ICON_PX, maxX = -1, maxY = -1
          for (let y = 0; y < ICON_PX; y++) {
            for (let x = 0; x < ICON_PX; x++) {
              if (px[(y * ICON_PX + x) * 4 + 3] > 8) {
                if (x < minX) minX = x
                if (x > maxX) maxX = x
                if (y < minY) minY = y
                if (y > maxY) maxY = y
              }
            }
          }
          if (maxX >= 0) {
            const dx = Math.round((ICON_PX - (maxX - minX + 1)) / 2 - minX)
            const dy = Math.round((ICON_PX - (maxY - minY + 1)) / 2 - minY)
            ctx.drawImage(art, dx, dy)
          } else {
            ctx.drawImage(image, off, off, side, side)
          }
        } catch {
          // If pixels cannot be read (very rare), fall back to the original position; at least the plate remains
          ctx.drawImage(image, off, off, side, side)
        }
      } else {
        ctx.drawImage(image, off, off, side, side)
      }
    } else {
      /*
       * The target rectangle must be given in full. The design source is a **square** canvas
       * (512×512); when only (0, 0) is written, the browser draws onto the canvas at the **intrinsic
       * size**, leaving only the top-left piece of the 64×64 canvas — so the tray shows a small
       * fragment (same for the taskbar). Supplying all four parameters makes it independent of the
       * SVG's own size: fill the canvas however big it is, and changing ICON_PX later cannot go wrong
       * again.
       */
      ctx.drawImage(image, 0, 0, ICON_PX, ICON_PX)
    }
    return canvas.toDataURL('image/png')
  })()
  // A failed recolor is not cached: it may be that startup was too early (SVG not yet readable), so retry next time
  job.catch(() => tinted.delete(cacheKey))
  tinted.set(cacheKey, job)
  return job
}

/** Overlay a red dot on the painted tray icon; on failure fall back to the original (prefer no red dot over losing the icon) */
async function withUnreadDot(dataUrl: string): Promise<string> {
  try {
    const image = new Image()
    image.src = dataUrl
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ICON_PX
    const ctx = canvas.getContext('2d')
    if (!ctx) return dataUrl
    ctx.drawImage(image, 0, 0, ICON_PX, ICON_PX)
    // Top-right, white-outlined red dot: on a 16px tray a ~4px dot, still readable as 'has messages'
    const cx = ICON_PX - 13
    const cy = 13
    const r = 9
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fillStyle = '#e5484d'
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
    return canvas.toDataURL('image/png')
  } catch {
    return dataUrl
  }
}

async function applyTrayUnread(state: TrayUnreadState | null): Promise<void> {
  if (!normalIconDataUrl) return
  // The macOS status-bar tray is a template image; a colored red dot would be monochrome by the system. Keep the original, no dot.
  if (native().platform === 'darwin') return
  if (!state || state.count <= 0) {
    await native().window.setTrayUnread({ icon: normalIconDataUrl, count: 0, entries: [] })
    return
  }
  await native().window.setTrayUnread({
    icon: await withUnreadDot(normalIconDataUrl),
    count: state.count,
    entries: state.entries,
  })
}

/**
 * Tray unread marker: the red dot is drawn only when there are unread items, and after clearing it
 * returns to the normal tray icon. The state stays in the module; on theme recolor syncAppIcon
 * repaints the red dot from the new image, and does not wipe the unread marker.
 */
export async function syncTrayUnread(state: TrayUnreadState | null): Promise<void> {
  trayUnread = state && state.count > 0 ? state : null
  if (!isElectron() || native().platform === 'darwin') return
  try {
    await applyTrayUnread(trayUnread)
  } catch {
    // Best effort
  }
}

/** Apply the current accent color and theme paper color to the window and tray icons; skip directly in a non-Electron environment (unit tests, etc.) */
export async function syncAppIcon(color: string, plate = DEFAULT_PLATE): Promise<void> {
  if (!isElectron()) return
  try {
    const dataUrl = await tintedIcon(color, plate)
    normalIconDataUrl = dataUrl
    await native().window.setAppIcon(dataUrl)
    if (trayUnread) await applyTrayUnread(trayUnread)
  } catch {
    // Best effort (see above)
  }
}
