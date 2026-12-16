import { describe, expect, it } from 'vitest'
import {
  PDF_CMAP_URL,
  PDF_DOC_ROUTE,
  PDF_FONT_URL,
  PDF_ICC_URL,
  PDF_WASM_URL,
  absolutePdfPath,
  pdfDocUrl,
  pdfResourceUrls,
} from '../src/learn/pdfSource'

describe('pdfDocUrl', () => {
  it('反斜杠统一成斜杠并整体编码：盘符与中文路径都不破坏 URL', () => {
    const url = pdfDocUrl('C:\\Users\\张三\\论文\\第一章.pdf')
    expect(url.startsWith(PDF_DOC_ROUTE)).toBe(true)
    expect(url).not.toContain('\\')
    // The path must not contain a bare drive-letter colon (it would be treated as the protocol separator)
    expect(url.slice(PDF_DOC_ROUTE.length)).not.toContain(':')
    expect(decodeURIComponent(url.slice(PDF_DOC_ROUTE.length))).toBe('C:/Users/张三/论文/第一章.pdf')
  })

  it('POSIX 绝对路径同样可用', () => {
    const url = pdfDocUrl('/home/user/docs/manual.pdf')
    expect(decodeURIComponent(url.slice(PDF_DOC_ROUTE.length))).toBe('/home/user/docs/manual.pdf')
  })
})

describe('pdfResourceUrls', () => {
  it('四类随包资源各一条带尾斜杠的前缀（pdf.js 直接拼文件名）', () => {
    expect(pdfResourceUrls()).toEqual({
      cMapUrl: PDF_CMAP_URL,
      standardFontDataUrl: PDF_FONT_URL,
      wasmUrl: PDF_WASM_URL,
      iccUrl: PDF_ICC_URL,
    })
    for (const url of [PDF_CMAP_URL, PDF_FONT_URL, PDF_WASM_URL, PDF_ICC_URL]) expect(url.endsWith('/')).toBe(true)
  })
})

describe('absolutePdfPath', () => {
  it('绝对路径原样返回（只切斜杠，不补前缀）', () => {
    expect(absolutePdfPath('C:\\docs\\a.pdf')).toBe('C:/docs/a.pdf')
    expect(absolutePdfPath('/var/tmp/a.pdf')).toBe('/var/tmp/a.pdf')
    expect(absolutePdfPath(' \\\\server\\share\\a.pdf ')).toBe('//server/share/a.pdf')
  })

  it('空路径回 null', () => {
    expect(absolutePdfPath('')).toBeNull()
    expect(absolutePdfPath('   ')).toBeNull()
  })
})
