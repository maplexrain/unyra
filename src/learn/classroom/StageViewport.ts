/**
 * 16:9 classroom sandbox canvas container (StageViewport).
 * Strictly locked to the 1920x1080 logical coordinate system; adapts proportionally to
 * any host viewport via CSS transform.
 */
import katex from 'katex'
import { expandClassroomComponents } from './components'
import { mountComponentAnimations } from './animations'

export class StageViewport {
  private hostEl: HTMLElement
  private wrapperEl: HTMLElement
  private canvasEl: HTMLElement
  private resizeObserver: ResizeObserver | null = null
  private cleanupAnimations: (() => void) | null = null

  constructor(container: HTMLElement) {
    this.hostEl = container
    this.wrapperEl = document.createElement('div')
    this.wrapperEl.className = 'lesson-stage-wrapper'

    this.canvasEl = document.createElement('div')
    this.canvasEl.className = 'lesson-stage-canvas'

    // Locked to the 1920x1080 absolute logical resolution with center-aligned scaling
    Object.assign(this.canvasEl.style, {
      width: '1920px',
      height: '1080px',
      position: 'absolute',
      left: '50%',
      top: '50%',
      overflow: 'hidden',
      transformOrigin: 'center center',
      boxSizing: 'border-box',
    })

    this.wrapperEl.appendChild(this.canvasEl)
    container.appendChild(this.wrapperEl)

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.recalculateScale())
      this.resizeObserver.observe(this.wrapperEl)
    }
    this.recalculateScale()
  }

  /**
   * Fill the host edge-to-edge (cover scale) while preserving the canvas's own safe margins:
   * when the host is wider/taller than 16:9, the overflowing edge is cropped from the decorative
   * padding instead of cutting into the content frame.
   */
  public recalculateScale(): void {
    const { clientWidth, clientHeight } = this.wrapperEl
    if (!clientWidth || !clientHeight) return
    const scale = Math.max(clientWidth / 1920, clientHeight / 1080)

    const overflowX = Math.max(0, 1920 * scale - clientWidth)
    const overflowY = Math.max(0, 1080 * scale - clientHeight)
    const safeGap = 12
    let shiftX = 0
    let shiftY = 0

    if (overflowX > 0) {
      const minShift = overflowX / 2 + safeGap - 80 * scale
      const maxShift = 80 * scale - overflowX / 2 - safeGap
      if (minShift > 0 && maxShift >= 0) shiftX = Math.min(minShift, maxShift)
    }
    if (overflowY > 0) {
      const minShift = overflowY / 2 + safeGap - 56 * scale
      const maxShift = 120 * scale - overflowY / 2 - safeGap
      if (minShift > 0 && maxShift >= 0) shiftY = Math.min(minShift, maxShift)
    }

    this.canvasEl.style.left = `calc(50% + ${shiftX}px)`
    this.canvasEl.style.top = `calc(50% + ${shiftY}px)`
    this.canvasEl.style.transform = `translate(-50%, -50%) scale(${scale})`
  }

  /** Pre-compile LaTeX formulas ($...$ and $$...$$) in the HTML fragment into KaTeX nodes */
  private renderMathFormulas(html: string): string {
    // Block formula $$...$$
    let res = html.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
      try {
        return katex.renderToString(tex.trim(), { displayMode: true, throwOnError: false })
      } catch {
        return tex
      }
    })

    // Inline formula $...$ (avoid matching currency signs; delimiter or char required on both sides)
    res = res.replace(/(^|[^\\])\$([^\$\n]+?)\$/g, (_, prefix, tex) => {
      try {
        const rendered = katex.renderToString(tex.trim(), { displayMode: false, throwOnError: false })
        return `${prefix}${rendered}`
      } catch {
        return `${prefix}$${tex}$`
      }
    })

    return res
  }

  /** Mount the new frame's initial DOM as the state baseline for this frame */
  public mountScene(html: string): void {
    this.cleanupAnimations?.()
    this.cleanupAnimations = null

    const expandedHtml = expandClassroomComponents(html)
    const parsedHtml = this.renderMathFormulas(expandedHtml)
    this.canvasEl.innerHTML = parsedHtml

    this.cleanupAnimations = mountComponentAnimations(this.canvasEl)
    this.recalculateScale()
  }

  /** Get the controlled element with the given id inside the canvas */
  public getElement(id: string): HTMLElement | null {
    if (!id) return null
    // Strip a leading # if present
    const cleanId = id.replace(/^#/, '')
    try {
      return this.canvasEl.querySelector(`#${CSS.escape(cleanId)}`)
    } catch {
      return this.canvasEl.querySelector(`[id="${cleanId}"]`)
    }
  }

  /** Get the outer container */
  public getWrapper(): HTMLElement {
    return this.wrapperEl
  }

  /** Get the host container (the stage outer layer of ClassroomStage; captured together with subtitles when exporting video) */
  public getHost(): HTMLElement {
    return this.hostEl
  }

  /** Get the inner canvas container */
  public getCanvas(): HTMLElement {
    return this.canvasEl
  }

  public destroy(): void {
    this.cleanupAnimations?.()
    this.cleanupAnimations = null
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    this.wrapperEl.remove()
  }
}
