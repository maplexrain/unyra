import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import type { Extension } from '@codemirror/state'

interface CursorMeasure {
  visible: boolean
  left: number
  top: number
  height: number
  width: number
  isBlock: boolean
}

/**
 * Authoritative detection of whether Vim wide-block caret mode is currently on:
 * the Vim state machine's authoritative state takes precedence, fully eliminating
 * pattern-recognition lag caused by residual async DOM nodes.
 */
export function checkIsBlockCursor(view: EditorView): boolean {
  const cm = (view as any).cm
  if (cm?.state?.vim) {
    // When Vim is in Insert mode and Overwrite replace mode is off, authoritatively classify as a thin caret
    if (cm.state.vim.insertMode && !cm.state.overwrite) {
      return false
    }
    // Wide block caret in Normal / Visual / Replace mode
    return true
  }
  // Fallback detection when Vim is disabled
  const fatCursor = view.dom.querySelector('.cm-fat-cursor') as HTMLElement | null
  return Boolean(
    fatCursor ||
    (view.scrollDOM.classList.contains('cm-vimMode') && !view.dom.querySelector('.cm-cursor'))
  )
}

/**
 * Virtual-cursor plugin with smooth direct translation and speed-line afterimage:
 * 1. Strictly use CodeMirror 6's requestMeasure mechanism for layout reads and writes;
 * 2. The main caret responds smoothly and fast, wearing a flowing trail follower right
 *    behind;
 * 3. On movement, emit high-energy speed lines across the movement path, together
 *    with a starting-point dissipating ghost echo, for an anime-style sprint and
 *    velocity light-and-shadow typing feel;
 * 4. Fully hide the browser native caret and native jumpy caret, avoiding any visual
 *    overlap interference.
 */
class SmoothCursorPlugin {
  readonly view: EditorView
  private cursorEl: HTMLDivElement
  private trailEl: HTMLDivElement
  private effectPool: HTMLDivElement[] = []
  private blinkTimer: number | null = null
  private trailTimer: number | null = null
  private boundCm: any = null
  private lastLeft = 0
  private lastTop = 0
  private lastHeight = 18
  private lastWidth = 2.5
  private lastIsBlock = false
  private hasPosition = false

  private onVimModeChange = (ev?: { mode?: string; subMode?: string }) => {
    // On receiving a Vim mode-switch event, update the caret DOM form synchronously at the 0th millisecond, fully eliminating switch lag
    if (ev?.mode === 'insert') {
      this.cursorEl.classList.remove('cm-cursor-block')
      this.cursorEl.style.width = '2.5px'
      this.trailEl.style.opacity = '0'
      this.lastIsBlock = false
    } else if (ev?.mode === 'normal' || ev?.mode === 'visual' || ev?.mode === 'replace') {
      this.cursorEl.classList.add('cm-cursor-block')
      this.lastIsBlock = true
    }
    this.scheduleMeasure()
    queueMicrotask(() => this.scheduleMeasure())
  }

  private ensureVimListener(): void {
    const cm = (this.view as any).cm
    if (cm && cm !== this.boundCm && typeof cm.on === 'function') {
      this.cleanupVimListener()
      this.boundCm = cm
      try {
        cm.on('vim-mode-change', this.onVimModeChange)
        cm.on('vim-command-done', this.onVimModeChange)
      } catch {
        // Safety fallback
      }
    }
  }

  private cleanupVimListener(): void {
    if (this.boundCm && typeof this.boundCm.off === 'function') {
      try {
        this.boundCm.off('vim-mode-change', this.onVimModeChange)
        this.boundCm.off('vim-command-done', this.onVimModeChange)
      } catch {
        // Safety fallback
      }
      this.boundCm = null
    }
  }

