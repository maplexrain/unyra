// @vitest-environment happy-dom
/**
 * 左侧节点列表的外观契约（2026-12-14 需求）：
 * 1. 面板本身透明，每一行自己带底色；
 * 2. 鼠标经过某一行时，在**行右侧**弹出说明「这个节点拿来干什么」的 tip；
 * 3. 换行换内容、移开稍后收起、按下（开始拖）立刻收起——tip 不能粘在画布上。
 */
import { readFileSync } from 'node:fs'
import { act, createElement, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CanvasPalette } from '../src/components/learn/structure/CanvasChrome'
import { PALETTE_TOP, PALETTE_FILE_ITEMS } from '../src/components/learn/structure/canvasTypes'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

const rowOf = (key: string): HTMLElement => {
  const row = host.querySelector(`[data-palette-top="${key}"]`) as HTMLElement | null
  if (!row) throw new Error('没有这一行：' + key)
  return row
}

/** React 的 onMouseEnter 由 mouseover 合成：relatedTarget 在外面才算「进入」 */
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

describe('左侧节点列表的悬停说明', () => {
  it('经过一级项时在右侧弹出这条节点的用处', () => {
    expect(tipEl()).toBeNull()
    hover(rowOf('video'))
    const tip = tipEl()
    expect(tip).not.toBeNull()
    expect(tip!.querySelector('.topo-palette-tip-title')!.textContent).toBe('视频')
    expect(tip!.querySelector('.topo-palette-tip-text')!.textContent).toBe(
      PALETTE_TOP.find((item) => item.key === 'video')!.hint,
    )
    // 贴在行的右侧：left = 行右缘 + 间距（happy-dom 的矩形全 0，所以就是间距本身）
    expect(Number.parseFloat(tip!.style.left)).toBeGreaterThan(0)
  })

  it('换到另一行就换成那一行的说明', () => {
    hover(rowOf('video'))
    hover(rowOf('directory'))
    const tip = tipEl()
    expect(tip!.querySelector('.topo-palette-tip-title')!.textContent).toBe('目录')
    expect(tip!.querySelector('.topo-palette-tip-text')!.textContent).toBe(
      PALETTE_TOP.find((item) => item.key === 'directory')!.hint,
    )
  })

  it('文件组的二级项也有自己的说明', () => {
    const sub = host.querySelector('[data-palette-preset="exam"]') as HTMLElement
    hover(sub)
    expect(tipEl()!.querySelector('.topo-palette-tip-text')!.textContent).toBe(
      PALETTE_FILE_ITEMS.find((item) => item.preset === 'exam')!.hint,
    )
  })

  it('移开后稍等才收起；按下开始拖时立刻收起', async () => {
    hover(rowOf('doc'))
    expect(tipEl()).not.toBeNull()
    leave(rowOf('doc'))
    // 宽限期里还在：相邻两行之间移动不该闪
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

describe('左侧节点列表的底色', () => {
  it('面板透明，底色落在每一行；tip 有自己的样式', () => {
    const css = readFileSync('src/styles/topology-chrome.css', 'utf8')
    const block = (selector: string): string => {
      const start = css.indexOf(selector + ' {')
      expect(start, '缺少样式块：' + selector).toBeGreaterThan(-1)
      return css.slice(start, css.indexOf('}', start))
    }
    expect(block('.topo-palette')).toContain('background: transparent')
    // 行不能还是 transparent——面板已经不兜底了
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
    // 拓扑浮层的层级写在 StructOverlay 的 z-[80] 上；tip 必须压过它，否则真机上会被画布吃掉
    const overlay = readFileSync('src/components/learn/workspace/StructOverlay.tsx', 'utf8')
    const overlayLine = overlay.split('\n').find((line) => line.includes('topo-overlay') && line.includes('z-['))!
    const overlayZ = Number(overlayLine.match(/z-\[(\d+)\]/)![1])
    expect(zOf('.topo-palette-tip')).toBeGreaterThan(overlayZ)
  })
})