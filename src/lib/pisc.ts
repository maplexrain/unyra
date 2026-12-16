/**
 * Generic parameterized interactive teaching simulation card (```pisc)
 *
 * Syntax and rendering design:
 * - Parse time (renderNote): synchronously produce a square-cornered placeholder container HTML, record
 *   the encoded JS source and title; a custom title may accompany the ```pisc line
 *   (e.g. ```pisc 简谐振动受迫共振动态模拟);
 * - Visual and interaction rules:
 *   1. Pure square-cornered design (rounded-none): container and inner structure all no radius;
 *   2. No emoji: all states and control indicators drawn with refined vector SVG icons;
 *   3. Reset control: borderless, backgroundless, pure SVG rotation icon button;
 * - Mount time (hydratePisc): after DOM submission, instantiate a card-named HTMLCanvasElement per
 *   card instance, run it in a strictly restricted sandbox, allowed to draw on the canvas and listen
 *   to interaction events (pointerdown / pointermove / click, etc.);
 * - Sandbox protection:
 *   1. Static identifier interception (PISC_FORBIDDEN): block window, document, fetch, localStorage,
 *      Worker and other globals and network / storage APIs;
 *   2. Scope parameter shadowing: shadow high-risk globals as undefined and inject a safe restricted
 *      interface;
 *   3. Lifecycle and resource tracking: automatically track and clean up requestAnimationFrame,
 *      setTimeout, setInterval and card event listeners, preventing memory leaks and pointless
 *      background consumption.
 */

import { t } from '../i18n'
import type { FenceRenderContext } from './fenceContext'

/** Fence language id */
export const PISC_LANG = 'pisc'

/**
 * Simulation code safety static interception rules:
 * no direct access to external DOM/BOM globals, network requests, local storage, or multithreaded
 * Workers.
 */
export const PISC_FORBIDDEN =
  /\b(?:window|document|globalThis|parent|top|frames|localStorage|sessionStorage|indexedDB|cookie|fetch|XMLHttpRequest|WebSocket|Worker|SharedWorker|process|require|electron|navigator|location|history|eval|Function)\b/

/** Dangerous variable parameter-shadowing list (note: eval and arguments cannot be parameter names under strict mode; intercepted statically by PISC_FORBIDDEN) */
const SHADOW_VARS = [
  'window',
  'document',
  'globalThis',
  'top',
  'parent',
  'self',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'Worker',
  'SharedWorker',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'navigator',
  'location',
  'history',
  'process',
  'require',
]

/** Extended Canvas element interface with convenience interaction helpers */
export interface PiscCanvasElement extends HTMLCanvasElement {
  /** Get pointer-event coordinates in the canvas local coordinate system (0..width, 0..height) */
  getPointerPos(e: MouseEvent | TouchEvent | PointerEvent): { x: number; y: number }
  /** Whether the current host is in dark mode */
  readonly isDark: boolean
  /** Current simulation card's title */
  readonly cardTitle?: string
  /** Register the teardown callback on card unmount / reset */
  onDestroy?(cleanup: () => void): void
}

