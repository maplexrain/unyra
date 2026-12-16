/**
 * Ink snapping (ocrInkSnap): Paddle Spotting's model line boxes carry vertical padding; using them directly as line boxes would
 * inflate the font size and push the whole line down. A fake canvas locks down the two baselines: snap to real strokes, not neighboring lines.
 */
import { describe, expect, it } from 'vitest'
import { fitInkFontSize, snapLinesToInk } from '../src/lib/ocr/ocrInkSnap'
import type { OcrLineItem } from '../src/lib/native'

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Build a white-background black-rectangle canvas: implement only the getImageData snapLinesToInk uses */
function fakeCanvas(width: number, height: number, rects: Rect[]): HTMLCanvasElement {
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 255
    pixels[i + 1] = 255
    pixels[i + 2] = 255
    pixels[i + 3] = 255
  }
  for (const r of rects) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        const i = (y * width + x) * 4
        pixels[i] = 0
        pixels[i + 1] = 0
        pixels[i + 2] = 0
      }
    }
  }
  const ctx = {
    getImageData(x: number, y: number, w: number, h: number) {
      const data = new Uint8ClampedArray(w * h * 4)
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const src = ((y + py) * width + (x + px)) * 4
          const dst = (py * w + px) * 4
          data[dst] = pixels[src]
          data[dst + 1] = pixels[src + 1]
          data[dst + 2] = pixels[src + 2]
          data[dst + 3] = pixels[src + 3]
        }
      }
      return { data, width: w, height: h }
    },
  }
  return { width, height, getContext: () => ctx } as unknown as HTMLCanvasElement
}

const line = (bbox: OcrLineItem['bbox']): OcrLineItem => ({ text: '题干文字', bbox })

describe('fitInkFontSize', () => {
  it('按墨迹高度反推字号，而不是把行盒高度当字号', () => {
    // Title ink 24px tall → font size about 27.3; width 630 is ample, not squeezed down
    expect(fitInkFontSize('2024年下半年信息安全工程师考试上午真题', 630, 24)).toBeCloseTo(27.3, 1)
  })

  it('长行仍受宽度约束，避免透明文本横向溢出', () => {
    const size = fitInkFontSize('我国的国家标准《计算机信息系统安全保护等级划分准则》', 200, 24)
    expect(size).toBeLessThan(24)
  })
})

describe('snapLinesToInk', () => {
  it('把偏低/偏高的模型框吸到真实墨迹，并标记 inkBox', () => {
    const canvas = fakeCanvas(200, 100, [{ x: 40, y: 30, w: 80, h: 12 }])
    const [snapped] = snapLinesToInk(canvas, [
      line({ x: 0.15, y: 0.28, width: 0.45, height: 0.2 }),
    ])
    expect(snapped.inkBox).toBe(true)
    // Leave a 1px antialias margin on each side: 40→39, width 80→82
    expect(snapped.bbox.x).toBeCloseTo(0.195, 2)
    expect(snapped.bbox.y).toBeCloseTo(0.3, 2)
    expect(snapped.bbox.width).toBeCloseTo(0.41, 2)
    expect(snapped.bbox.height).toBeCloseTo(0.12, 2)
  })

  it('搜索区里有邻行时，只吸离框中心最近的一行', () => {
    const canvas = fakeCanvas(200, 100, [
      { x: 40, y: 10, w: 60, h: 12 },
      { x: 42, y: 50, w: 70, h: 12 },
    ])
    const [snapped] = snapLinesToInk(canvas, [
      line({ x: 0.15, y: 0.46, width: 0.45, height: 0.16 }),
    ])
    expect(snapped.bbox.y).toBeCloseTo(0.5, 2)
    expect(snapped.bbox.height).toBeCloseTo(0.12, 2)
  })

  it('空白区域不伪造墨迹：原样返回，不标 inkBox', () => {
    const canvas = fakeCanvas(200, 100, [])
    const original = line({ x: 0.1, y: 0.1, width: 0.3, height: 0.2 })
    const [snapped] = snapLinesToInk(canvas, [original])
    expect(snapped).toBe(original)
    expect(snapped.inkBox).toBeUndefined()
  })
})