  private onKeyDown = (e: KeyboardEvent) => {
    this.ensureVimListener()
    const k = e.key
    // When pressing common Vim mode-switch keys, complete the form switch and quick settling at the very front of the keypress
    if (
      k === 'i' ||
      k === 'I' ||
      k === 'a' ||
      k === 'A' ||
      k === 'o' ||
      k === 'O' ||
      k === 's' ||
      k === 'S' ||
      k === 'c' ||
      k === 'C'
    ) {
      const cm = (this.view as any).cm
      if (cm?.state?.vim && !cm.state.vim.insertMode) {
        this.cursorEl.classList.remove('cm-cursor-block')
        this.cursorEl.style.width = '2.5px'
        this.trailEl.style.opacity = '0'
        this.lastIsBlock = false
      }
      queueMicrotask(() => this.scheduleMeasure())
      requestAnimationFrame(() => this.scheduleMeasure())
    } else if (k === 'Escape') {
      const cm = (this.view as any).cm
      if (cm?.state?.vim && cm.state.vim.insertMode) {
        this.cursorEl.classList.add('cm-cursor-block')
        this.lastIsBlock = true
      }
      queueMicrotask(() => this.scheduleMeasure())
      requestAnimationFrame(() => this.scheduleMeasure())
    }
  }

  private measureReq = {
    read: (view: EditorView): CursorMeasure => {
      const sel = view.state.selection.main
      // Whether a single-point caret or a multi-character selection (mouse drag, Shift extend, Vim Visual mode),
      // the virtual caret always follows the active endpoint (sel.head) for precise placement, form adaptation, and smooth movement
      this.ensureVimListener()
      const isBlock = checkIsBlockCursor(view)

      const coords = view.coordsAtPos(sel.head)
      if (!coords) {
        if (this.hasPosition) {
          return {
            visible: true,
            left: this.lastLeft,
            top: this.lastTop,
            height: this.lastHeight,
            width: this.lastWidth,
            isBlock: this.lastIsBlock,
          }
        }
        requestAnimationFrame(() => this.scheduleMeasure())
        return { visible: false, left: 0, top: 0, height: 0, width: 2.5, isBlock: false }
      }

      const scrollerRect = view.scrollDOM.getBoundingClientRect()
      const left = coords.left - scrollerRect.left + view.scrollDOM.scrollLeft
      const top = coords.top - scrollerRect.top + view.scrollDOM.scrollTop
      const height = Math.max(14, coords.bottom - coords.top)

      let width = 2.5
      if (isBlock) {
        const fatCursor = view.dom.querySelector('.cm-fat-cursor') as HTMLElement | null
        if (fatCursor && fatCursor.offsetWidth > 4) {
          width = fatCursor.offsetWidth
        } else if (sel.head < view.state.doc.length) {
          const nextCoords = view.coordsAtPos(sel.head + 1)
          if (nextCoords && nextCoords.left > coords.left) {
            width = Math.max(8, nextCoords.left - coords.left)
          } else {
            const char = view.state.doc.sliceString(sel.head, sel.head + 1)
            width = /[\u4e00-\u9fa5\u3000-\u303f\uff01-\uff5e]/.test(char) ? 16 : 9.5
          }
        } else {
          width = 9.5
        }
      }

      return { visible: true, left, top, height, width, isBlock }
    },
    write: (measure: CursorMeasure) => {
      if (!measure.visible) {
        this.cursorEl.style.opacity = '0'
        this.trailEl.style.opacity = '0'
        this.clearEffects()
        this.stopBlink()
        this.hasPosition = false
        return
      }

      const { left, top, height, width, isBlock } = measure
      this.lastHeight = height
      this.lastWidth = width
      this.lastIsBlock = isBlock

      // First appearance (or recovery from no focus): land instantly, no screen-wide slide or speed lines
      if (!this.hasPosition) {
        this.cursorEl.classList.add('cm-cursor-no-transition')
        this.trailEl.classList.add('cm-cursor-no-transition')

        this.cursorEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`
        this.cursorEl.style.height = `${Math.round(height)}px`
        this.cursorEl.style.width = `${Math.round(width)}px`
        this.cursorEl.classList.toggle('cm-cursor-block', isBlock)

        this.trailEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`
        this.trailEl.style.height = `${Math.round(height)}px`
        this.trailEl.style.width = `${Math.round(width)}px`
        this.trailEl.classList.toggle('cm-cursor-block', isBlock)

        this.lastLeft = left
        this.lastTop = top
        this.hasPosition = true
        this.cursorEl.style.opacity = this.view.hasFocus ? '1' : '0.45'
        this.trailEl.style.opacity = '0'

        this.resetBlink()
        requestAnimationFrame(() => {
          this.cursorEl.classList.remove('cm-cursor-no-transition')
          this.trailEl.classList.remove('cm-cursor-no-transition')
        })
        return
      }

      const dx = left - this.lastLeft
      const dy = top - this.lastTop
      const dist = Math.hypot(dx, dy)

      // When there's valid movement: emit speed lines precisely aligned to the movement path
      if (dist >= 4 && this.view.hasFocus) {
        this.spawnSpeedEffects(this.lastLeft, this.lastTop, left, top, height, dx, dy, dist)
      }

      // Whatever the movement distance (typing, click, cross-line/cross-segment jump, Vim shortcut), the main caret and follower band both glide smoothly
      this.lastLeft = left
      this.lastTop = top

      this.cursorEl.classList.remove('cm-cursor-no-transition')
      this.cursorEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`
      this.cursorEl.style.height = `${Math.round(height)}px`
      this.cursorEl.style.width = `${Math.round(width)}px`
      this.cursorEl.classList.toggle('cm-cursor-block', isBlock)
      this.cursorEl.style.opacity = this.view.hasFocus ? '1' : '0.45'

      // Trail band (slightly lagging and width-matched, forming a flowing light-arc trail)
      this.trailEl.classList.remove('cm-cursor-no-transition')
      this.trailEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`
      this.trailEl.style.height = `${Math.round(height)}px`
      this.trailEl.style.width = `${Math.round(width)}px`
      this.trailEl.classList.toggle('cm-cursor-block', isBlock)
      // In Insert mode or a mode switch with no obvious movement, the trail immediately returns to zero, keeping the thin caret clean; block-mode movement gets a full, bright trailing wing
      this.trailEl.style.opacity =
        this.view.hasFocus && dist >= 4 ? (isBlock ? '0.78' : '0.7') : '0'

      if (this.trailTimer !== null) window.clearTimeout(this.trailTimer)
      this.trailTimer = window.setTimeout(() => {
        this.trailEl.style.opacity = '0'
      }, 260)

      // Stay lit while moving; after resting, restore an elegant fade-in/out blink
      this.resetBlink()
    },
  }

