/**
 * vimSelectionPreserve: keep the body selection visually highlighted when the global Vim
 * command line or modal overlay is invoked.
 *
 * Solves a browser-core issue: after focus enters the global command-line input, the native
 * window.getSelection() / ::selection style is hidden or collapsed by the browser once the
 * container loses focus. Combined with the CSS Custom Highlight API and a DOM rectangle overlay,
 * the selected text's highlight stays 100% visible throughout command entry.
 */

let overlayContainer: HTMLElement | null = null

export function preserveCurrentSelection(): void {
  if (typeof window === 'undefined') return

  document.documentElement.setAttribute('data-vim-command-open', 'true')

  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
    return
  }

  const range = sel.getRangeAt(0)

  // 1. Modern approach: CSS Custom Highlight API
  try {
    const cssGlobal = window.CSS as unknown as { highlights?: Map<string, any> }
    const HighlightConstructor = (window as unknown as { Highlight?: new (...args: any[]) => any }).Highlight
    if (cssGlobal?.highlights && HighlightConstructor) {
      cssGlobal.highlights.set('vim-selection', new HighlightConstructor(range))
    }
  } catch {}

  // 2. Visual overlay (keeps the highlight background on all platforms and when the container loses focus)
  try {
    const rects = Array.from(range.getClientRects())
    if (rects.length > 0) {
      if (!overlayContainer) {
        overlayContainer = document.createElement('div')
        overlayContainer.id = 'vim-selection-overlay'
        overlayContainer.className = 'pointer-events-none fixed inset-0 z-[9990] overflow-hidden'
        document.body.appendChild(overlayContainer)
      }
      overlayContainer.innerHTML = ''

      rects.forEach((r) => {
        if (r.width <= 0 || r.height <= 0) return
        const box = document.createElement('div')
        box.className =
          'absolute rounded-[2px] bg-amber-400/35 dark:bg-amber-400/30 mix-blend-multiply dark:mix-blend-screen transition-opacity duration-150'
        box.style.left = `${r.left}px`
        box.style.top = `${r.top}px`
        box.style.width = `${r.width}px`
        box.style.height = `${r.height}px`
        overlayContainer?.appendChild(box)
      })
    }
  } catch {}
}

export function restoreOrClearPreservedSelection(): void {
  if (typeof window === 'undefined') return

  document.documentElement.removeAttribute('data-vim-command-open')

  try {
    const cssGlobal = window.CSS as unknown as { highlights?: Map<string, any> }
    cssGlobal?.highlights?.delete('vim-selection')
  } catch {}

  if (overlayContainer) {
    overlayContainer.remove()
    overlayContainer = null
  }
}
