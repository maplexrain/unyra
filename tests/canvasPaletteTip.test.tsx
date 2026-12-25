// @vitest-environment happy-dom
/**
 * Appearance contract for the bottom node list (requirement redesign 2026-12-15):
 * 1. The panel itself is transparent; each row carries its own background;
 * 2. On hovering a row, a tip explaining "what this node is for" pops up above the row (the list
 *    sits at the bottom of the screen);
 * 3. Switching rows swaps content, leaving collapses after a delay, pressing (starting a drag)
 *    collapses at once — the tip must not stick to the canvas.
 */
import { readFileSync } from 'node:fs'
import { act, createElement, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CanvasPalette } from '../src/components/learn/structure/CanvasChrome'
import { PALETTE_TOP, PALETTE_FILE_ITEMS } from '../src/components/learn/structure/canvasTypes'
import { t } from '../src/i18n'

// The palette tables hold English source copy; the tip renders t(label) / t(hint) — the test pins
// the locale to zh (tests/setupLocale.ts), so every expectation goes through t() too.
const topLabel = (key: string) => t(PALETTE_TOP.find((item) => item.key === key)!.label)
const topHint = (key: string) => t(PALETTE_TOP.find((item) => item.key === key)!.hint)
const fileHint = (preset: string) => t(PALETTE_FILE_ITEMS.find((item) => item.preset === preset)!.hint)

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

const rowOf = (key: string): HTMLElement => {
  const row = host.querySelector(`[data-palette-top="${key}"]`) as HTMLElement | null
  if (!row) throw new Error('没有这一行：' + key)
  return row
}

/** React's onMouseEnter is synthesized from mouseover: relatedTarget outside counts as "entering" */
function hover(row: HTMLElement): void {
  act(() => {
    row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
  })
}

function leave(row: HTMLElement): void {
  act(() => {
    row.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
  })
}

const tipEl = (): HTMLElement | null => document.querySelector('[data-palette-tip]')

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(createElement(CanvasPalette, { paletteRef: createRef<HTMLDivElement>() })))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  document.querySelectorAll('[data-palette-tip]').forEach((el) => el.remove())
})

describe('底部节点列表的悬停说明', () => {
  it('经过一级项时在上方弹出这条节点的用处', () => {
    expect(tipEl()).toBeNull()
    hover(rowOf('video'))
    const tip = tipEl()
    expect(tip).not.toBeNull()
    expect(tip!.querySelector('.topo-palette-tip-title')!.textContent).toBe(topLabel('video'))
    expect(tip!.querySelector('.topo-palette-tip-text')!.textContent).toBe(topHint('video'))
    // Aligned to the row's horizontal center (happy-dom rects are all 0): left is clamped to "half the tip width + 8"
    expect(Number.parseFloat(tip!.style.left)).toBe(132)
    // Pop up upward: leave at least 90px at top for the tip to grow
    expect(Number.parseFloat(tip!.style.top)).toBe(90)
  })

  it('换到另一行就换成那一行的说明', () => {
    hover(rowOf('video'))
    hover(rowOf('directory'))
    const tip = tipEl()
    expect(tip!.querySelector('.topo-palette-tip-title')!.textContent).toBe(topLabel('directory'))
    expect(tip!.querySelector('.topo-palette-tip-text')!.textContent).toBe(topHint('directory'))
  })

  it('文件组的二级项也有自己的说明', () => {
    const sub = host.querySelector('[data-palette-preset="exam"]') as HTMLElement
    hover(sub)
    expect(tipEl()!.querySelector('.topo-palette-tip-text')!.textContent).toBe(fileHint('exam'))
  })

  it('移开后稍等才收起；按下开始拖时立刻收起', async () => {
    hover(rowOf('doc'))
    expect(tipEl()).not.toBeNull()
    leave(rowOf('doc'))
    // Still visible during the grace period: moving between two adjacent rows must not flash
    expect(tipEl()).not.toBeNull()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 220))
    })
    expect(tipEl()).toBeNull()

    hover(rowOf('doc'))
    expect(tipEl()).not.toBeNull()
    act(() => {
      rowOf('doc').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    })
    expect(tipEl()).toBeNull()
  })
})

describe('底部节点列表的底色', () => {
  it('面板透明，底色落在每一行；tip 有自己的样式', () => {
    const css = readFileSync('src/styles/topology-chrome.css', 'utf8')
    const block = (selector: string): string => {
      const start = css.indexOf(selector + ' {')
      expect(start, '缺少样式块：' + selector).toBeGreaterThan(-1)
      return css.slice(start, css.indexOf('}', start))
    }
    expect(block('.topo-palette')).toContain('background: transparent')
    // The row can no longer be transparent — the panel no longer provides the fallback background
    expect(block('.topo-palette-item')).toMatch(/background:\s*color-mix/)
    expect(css).toContain('.topo-palette-tip {')
  })

  it('tip 的层级高过拓扑浮层，否则挂在 body 上会被画布盖住', () => {
    const css = readFileSync('src/styles/topology-chrome.css', 'utf8')
    const zOf = (selector: string): number => {
      const start = css.indexOf(selector + ' {')
      expect(start, '缺少样式块：' + selector).toBeGreaterThan(-1)
      const block = css.slice(start, css.indexOf('}', start))
      const hit = block.match(/z-index:\s*(\d+)/)
      expect(hit, selector + ' 没有 z-index').not.toBeNull()
      return Number(hit![1])
    }
    // The topology overlay's level is on StructOverlay's z-[80]; the tip must sit above it, otherwise on real devices it gets eaten by the canvas
    const overlay = readFileSync('src/components/learn/workspace/StructOverlay.tsx', 'utf8')
    const overlayLine = overlay.split('\n').find((line) => line.includes('topo-overlay') && line.includes('z-['))!
    const overlayZ = Number(overlayLine.match(/z-\[(\d+)\]/)![1])
    expect(zOf('.topo-palette-tip')).toBeGreaterThan(overlayZ)
  })
})