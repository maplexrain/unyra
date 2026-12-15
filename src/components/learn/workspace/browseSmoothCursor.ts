import { docScrollElement, visibleDocBody } from '../../../lib/docDom'

interface CursorMeasure {
  visible: boolean
  left: number
  top: number
  width: number
  height: number
}

/**
 * Vim smooth virtual cursor and speed-line trail controller in browse mode:
 * 1. Main cursor smooths with quick response (200ms cubic-bezier), trailed by a
 *    flowing light trail right behind it (240ms cubic-bezier);
 * 2. Pause the pulsing blink during movement to stay lit; after 450ms stillness
 *    restore the gentle fade-in/out blink;
 * 3. On effective displacement (dist >= 4), fire high-energy speed lines through the
 *    travel path in real time;
 * 4. Mounted inside the body scroll container, scrolls naturally with content, zero
 *    jitter and zero drift.
 */
export class BrowseSmoothCursor {
  private cursorEl: HTMLDivElement | null = null
  private trailEl: HTMLDivElement | null = null
  private effectPool: HTMLDivElement[] = []
  private currentContainer: HTMLElement | null = null
  private blinkTimer: number | null = null
  private trailTimer: number | null = null
  private lastLeft = 0
  private lastTop = 0
  private hasPosition = false

  private ensureContainer(container: HTMLElement): void {
    if (this.currentContainer === container && this.cursorEl && this.trailEl) {
      return
    }

    this.destroy()
    this.currentContainer = container

    if (typeof window !== 'undefined' && container instanceof HTMLElement) {
      const s = window.getComputedStyle(container)
      if (s.position === 'static') {
        container.style.position = 'relative'
      }
    }

    // 1. Trailing afterimage light band (slight lag, drags a flowing speed trail along the displacement)
    const trail = document.createElement('div')
    trail.className = 'moji-browse-cursor-trail moji-browse-cursor-no-transition'
    trail.setAttribute('aria-hidden', 'true')
    trail.style.opacity = '0'
    container.appendChild(trail)
    this.trailEl = trail

    // 2. Main virtual smooth cursor
    const cursor = document.createElement('div')
    cursor.className = 'moji-browse-virtual-cursor moji-browse-cursor-no-transition'
    cursor.setAttribute('aria-hidden', 'true')
    cursor.style.opacity = '0'
    container.appendChild(cursor)
    this.cursorEl = cursor

    this.hasPosition = false
  }

  private stopBlink(): void {
    if (this.blinkTimer !== null) {
      window.clearTimeout(this.blinkTimer)
      this.blinkTimer = null
    }
  }

  private resetBlink(): void {
    this.stopBlink()
    this.cursorEl?.classList.remove('moji-browse-cursor-blink')
    this.blinkTimer = window.setTimeout(() => {
      this.cursorEl?.classList.add('moji-browse-cursor-blink')
    }, 450)
  }

  private spawnSpeedEffects(
    container: HTMLElement,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    height: number,
    _dx: number,
    _dy: number,
    dist: number,
  ): void {
    // Cap the pool at 8 elements, to prevent overflow and backlog
    if (this.effectPool.length >= 8) {
      const oldest = this.effectPool.shift()
      oldest?.remove()
    }

    const centerY0 = y0 + height / 2 - 1
    const centerY1 = y1 + height / 2 - 1
    const lineDx = x1 - x0
    const lineDy = centerY1 - centerY0
    const lineDist = Math.hypot(lineDx, lineDy)
    const angle = (Math.atan2(lineDy, lineDx) * 180) / Math.PI

    // Speed-line container: handles absolute positioning and angle rotation only
    const speedLine = document.createElement('div')
    speedLine.className = 'moji-browse-speed-line'
    speedLine.setAttribute('aria-hidden', 'true')
    speedLine.style.width = `${Math.max(8, Math.round(lineDist))}px`
    speedLine.style.transform = `translate3d(${Math.round(x0)}px, ${Math.round(centerY0)}px, 0) rotate(${angle}deg)`

    // Main ray light
    const streak = document.createElement('div')
    streak.className = 'moji-browse-speed-streak'
    speedLine.appendChild(streak)

    // On large jumps, append a secondary thin light line
    if (dist >= 32) {
      const subStreak = document.createElement('div')
      subStreak.className = 'moji-browse-speed-streak moji-browse-speed-substreak'
      speedLine.appendChild(subStreak)
    }

    container.appendChild(speedLine)
    this.effectPool.push(speedLine)

    const cleanup = () => {
      speedLine.remove()
      const idx = this.effectPool.indexOf(speedLine)
      if (idx !== -1) this.effectPool.splice(idx, 1)
    }

    streak.addEventListener('animationend', cleanup, { once: true })
    window.setTimeout(cleanup, 220)
  }

  private clearEffects(): void {
    for (const el of this.effectPool) {
      el.remove()
    }
    this.effectPool = []
  }

