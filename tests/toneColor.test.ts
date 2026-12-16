/**
 * Colors derived from node type: type character / file suffix → stable hue, then mixed
 * with the theme seal color. The same suffix must yield the same color on every card,
 * regardless of node load order.
 */
import { describe, expect, it } from 'vitest'
import {
  fileExtensionOf,
  fileTypeLabelOf,
  toneCssOf,
  toneHueOf,
  toneKeyOf,
  toneStyleOf,
} from '../src/components/learn/structure/structureView'
import type { CardView } from '../src/components/learn/structure/structureView'

const fileCard = (uuid: string, title: string, url: string): CardView =>
  ({
    uuid,
    kind: 'file',
    title,
    subtitle: '',
    x: 0,
    y: 0,
    file: { fileKind: 'local', url },
  }) as CardView

describe('文件后缀识别', () => {
  it('路径、地址、查询串与大小写都能取到后缀', () => {
    expect(fileExtensionOf('@files/第1章 函数.PDF')).toBe('pdf')
    expect(fileExtensionOf('https://x.com/a/b/notes.tex?raw=1#top')).toBe('tex')
    expect(fileExtensionOf('C:\\docs\\paper.docx')).toBe('docx')
    expect(fileExtensionOf('https://x.com/article')).toBe('')
  })
})

describe('类型派生色', () => {
  it('同后缀同色，不同后缀不同色', () => {
    const pdf1 = toneKeyOf(fileCard('a', '讲义.pdf', '@files/讲义.pdf'))
    const pdf2 = toneKeyOf(fileCard('b', '习题.pdf', '@files/习题.pdf'))
    const tex = toneKeyOf(fileCard('c', '源文件.tex', '@files/源文件.tex'))
    expect(pdf1).toBe(pdf2)
    expect(pdf1).not.toBe(tex)
    expect(toneHueOf(pdf1)).toBe(toneHueOf(pdf2))
    expect(toneHueOf(pdf1)).not.toBe(toneHueOf(tex))
    // Hues for common suffixes must be explicitly separated, not left to hash luck
    expect(toneHueOf(pdf1)).toBe(352)
    expect(toneHueOf(tex)).toBe(188)
    expect(Math.abs(toneHueOf(pdf1) - toneHueOf(tex))).toBeGreaterThan(120)
  })

  it('文件卡徽章使用真实后缀，而不是笼统的「文件」', () => {
    expect(fileTypeLabelOf(fileCard('a', '讲义.pdf', '@files/讲义.pdf'))).toBe('PDF')
    expect(fileTypeLabelOf(fileCard('b', '源文件.tex', '@files/源文件.tex'))).toBe('TEX')
    const noExt = { ...fileCard('c', '无后缀', ''), file: { fileKind: 'local', url: '' } }
    expect(fileTypeLabelOf(noExt as CardView)).toBe('FILE')
  })

  it('后缀优先，缺失时才退回 local / web', () => {
    expect(toneKeyOf(fileCard('a', '无后缀', '@files/无后缀'))).toBe('file.local')
    const web = { ...fileCard('b', '文章', 'https://x.com/a'), file: { fileKind: 'web', url: 'https://x.com/a' } }
    expect(toneKeyOf(web as CardView)).toBe('file.web')
  })

  it('颜色由类型色相与主题印章色混合得到', () => {
    const css = toneCssOf('file.pdf')
    expect(css).toContain('oklch(')
    expect(css).toContain('color-mix(in oklab')
    expect(css).toContain('var(--color-seal)')
    expect(toneStyleOf(fileCard('a', 'x.pdf', '@files/x.pdf'))['--tone']).toBe(css)
  })
})
