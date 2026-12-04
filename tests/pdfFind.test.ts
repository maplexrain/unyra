import { describe, expect, it } from 'vitest'
import { buildPageText, concatTransform, findInPage, type PdfFindItem } from '../src/learn/pdfFind'

/** 一页 600×800：字号 10、基线分别落在 y=700 / 680 的两行 */
const page = { width: 600, height: 800 }
const item = (str: string, x: number, y: number, width: number, hasEOL = false): PdfFindItem => ({
  str,
  transform: [10, 0, 0, 10, x, y],
  width,
  height: 10,
  hasEOL,
})

describe('concatTransform', () => {
  it('与 pdf.js Util.transform 同序：视口翻转矩阵 × 文本矩阵', () => {
    const base = [1, 0, 0, -1, 0, page.height]
    const tx = concatTransform(base, [10, 0, 0, 10, 20, 700])
    // 平移 (20, 700) 翻转后落在 (20, 100)，缩放系数 10 保留
    expect(tx[0]).toBe(10)
    expect(tx[3]).toBe(-10)
    expect(tx[4]).toBe(20)
    expect(tx[5]).toBe(100)
  })
})

describe('buildPageText', () => {
  it('项之间不插分隔符，只有行尾补一个空格', () => {
    const built = buildPageText([item('Hello', 0, 700, 50), item('World', 60, 700, 50, true), item('下一行', 0, 680, 60)])
    expect(built.text).toBe('HelloWorld 下一行')
    expect(built.spans.map((s) => [s.start, s.end])).toEqual([
      [0, 5],
      [5, 10],
      [11, 14],
    ])
  })
})

describe('findInPage', () => {
  it('大小写不敏感，并能把命中换成归一化矩形', () => {
    const res = findInPage([item('Hello World', 40, 700, 100)], 'world', page)
    expect(res?.count).toBe(1)
    expect(res?.quads).toHaveLength(1)
    const q = res!.quads[0]!
    // x 从 40 起、总宽 100、命中在后 5 个字符：起点约 (40+100*6/11)/600
    expect(q.x).toBeGreaterThan(0.06)
    expect(q.x + q.width).toBeLessThan(0.25)
    // 顶边 = 基线(800-700) - 字高 10 → 90/800
    expect(q.y).toBeCloseTo(90 / 800, 4)
    expect(q.height).toBeCloseTo(10 / 800, 4)
  })

  it('中文词跨两个 item 时算一次命中、画两个矩形', () => {
    const res = findInPage([item('第一章', 0, 700, 30), item('绪论', 30, 700, 20)], '章绪', page)
    expect(res?.count).toBe(1)
    expect(res?.quads).toHaveLength(2)
  })

  it('同一 query 出现多次时逐次计数（允许重叠）', () => {
    const res = findInPage([item('aaaa', 0, 700, 40)], 'aa', page)
    expect(res?.count).toBe(3)
    expect(res?.quads).toHaveLength(3)
  })

  it('空 query、空页、找不到都回 null', () => {
    expect(findInPage([item('正文', 0, 700, 20)], '   ', page)).toBeNull()
    expect(findInPage([], '正文', page)).toBeNull()
    expect(findInPage([item('正文', 0, 700, 20)], '不存在的词', page)).toBeNull()
  })

  it('没有宽度或没有矩阵的项直接跳过，不影响同页其它项', () => {
    const broken: PdfFindItem = { str: '目标词', transform: undefined, width: 0 }
    const res = findInPage([broken, item('目标词', 0, 700, 30)], '目标', page)
    expect(res?.count).toBe(1)
    expect(res?.quads).toHaveLength(1)
  })
})
