import type { Rect } from './types'

/**
 * Standard window hit and occlusion detection algorithm used by modern open-source
 * screenshot tools (Snipaste / ShareX / PixPin):
 *
 * 1. sysRects are collected by native OS API and keep the real OS Z-order (top-down,
 *    topmost first);
 * 2. Window visibility and coverage detection: if a lower window is covered by an upper
 *    window at the current cursor position, it is not visible and must not be
 *    auto-selected;
 * 3. Nested dialog judgment: if a titleless pure-geometry simulated record contains an
 *    embedded sub-viewport, it can match first as a hierarchical sub-viewport;
 * 4. Exposed non-occluded area: a lower window is selectable when the cursor enters only
 *    its visible area not covered by upper windows;
 * 5. Fallback: if the cursor is on desktop blank wallpaper (no app window covering),
 *    fall back gracefully to the current screen workspace or fullscreen viewport.
 */
export function detectWindowUnderCursor(
  cx: number,
  cy: number,
  _offCanvas: HTMLCanvasElement | null,
  sysRects: Rect[],
  screenWidth: number,
  screenHeight: number,
): Rect {
  if (!sysRects || sysRects.length === 0) {
    return { x: 0, y: 0, width: screenWidth, height: screenHeight }
  }

  // 1. Filter out base windows with valid dimensions
  const validRects = sysRects.filter((r) => r.width >= 40 && r.height >= 30)

  // 2. Distinguish app windows from desktop workspace / fullscreen base (workspace and fullscreen viewport serve as the base for windowless areas)
  const isFallbackContainer = (r: Rect) => {
    if (r.title === 'WorkArea' || r.title === 'Screen') return true
    if (!r.title && r.width >= screenWidth - 10 && r.height >= screenHeight - 60) return true
    return false
  }

  const appWindows = validRects.filter((r) => !isFallbackContainer(r))
  const fallbackContainers = validRects.filter((r) => isFallbackContainer(r))

  // 3. Find all app windows containing the cursor (cx, cy)
  const windowsContainingCursor = appWindows.filter(
    (r) => cx >= r.x && cx <= r.x + r.width && cy >= r.y && cy <= r.y + r.height,
  )

  if (windowsContainingCursor.length > 0) {
    // Check occlusion coverage: ensure the window is visible; if covered, it cannot be auto-selected
    // If window A is in front of window B (smaller index in appWindows) and A covers (cx, cy):
    // then B is occluded by A at (cx, cy), not visible, cannot be auto-selected!
    const visibleWindows = windowsContainingCursor.filter((w) => {
      const wIdx = appWindows.indexOf(w)
      // Check upper windows ranked ahead of w
      for (let j = 0; j < wIdx; j++) {
        const higher = appWindows[j]
        // If the upper window higher also contains the current cursor (cx, cy)
        if (
          cx >= higher.x &&
          cx <= higher.x + higher.width &&
          cy >= higher.y &&
          cy <= higher.y + higher.height
        ) {
          // Only when both are titleless pure-geometry simulated records and w is strictly inside higher, treat it as a single-window embedded sub-component test
          const isSyntheticChild =
            !w.title &&
            !higher.title &&
            w.x >= higher.x &&
            w.y >= higher.y &&
            w.x + w.width <= higher.x + higher.width &&
            w.y + w.height <= higher.y + higher.height &&
            w.width * w.height < higher.width * higher.height

          if (!isSyntheticChild) {
            // w is occluded by upper window higher at (cx, cy), not visible!
            return false
          }
        }
      }
      return true
    })

    if (visibleWindows.length > 0) {
      // Among visible windows, if there are nested sub-dialogs, match the smallest-area, most specific sub-dialog first; otherwise match the topmost window
      visibleWindows.sort((a, b) => a.width * a.height - b.width * b.height)
      const best = visibleWindows[0]
      const x = Math.max(0, Math.min(screenWidth - 20, best.x))
      const y = Math.max(0, Math.min(screenHeight - 20, best.y))
      const width = Math.min(screenWidth - x, best.width)
      const height = Math.min(screenHeight - y, best.height)
      return { x, y, width, height, title: best.title }
    }
  }

  // 4. If the cursor is on desktop blank area (hit no visible app window), fall back to the system workspace
  const workArea =
    fallbackContainers.find(
      (r) =>
        cx >= r.x &&
        cx <= r.x + r.width &&
        cy >= r.y &&
        cy <= r.y + r.height &&
        (r.title === 'WorkArea' || r.height < screenHeight),
    ) || fallbackContainers.find((r) => r.title === 'WorkArea')

  if (workArea) {
    return {
      x: Math.max(0, workArea.x),
      y: Math.max(0, workArea.y),
      width: Math.min(screenWidth, workArea.width),
      height: Math.min(screenHeight, workArea.height),
      title: workArea.title,
    }
  }

  // 5. Final fallback: fullscreen viewport
  return { x: 0, y: 0, width: screenWidth, height: screenHeight }
}