  /** Generate a high-energy speed line precisely aligned to the movement path */
  private spawnSpeedEffects(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    height: number,
    _dx: number,
    _dy: number,
    dist: number,
  ): void {
    // Cap the pool at 8 elements to avoid explosion and buildup
    if (this.effectPool.length >= 8) {
      const oldest = this.effectPool.shift()
      oldest?.remove()
    }

    // Use the caret's vertical center exactly as the speed line's start and end
    const centerY0 = y0 + height / 2 - 1
    const centerY1 = y1 + height / 2 - 1
    const lineDx = x1 - x0
    const lineDy = centerY1 - centerY0
    const lineDist = Math.hypot(lineDx, lineDy)
    const angle = (Math.atan2(lineDy, lineDx) * 180) / Math.PI

    // 1. Speed-line outer container: solely responsible for precise coordinate translate3d and rotate positioning; no keyframe transform, so coordinates are never washed away
    const speedLine = document.createElement('div')
    speedLine.className = 'cm-smooth-speed-line'
    speedLine.setAttribute('aria-hidden', 'true')
    speedLine.style.width = `${Math.max(8, Math.round(lineDist))}px`
    speedLine.style.transform = `translate3d(${Math.round(x0)}px, ${Math.round(centerY0)}px, 0) rotate(${angle}deg)`

    // 2. Inner main light ray: dashes along the X axis at high speed in the container's coordinate system and dissipates
    const streak = document.createElement('div')
    streak.className = 'cm-smooth-speed-line-streak'
    speedLine.appendChild(streak)

    // 3. When the movement span is large (e.g. cross-word jump or click), append a parallel secondary thin light line for anime-level speed-line layering
    if (dist >= 32) {
      const subStreak = document.createElement('div')
      subStreak.className = 'cm-smooth-speed-line-streak cm-smooth-speed-substreak'
      speedLine.appendChild(subStreak)
    }

    this.view.scrollDOM.appendChild(speedLine)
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

  private onFocusIn = () => {
    this.cursorEl.style.opacity = '1'
    this.scheduleMeasure()
  }
  private onFocusOut = (e: FocusEvent) => {
    const related = e.relatedTarget as Node | null
    if (related && this.view.dom.contains(related)) return
    // On blur, keep an elegant translucent (0.45) constant presence; never hidden, so the user always knows where the caret is
    this.cursorEl.style.opacity = '0.45'
    this.trailEl.style.opacity = '0'
    this.clearEffects()
    this.stopBlink()
  }
  private onScroll = () => this.scheduleMeasure()

  constructor(view: EditorView) {
    this.view = view

    // 1. Follower afterimage band (slightly wider than the main caret, lagging behind as a velocity light trail)
    this.trailEl = document.createElement('div')
    this.trailEl.className = 'cm-smooth-cursor-trail cm-cursor-no-transition'
    this.trailEl.setAttribute('aria-hidden', 'true')
    this.trailEl.style.opacity = '0'
    this.view.scrollDOM.appendChild(this.trailEl)

    // 2. Main virtual smooth caret
    this.cursorEl = document.createElement('div')
    this.cursorEl.className = 'cm-smooth-virtual-cursor cm-cursor-no-transition'
    this.cursorEl.setAttribute('aria-hidden', 'true')
    this.cursorEl.style.opacity = '0'
    this.view.scrollDOM.appendChild(this.cursorEl)

    this.view.dom.addEventListener('focusin', this.onFocusIn)
    this.view.dom.addEventListener('focusout', this.onFocusOut)
    this.view.dom.addEventListener('keydown', this.onKeyDown, { capture: true })
    this.view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true })