/** Check whether currently in dark mode */
export function isDarkModeActive(): boolean {
  if (typeof document === 'undefined') return false
  const root = document.documentElement
  const dataTheme = root.getAttribute('data-theme')
  if (
    dataTheme === 'dark' ||
    dataTheme === 'graphite' ||
    dataTheme === 'navy' ||
    dataTheme === 'contrast' ||
    dataTheme === 'black' ||
    dataTheme === 'cyber'
  ) {
    return true
  }
  if (root.classList.contains('dark')) return true
  if (dataTheme === 'system' || !dataTheme) {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  return false
}

/**
 * Error card shown on degradation (strict square-cornered style).
 */
export function piscFallback(message: string, source: string, ctx: FenceRenderContext): string {
  return (
    `<div class="moji-pisc moji-pisc-error">` +
    `<div class="moji-pisc-msg">${ctx.escape(message)}</div>` +
    `<pre><code>${ctx.escape(source.trim())}</code></pre>` +
    `</div>`
  )
}

/**
 * Convert a ```pisc [title] fence into placeholder HTML.
 * @param source code block body
 * @param ctx plugin context
 * @param info additional title on the fence line (e.g. the title in ```pisc 阻尼简谐振动)
 */
export function piscBlock(source: string, ctx: FenceRenderContext, info = ''): string {
  const raw = source.trim()
  const cleanTitle = (info ?? '').replace(/^["'“”](.*)["'“”]$/, '$1').trim()
  const displayTitle = cleanTitle || t('可交互仿真卡片')

  if (!raw) return piscFallback(t('仿真卡片代码为空'), source, ctx)
  if (PISC_FORBIDDEN.test(raw)) {
    return piscFallback(
      t('仿真代码含有受限的全局对象或网络 API（仅允许在 canvas 中进行绘图与交互）'),
      source,
      ctx,
    )
  }

  return (
    `<div class="moji-pisc" data-pisc="${ctx.attr(raw)}" data-pisc-title="${ctx.attr(displayTitle)}">` +
    `<div class="moji-pisc-head">` +
    `<div class="moji-pisc-title">` +
    `<svg class="moji-pisc-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
    `<line x1="4" y1="21" x2="4" y2="14"></line><line x1="4" y1="10" x2="4" y2="3"></line>` +
    `<line x1="12" y1="21" x2="12" y2="12"></line><line x1="12" y1="8" x2="12" y2="3"></line>` +
    `<line x1="20" y1="21" x2="20" y2="16"></line><line x1="20" y1="12" x2="20" y2="3"></line>` +
    `<line x1="1" y1="14" x2="7" y2="14"></line><line x1="9" y1="8" x2="15" y2="8"></line>` +
    `<line x1="17" y1="16" x2="23" y2="16"></line>` +
    `</svg>` +
    `<span class="moji-pisc-label">${ctx.escape(displayTitle)}</span>` +
    `</div>` +
    `<button type="button" class="moji-pisc-btn moji-pisc-reset-btn" title="${t('重置仿真')}">` +
    `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>` +
    `<path d="M3 3v5h5"></path>` +
    `</svg>` +
    `</button>` +
    `</div>` +
    `<div class="moji-pisc-stage">` +
    `<canvas class="moji-pisc-canvas" width="640" height="360"></canvas>` +
    `</div>` +
    `<div class="moji-pisc-status"></div>` +
    `</div>`
  )
}

/**
 * Run simulation code in a controlled sandbox.
 * @returns teardown and resource cleanup function
 */
export function runPiscSandbox(
  card: PiscCanvasElement,
  code: string,
  onError?: (err: Error) => void,
): () => void {
  // Resource and listener tracking table
  const activeRafs = new Set<number>()
  const activeTimeouts = new Set<number>()
  const activeIntervals = new Set<number>()
  const trackedListeners: Array<{
    type: string
    listener: EventListenerOrEventListenerObject
    options?: boolean | AddEventListenerOptions
  }> = []

  let customDestroy: (() => void) | undefined

  // Mount helper methods
  card.getPointerPos = (e: MouseEvent | TouchEvent | PointerEvent) => {
    const rect = card.getBoundingClientRect()
    const scaleX = rect.width > 0 ? card.width / rect.width : 1
    const scaleY = rect.height > 0 ? card.height / rect.height : 1

    let clientX = 0
    let clientY = 0

    if ('clientX' in e && typeof e.clientX === 'number') {
      clientX = e.clientX
      clientY = e.clientY
    } else if ('touches' in e && e.touches.length > 0) {
      clientX = e.touches[0].clientX
      clientY = e.touches[0].clientY
    }

    return {
      x: Math.max(0, Math.min(card.width, (clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(card.height, (clientY - rect.top) * scaleY)),
    }
  }

  Object.defineProperty(card, 'isDark', {
    get: isDarkModeActive,
    configurable: true,
  })

  card.onDestroy = (fn: () => void) => {
    customDestroy = fn
  }

  // Hijack addEventListener for unified removal
  const origAddEventListener = card.addEventListener.bind(card)
  const origRemoveEventListener = card.removeEventListener.bind(card)

  card.addEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => {
    trackedListeners.push({ type, listener, options })
    origAddEventListener(type, listener, options)
  }

  // Safe, controlled async / timer scheduling
  const safeRAF = (cb: FrameRequestCallback): number => {
    if (typeof window === 'undefined') return 0
    const id = window.requestAnimationFrame((time) => {
      activeRafs.delete(id)
      cb(time)
    })
    activeRafs.add(id)
    return id
  }

  const safeCAF = (id: number): void => {
    if (typeof window === 'undefined') return
    activeRafs.delete(id)
    window.cancelAnimationFrame(id)
  }

  const safeSetTimeout = (handler: TimerHandler, timeout?: number, ...args: unknown[]): number => {
    if (typeof window === 'undefined') return 0
    const id = window.setTimeout(
      (...a: unknown[]) => {
        activeTimeouts.delete(id)
        if (typeof handler === 'function') handler(...a)
      },
      timeout,
      ...args,
    )
    activeTimeouts.add(id)
    return id
  }

  const safeClearTimeout = (id: number): void => {
    if (typeof window === 'undefined') return
    activeTimeouts.delete(id)
    window.clearTimeout(id)
  }

  const safeSetInterval = (handler: TimerHandler, timeout?: number, ...args: unknown[]): number => {
    if (typeof window === 'undefined') return 0
    const id = window.setInterval(handler, timeout, ...args)
    activeIntervals.add(id)
    return id
  }

  const safeClearInterval = (id: number): void => {
    if (typeof window === 'undefined') return
    activeIntervals.delete(id)
    window.clearInterval(id)
  }

  const safeConsole = {
    log: (...args: unknown[]) => console.log('[pisc]', ...args),
    info: (...args: unknown[]) => console.info('[pisc]', ...args),
    warn: (...args: unknown[]) => console.warn('[pisc]', ...args),
    error: (...args: unknown[]) => console.error('[pisc]', ...args),
  }

  const safePerformance = {
    now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  }

  let returnedCleanup: unknown

  try {
    const paramNames = [
      'card',
      ...SHADOW_VARS,
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'console',
      'performance',
      `"use strict";\n${code}`,
    ]
    // Build the sandbox executor: given the card, bind all high-risk globals to undefined, inject controlled safe APIs
    const runner = new Function(...paramNames)
    const undefinedShadows = SHADOW_VARS.map(() => undefined)

    returnedCleanup = runner.call(
      card,
      card,
      ...undefinedShadows,
      safeRAF,
      safeCAF,
      safeSetTimeout,
      safeClearTimeout,
      safeSetInterval,
      safeClearInterval,
      safeConsole,
      safePerformance,
    )
  } catch (err) {
    const errorObj = err instanceof Error ? err : new Error(String(err))
    onError?.(errorObj)
  }

  // Resource cleanup closure
  return () => {
    // 1. Remove canvas event listeners
    for (const { type, listener, options } of trackedListeners) {
      try {
        origRemoveEventListener(type, listener, options)
      } catch {}
    }
    trackedListeners.length = 0

    // 2. Clean up animations and timers
    if (typeof window !== 'undefined') {
      for (const id of activeRafs) window.cancelAnimationFrame(id)
      for (const id of activeTimeouts) window.clearTimeout(id)
      for (const id of activeIntervals) window.clearInterval(id)
    }
    activeRafs.clear()
    activeTimeouts.clear()
    activeIntervals.clear()

    // 3. Run the user's custom cleanup function
    if (typeof returnedCleanup === 'function') {
      try {
        returnedCleanup()
      } catch {}
    }
    if (typeof customDestroy === 'function') {
      try {
        customDestroy()
      } catch {}
    }
  }
}

/**
 * Mount every interactive simulation card (```pisc) inside the root node.
 */
export function hydratePisc(root: HTMLElement): () => void {
  const cleanups: Array<() => void> = []
  const cards = Array.from(root.querySelectorAll<HTMLElement>('.moji-pisc[data-pisc]'))

  for (const container of cards) {
    if (container.dataset.hydrated === 'true') continue
    container.dataset.hydrated = 'true'

    const rawCode = container.getAttribute('data-pisc')
    if (!rawCode) continue

    let code = ''
    try {
      code = decodeURIComponent(rawCode)
    } catch {
      code = rawCode
    }

    const rawTitle = container.getAttribute('data-pisc-title')
    let title = ''
    if (rawTitle) {
      try {
        title = decodeURIComponent(rawTitle)
      } catch {
        title = rawTitle
      }
    }

    const canvas = container.querySelector<PiscCanvasElement>('canvas.moji-pisc-canvas')
    const statusEl = container.querySelector<HTMLElement>('.moji-pisc-status')
    const resetBtn = container.querySelector<HTMLButtonElement>('.moji-pisc-reset-btn')

    if (!canvas) continue

    if (title) {
      Object.defineProperty(canvas, 'cardTitle', {
        value: title,
        writable: false,
        configurable: true,
      })
    }

    let instanceCleanup: (() => void) | null = null

    const startInstance = () => {
      // Stop the previous instance
      if (instanceCleanup) {
        instanceCleanup()
        instanceCleanup = null
      }

      // Reset state and canvas drawing area
      if (statusEl) statusEl.innerHTML = ''
      const ctx = canvas.getContext?.('2d')
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height)
      }

      instanceCleanup = runPiscSandbox(canvas, code, (err) => {
        if (statusEl) {
          statusEl.innerHTML =
            `<div class="moji-pisc-msg">${t('仿真脚本执行异常: {0}', err.message)}</div>`
        }
      })
    }

    startInstance()

    if (resetBtn) {
      const onResetClick = (e: MouseEvent) => {
        e.preventDefault()
        startInstance()
      }
      resetBtn.addEventListener('click', onResetClick)
      cleanups.push(() => {
        resetBtn.removeEventListener('click', onResetClick)
        if (instanceCleanup) instanceCleanup()
      })
    } else {
      cleanups.push(() => {
        if (instanceCleanup) instanceCleanup()
      })
    }
  }

  return () => {
    for (const cleanup of cleanups) {
      try {
        cleanup()
      } catch {}
    }
  }
}

/**
 * PISC syntax guide for the teaching agent (used in the system prompt and guides).
 */
export const PISC_SYNTAX_GUIDE = `通用参数化可交互教学仿真卡片（PISC）：用三个反引号 + pisc 编写自包含的交互式动态仿真画布，支持在同一行后直接指定卡片标题。
- 语法格式：
\`\`\`pisc [自定义卡片标题，可选]
// card 为传入的 HTMLCanvasElement 实例，默认尺寸 640x360
const ctx = card.getContext('2d');
// 在 canvas 内部进行纯图形绘制与事件交互
\`\`\`
- 标题语法示例：
  · \`\`\`pisc 简谐振动受迫共振动态模拟\`\`\`
  · \`\`\`pisc 快速排序双指针分区演化过程\`\`\`
  · \`\`\`pisc Lotka-Volterra 捕食者与猎物相空间周期\`\`\`
- 运行机制与沙盒边界：
  · 传入名为 card 的 canvas 实例（this 亦指向 card）；
  · 代码运行在严格受限的沙盒中，**严禁使用任何 emoji 图标，严禁访问 window / document / DOM 外部节点 / 网络与本地存储 API**；
  · 仅允许在 card 提供的 canvas 画布上使用 Canvas 2D API 绘图，并通过 card.addEventListener 监听鼠标/触控交互（如 pointerdown, pointermove, pointerup, click）；
  · 便捷辅助：可调用 card.getPointerPos(e) 精确换算鼠标/触控在画布局部坐标系（0..width, 0..height）中的坐标；读取 card.isDark 获知当前是否为深色主题；读取 card.cardTitle 获知卡片标题；
  · 支持标准的 requestAnimationFrame、cancelAnimationFrame、setTimeout、setInterval 以及 Math、Date、Array 等标准语言特性；
  · 支持返回清理函数（或设置 card.onDestroy = fn）在卡片重置/卸载时清理资源。
- 泛化应用场景：任何需要直观可交互教学、打破抽象认知壁垒的场景——物理动力学与轨道、算法执行演化、数据结构动态操作、极限与切线逼近、概率与博弈均衡、种群演化等；学习者「调一调参数、拖一拖节点、直观看到结果变化」的场合主动引入。
- 界面规范：卡片与内部元素纯直角（无圆角）；在 canvas 内直接绘制简洁的参数滑块、开关或可拖拽控制点，标注参数数值与单位。`
