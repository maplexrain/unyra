import { t } from '../i18n'

/**
 * Global fullscreen interactive Mermaid chart overlay:
 * supports mouse-wheel zoom, drag-to-pan, ratio controls and reset in the top-right; exit by
 * clicking blank area or Esc. Follows strict square corners (rounded-none).
 */

let activeCleanup: (() => void) | null = null

export function openMermaidModal(svgHtml: string): void {
  // If an overlay is already open, close it first
  if (activeCleanup) {
    activeCleanup()
  }

  // 1. Create the top-level container
  const modal = document.createElement('div')
  modal.className =
    'moji-mermaid-modal fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs select-none'
  modal.tabIndex = -1
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-modal', 'true')
  modal.setAttribute('aria-label', t('View full diagram'))

  // 2. State variables
  let translateX = 0
  let translateY = 0
  let isDragging = false
  let dragStartX = 0
  let dragStartY = 0
  let startTranslateX = 0
  let startTranslateY = 0
  let hasMoved = false

  // 3. Build the inner structure
  modal.innerHTML = `
    <div class="moji-mermaid-viewport absolute inset-0 flex items-center justify-center overflow-hidden cursor-grab active:cursor-grabbing">
      <div class="moji-mermaid-canvas inline-block transition-transform duration-75 origin-center will-change-transform">
        ${svgHtml}
      </div>
    </div>
    <div class="moji-mermaid-toolbar no-print absolute top-4 right-4 z-10 flex items-center gap-1.5 border border-line-strong/80 bg-card/90 px-2 py-1 shadow-lg backdrop-blur select-none rounded-none text-ink">
      <span class="moji-mermaid-pct px-2 text-xs font-mono font-medium tabular-nums text-ink-strong cursor-pointer hover:text-seal" title="${t('Click to toggle scale')}">100%</span>
      <span aria-hidden="true" class="h-3.5 w-px bg-line-strong/60"></span>
      <button type="button" class="moji-mermaid-btn-zoom-out flex h-7 w-7 items-center justify-center text-ink-soft hover:bg-line/60 hover:text-ink rounded-none transition" title="${t('Zoom out (wheel down)')}">
        <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"></line></svg>
      </button>
      <button type="button" class="moji-mermaid-btn-zoom-in flex h-7 w-7 items-center justify-center text-ink-soft hover:bg-line/60 hover:text-ink rounded-none transition" title="${t('Zoom in (wheel up)')}">
        <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
      </button>
      <button type="button" class="moji-mermaid-btn-reset flex h-7 w-7 items-center justify-center text-ink-soft hover:bg-line/60 hover:text-ink rounded-none transition" title="${t('Center and reset')}">
        <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 3v5h5"></path></svg>
      </button>
      <span aria-hidden="true" class="h-3.5 w-px bg-line-strong/60"></span>
      <button type="button" class="moji-mermaid-btn-close flex h-7 w-7 items-center justify-center text-ink-soft hover:bg-warn/15 hover:text-warn-deep rounded-none transition" title="${t('Exit (Esc or click outside)')}">
        <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
    <div class="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 border border-line/60 bg-card/75 px-3 py-1 text-[11px] text-ink-faint shadow-xs backdrop-blur-xs select-none rounded-none">
      ${t('Wheel to zoom · drag to pan · click outside or Esc to exit')}
    </div>
  `

  const viewport = modal.querySelector<HTMLElement>('.moji-mermaid-viewport')!
  const canvas = modal.querySelector<HTMLElement>('.moji-mermaid-canvas')!
  const pctEl = modal.querySelector<HTMLElement>('.moji-mermaid-pct')!
  const zoomInBtn = modal.querySelector<HTMLElement>('.moji-mermaid-btn-zoom-in')!
  const zoomOutBtn = modal.querySelector<HTMLElement>('.moji-mermaid-btn-zoom-out')!
  const resetBtn = modal.querySelector<HTMLElement>('.moji-mermaid-btn-reset')!
  const closeBtn = modal.querySelector<HTMLElement>('.moji-mermaid-btn-close')!

  // 4. Parse the intrinsic natural size and assign to the SVG, fixing the inline-block + width:100% collapse to a 300px broken size
  const svgEl = canvas.querySelector('svg')
  let naturalWidth = 0
  let naturalHeight = 0

  if (svgEl) {
    const vb = svgEl.getAttribute('viewBox')
    if (vb) {
      const parts = vb.trim().split(/[\s,]+/).map(Number)
      if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
        naturalWidth = parts[2]
        naturalHeight = parts[3]
      }
    }
    if (!naturalWidth) {
      const w = parseFloat(svgEl.getAttribute('width') || '')
      if (w > 0 && Number.isFinite(w)) naturalWidth = w
    }
    if (!naturalHeight) {
      const h = parseFloat(svgEl.getAttribute('height') || '')
      if (h > 0 && Number.isFinite(h)) naturalHeight = h
    }
    if (!naturalWidth && svgEl.style.maxWidth && svgEl.style.maxWidth.endsWith('px')) {
      naturalWidth = parseFloat(svgEl.style.maxWidth)
    }

    if (naturalWidth > 0 && naturalHeight > 0) {
      svgEl.style.width = `${naturalWidth}px`
      svgEl.style.height = `${naturalHeight}px`
      svgEl.setAttribute('width', String(Math.round(naturalWidth)))
      svgEl.setAttribute('height', String(Math.round(naturalHeight)))
    } else if (naturalWidth > 0) {
      svgEl.style.width = `${naturalWidth}px`
      svgEl.style.height = 'auto'
      svgEl.setAttribute('width', String(Math.round(naturalWidth)))
    }

    svgEl.style.maxWidth = 'none'
    svgEl.style.maxHeight = 'none'
    svgEl.style.display = 'block'
    svgEl.style.pointerEvents = 'auto'
  }

  // 5. Compute the best adaptive initial zoom from the fullscreen viewport (centered fit, so the chart does not render too small)
  const vw = typeof window !== 'undefined' ? (window.innerWidth || 1024) : 1024
  const vh = typeof window !== 'undefined' ? (window.innerHeight || 768) : 768
  const availW = Math.max(300, vw - 120)
  const availH = Math.max(200, vh - 140)

  let autoFitScale = 1.0
  if (naturalWidth > 0 && naturalHeight > 0) {
    const fit = Math.min(availW / naturalWidth, availH / naturalHeight)
    // Keep it clear and comfortable: enlarge small charts (up to 2.5x), shrink large charts to fit fully (down to 0.2x)
    autoFitScale = Math.max(0.2, Math.min(fit, 2.5))
    autoFitScale = Math.round(autoFitScale * 100) / 100
  }

  let scale = autoFitScale

  const updateTransform = () => {
    canvas.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`
    pctEl.textContent = `${Math.round(scale * 100)}%`
  }

  const setScaleClamped = (nextScale: number) => {
    scale = Math.min(8.0, Math.max(0.1, nextScale))
    updateTransform()
  }

  const resetView = () => {
    // If the current fit ratio is not 1.0, switch to 100%; otherwise restore the fit ratio
    if (Math.abs(scale - autoFitScale) < 0.05 && autoFitScale !== 1.0) {
      scale = 1.0
    } else {
      scale = autoFitScale
    }
    translateX = 0
    translateY = 0
    updateTransform()
  }

  // Initialize the initial position and scale
  updateTransform()

  // Zoom buttons
  zoomInBtn.onclick = (e) => {
    e.stopPropagation()
    setScaleClamped(scale * 1.2)
  }
  zoomOutBtn.onclick = (e) => {
    e.stopPropagation()
    setScaleClamped(scale * 0.833)
  }
  pctEl.onclick = (e) => {
    e.stopPropagation()
    if (Math.abs(scale - 1.0) < 0.05) {
      scale = autoFitScale
    } else {
      scale = 1.0
    }
    updateTransform()
  }
  resetBtn.onclick = (e) => {
    e.stopPropagation()
    resetView()
  }

  // Close flow
  const close = () => {
    if (activeCleanup) {
      activeCleanup()
    }
  }

  closeBtn.onclick = (e) => {
    e.stopPropagation()
    close()
  }

  // Wheel zoom
  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const factor = e.deltaY < 0 ? 1.14 : 0.87
    setScaleClamped(scale * factor)
  }
  viewport.addEventListener('wheel', onWheel, { passive: false })

  // Drag to pan
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    // Ignore dragging when the click is inside the toolbar
    if ((e.target as HTMLElement).closest('.moji-mermaid-toolbar')) return

    isDragging = true
    hasMoved = false
    dragStartX = e.clientX
    dragStartY = e.clientY
    startTranslateX = translateX
    startTranslateY = translateY
    viewport.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: PointerEvent) => {
    if (!isDragging) return
    const dx = e.clientX - dragStartX
    const dy = e.clientY - dragStartY
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      hasMoved = true
    }
    translateX = startTranslateX + dx
    translateY = startTranslateY + dy
    updateTransform()
  }

  const onPointerUp = (e: PointerEvent) => {
    if (!isDragging) return
    isDragging = false
    try {
      viewport.releasePointerCapture(e.pointerId)
    } catch {}

    // If no drag movement occurred and the click landed on blank area, exit the overlay
    if (!hasMoved) {
      const target = e.target as HTMLElement
      if (target === viewport || target === modal || (!svgEl?.contains(target) && !target.closest('.moji-mermaid-toolbar'))) {
        close()
      }
    }
  }

  viewport.addEventListener('pointerdown', onPointerDown)
  viewport.addEventListener('pointermove', onPointerMove)
  viewport.addEventListener('pointerup', onPointerUp)
  viewport.addEventListener('pointercancel', onPointerUp)

  // Keyboard shortcut (Esc to exit)
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  }
  window.addEventListener('keydown', onKeyDown, true)

  document.body.appendChild(modal)
    modal.focus()

  activeCleanup = () => {
    viewport.removeEventListener('wheel', onWheel)
    viewport.removeEventListener('pointerdown', onPointerDown)
    viewport.removeEventListener('pointermove', onPointerMove)
    viewport.removeEventListener('pointerup', onPointerUp)
    viewport.removeEventListener('pointercancel', onPointerUp)
    window.removeEventListener('keydown', onKeyDown, true)
    modal.remove()
        activeCleanup = null
  }
}