    this.ensureVimListener()
    this.scheduleMeasure()
    // Re-calibrate when layout finishes asynchronously
    requestAnimationFrame(() => this.scheduleMeasure())
  }

  update(update: ViewUpdate): void {
    this.ensureVimListener()
    const curIsBlock = checkIsBlockCursor(this.view)
    if (
      update.docChanged ||
      update.selectionSet ||
      update.geometryChanged ||
      update.viewportChanged ||
      update.focusChanged ||
      curIsBlock !== this.lastIsBlock
    ) {
      this.scheduleMeasure()
    }
  }

  private scheduleMeasure(): void {
    this.view.requestMeasure(this.measureReq)
  }

  private resetBlink(): void {
    this.stopBlink()
    this.cursorEl.classList.remove('cm-cursor-blink')
    this.blinkTimer = window.setTimeout(() => {
      if (this.view.hasFocus && this.view.state.selection.main.empty) {
        this.cursorEl.classList.add('cm-cursor-blink')
      }
    }, 450)
  }

  private stopBlink(): void {
    if (this.blinkTimer !== null) {
      window.clearTimeout(this.blinkTimer)
      this.blinkTimer = null
    }
  }

  destroy(): void {
    this.stopBlink()
    if (this.trailTimer !== null) {
      window.clearTimeout(this.trailTimer)
      this.trailTimer = null
    }
    this.clearEffects()
    this.cleanupVimListener()
    this.view.dom.removeEventListener('focusin', this.onFocusIn)
    this.view.dom.removeEventListener('focusout', this.onFocusOut)
    this.view.dom.removeEventListener('keydown', this.onKeyDown, { capture: true })
    this.view.scrollDOM.removeEventListener('scroll', this.onScroll)
    this.cursorEl.remove()
    this.trailEl.remove()
  }
}