  private measureSelection(sel: Selection, body: HTMLElement, container: HTMLElement): CursorMeasure {
    if (sel.rangeCount === 0 || !sel.anchorNode || !body.contains(sel.anchorNode)) {
      return { visible: false, left: 0, top: 0, width: 0, height: 0 }
    }

    try {
      const range = sel.getRangeAt(0)
      const rect = range.getBoundingClientRect()
      const boxRect = container.getBoundingClientRect()

      let left = rect.left - boxRect.left + container.scrollLeft
      let top = rect.top - boxRect.top + container.scrollTop
      let height = rect.height
      let width = 9.5

      // Try to adapt the block cursor precisely to the current character width
      if (range.startContainer.nodeType === Node.TEXT_NODE) {
        const textNode = range.startContainer as Text
        const offset = range.startOffset
        if (offset < (textNode.textContent?.length || 0)) {
          const charRange = document.createRange()
          charRange.setStart(textNode, offset)
          charRange.setEnd(textNode, offset + 1)
          const charRect = charRange.getBoundingClientRect()
          if (charRect && charRect.height > 0) {
            left = charRect.left - boxRect.left + container.scrollLeft
            top = charRect.top - boxRect.top + container.scrollTop
            height = charRect.height
            width = Math.max(7, Math.round(charRect.width))
          }
        }
      }

      if (height <= 0) {
        const parent = sel.focusNode instanceof HTMLElement ? sel.focusNode : sel.focusNode?.parentElement
        if (parent) {
          const pRect = parent.getBoundingClientRect()
          if (pRect.height > 0) {
            left = pRect.left - boxRect.left + container.scrollLeft
            top = pRect.top - boxRect.top + container.scrollTop
            height = Math.min(24, Math.max(16, pRect.height))
          }
        }
      }

      height = Math.max(16, Math.round(height))
      width = Math.max(8, Math.round(width))
      return { visible: true, left, top, width, height }
    } catch {
      return { visible: false, left: 0, top: 0, width: 0, height: 0 }
    }
  }

  /**
   * Update the virtual cursor position and trail shape
   * @param sel current window selection
   * @param isVisual whether currently in visual selection mode
   */
  update(sel: Selection | null, isVisual: boolean): void {
    const body = visibleDocBody()
    const container = docScrollElement() || body

    if (!container || !body || !sel || (isVisual && !sel.isCollapsed)) {
      if (this.cursorEl) this.cursorEl.style.opacity = '0'
      if (this.trailEl) this.trailEl.style.opacity = '0'
      this.clearEffects()
      this.stopBlink()
      return
    }

    this.ensureContainer(container)
    if (!this.cursorEl || !this.trailEl) return

    const measure = this.measureSelection(sel, body, container)
    if (!measure.visible) {
      this.cursorEl.style.opacity = '0'
      this.trailEl.style.opacity = '0'
      this.clearEffects()
      this.stopBlink()
      this.hasPosition = false
      return
    }

    const { left, top, width, height } = measure

    // 1. First landing: ready instantly, no abrupt fly-across-screen animation or speed lines
    if (!this.hasPosition) {
      this.cursorEl.classList.add('moji-browse-cursor-no-transition')
      this.trailEl.classList.add('moji-browse-cursor-no-transition')

      this.cursorEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`
      this.cursorEl.style.width = `${Math.round(width)}px`
      this.cursorEl.style.height = `${Math.round(height)}px`
      this.cursorEl.style.opacity = '1'

      this.trailEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`
      this.trailEl.style.width = `${Math.round(width)}px`
      this.trailEl.style.height = `${Math.round(height)}px`
      this.trailEl.style.opacity = '0'

      this.lastLeft = left
      this.lastTop = top
      this.hasPosition = true

      this.resetBlink()
      requestAnimationFrame(() => {
        this.cursorEl?.classList.remove('moji-browse-cursor-no-transition')
        this.trailEl?.classList.remove('moji-browse-cursor-no-transition')
      })
      return
    }

    const dx = left - this.lastLeft
    const dy = top - this.lastTop
    const dist = Math.hypot(dx, dy)

    // 2. On effective displacement: fire high-energy speed lines aligned precisely with the travel path
    if (dist >= 4) {
      this.spawnSpeedEffects(container, this.lastLeft, this.lastTop, left, top, height, dx, dy, dist)
    }

    this.lastLeft = left
    this.lastTop = top

    // 3. Main cursor smooth quick response: remove the pulse blink immediately during movement, stay lit and clearly visible!
    this.cursorEl.classList.remove('moji-browse-cursor-no-transition')
    this.cursorEl.classList.remove('moji-browse-cursor-blink')
    this.cursorEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`
    this.cursorEl.style.width = `${Math.round(width)}px`
    this.cursorEl.style.height = `${Math.round(height)}px`
    this.cursorEl.style.opacity = '1'

    // 4. Trailing afterimage light band (slight lag forming a flowing tail wing)
    this.trailEl.classList.remove('moji-browse-cursor-no-transition')
    this.trailEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`
    this.trailEl.style.width = `${Math.round(width)}px`
    this.trailEl.style.height = `${Math.round(height)}px`
    this.trailEl.style.opacity = dist >= 4 ? '0.78' : '0'

    if (this.trailTimer !== null) window.clearTimeout(this.trailTimer)
    this.trailTimer = window.setTimeout(() => {
      if (this.trailEl) this.trailEl.style.opacity = '0'
    }, 260)

    // 5. Stay lit while moving; restore gentle fade-in/out blink after 450ms stillness
    this.resetBlink()
  }

  /** Clean up all DOM elements and timers */
  destroy(): void {
    this.stopBlink()
    if (this.trailTimer !== null) {
      window.clearTimeout(this.trailTimer)
      this.trailTimer = null
    }
    this.clearEffects()
    this.cursorEl?.remove()
    this.trailEl?.remove()
    this.cursorEl = null
    this.trailEl = null
    this.currentContainer = null
    this.hasPosition = false
  }
}