const smoothCursorBaseTheme = EditorView.baseTheme({
  // Speed-line container: solely absolute positioning and angle rotation, no keyframe transform, coordinates never washed away by animation
  '.cm-smooth-speed-line': {
    position: 'absolute',
    top: 0,
    left: 0,
    height: '2px',
    pointerEvents: 'none',
    zIndex: 96,
    transformOrigin: '0 50%',
    contain: 'layout paint style',
    willChange: 'transform',
  },
  // Main speed-line ray: dashes along the X axis at high speed in the container's coordinate system and dissipates, for strong velocity and movement inertia
  '.cm-smooth-speed-line-streak': {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
    borderRadius: '1px',
    transformOrigin: '0 50%',
    background:
      'linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--color-seal, #38bdf8) 60%, transparent) 25%, var(--color-seal, #38bdf8) 85%, #ffffff 100%)',
    boxShadow:
      '0 0 6px var(--color-seal, #38bdf8), 0 0 10px color-mix(in srgb, var(--color-seal, #38bdf8) 70%, transparent)',
    animation: 'cm-speed-line-streak 190ms cubic-bezier(0.12, 0.9, 0.25, 1) forwards',
  },
  // Secondary speed line: shifted 3px up, thinner and more translucent, for anime-level speed-line burst
  '.cm-smooth-speed-substreak': {
    top: '-3px',
    height: '1px',
    opacity: '0.6',
    background:
      'linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--color-seal, #38bdf8) 40%, transparent) 30%, var(--color-seal, #38bdf8) 90%)',
    animation: 'cm-speed-line-streak 170ms cubic-bezier(0.12, 0.9, 0.25, 1) forwards',
  },
  '@keyframes cm-speed-line-streak': {
    '0%': {
      opacity: '0.95',
      transform: 'scaleX(0.15)',
    },
    '30%': {
      opacity: '1',
      transform: 'scaleX(1)',
    },
    '100%': {
      opacity: '0',
      transform: 'scaleX(1.04)',
    },
  },
  // Follower trail: slightly lagging, dragging a mercury-like flowing light velocity feel during movement; form switch responds instantly (70ms)
  '.cm-smooth-cursor-trail': {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '3px',
    backgroundColor: 'color-mix(in srgb, var(--color-seal, #38bdf8) 50%, transparent)',
    borderRadius: '1.5px',
    pointerEvents: 'none',
    zIndex: 98,
    contain: 'layout paint style',
    willChange: 'transform, height, width, opacity',
    transition:
      'transform 240ms cubic-bezier(0.12, 0.85, 0.22, 1), width 70ms ease, border-radius 70ms ease, height 120ms ease, opacity 140ms ease',
    boxShadow: '0 0 8px color-mix(in srgb, var(--color-seal, #38bdf8) 60%, transparent)',
  },
  // Wide-block mode trail: same width as the main wide caret, a high-quality wide-block light movement afterimage
  '.cm-smooth-cursor-trail.cm-cursor-block': {
    backgroundColor: 'color-mix(in srgb, var(--color-seal, #38bdf8) 65%, transparent)',
    borderRadius: '2px',
    boxShadow: '0 0 14px color-mix(in srgb, var(--color-seal, #38bdf8) 70%, transparent)',
  },
  // Main virtual smooth caret: movement is a smooth direct translation; form (wide/thin) switches instantly and cleanly (70ms)
  '.cm-smooth-virtual-cursor': {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '2.5px',
    backgroundColor: 'var(--color-seal, #38bdf8)',
    borderRadius: '1.25px',
    pointerEvents: 'none',
    zIndex: 99,
    contain: 'layout paint style',
    willChange: 'transform, height, width',
    transition:
      'transform 200ms cubic-bezier(0.18, 0.95, 0.25, 1), width 70ms ease, border-radius 70ms ease, height 120ms ease, opacity 100ms ease',
    boxShadow: '0 0 8px color-mix(in srgb, var(--color-seal, #38bdf8) 70%, transparent)',
  },
  // Vim wide-block main caret: covers the target character, 2px rounded corners, with a high-energy faint-glow shadow
  '.cm-smooth-virtual-cursor.cm-cursor-block': {
    backgroundColor: 'color-mix(in srgb, var(--color-seal, #38bdf8) 75%, transparent)',
    borderRadius: '2px',
    boxShadow: '0 0 10px color-mix(in srgb, var(--color-seal, #38bdf8) 60%, transparent)',
  },
  '.cm-cursor-no-transition': {
    transition: 'none !important',
  },
  '@keyframes cm-virtual-cursor-pulse': {
    '0%, 100%': { opacity: 1 },
    '50%': { opacity: 0 },
  },
  '.cm-smooth-virtual-cursor.cm-cursor-blink': {
    animation: 'cm-virtual-cursor-pulse 1.06s ease-in-out infinite',
  },
  // Fully hide the browser native caret, CodeMirror mutation caret, and Vim static fat-cursor; the smooth virtual caret owns rendering exclusively, eliminating double-caret conflict
  '.cm-content': {
    caretColor: 'transparent !important',
  },
  '.cm-cursor, .cm-dropCursor': {
    opacity: '0 !important',
    visibility: 'hidden !important',
  },
  '.cm-fat-cursor': {
    opacity: '0 !important',
    background: 'transparent !important',
    border: 'none !important',
    outline: 'none !important',
    boxShadow: 'none !important',
    color: 'transparent !important',
    pointerEvents: 'none !important',
  },
})

/** Export the smooth virtual cursor extension */
export function smoothCursor(): Extension {
  return [ViewPlugin.fromClass(SmoothCursorPlugin), smoothCursorBaseTheme]
}
