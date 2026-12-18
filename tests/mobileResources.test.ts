/**
 * Mobile resource browser: topology flattening + document body extraction.
 *
 * The DOCX path is the risky one (no Word engine on mobile): a minimal stored-ZIP is built here
 * and fed through the real reader, so a change to the ZIP/OOXML walk fails loudly.
 */
import { describe, expect, it } from 'vitest'
import { deflateRawSync } from 'node:zlib'
import { docxToMarkdown, ooxmlToMarkdown } from '../src/learn/mobileChat/docxMarkdown'
import { listMobileResources } from '../src/learn/mobileChat/resources'
import { addV4Edge, docNode, fileNode, goalRecord, makeV4Store } from './v4/storeFixture'

function storedZip(entries: Array<{ name: string; text: string }>, deflate = false): Uint8Array {
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const raw = encoder.encode(entry.text)
    // Real .docx packages use deflate; the stored variant keeps one fixture trivially inspectable.
    const data = deflate ? new Uint8Array(deflateRawSync(raw)) : raw
    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(8, deflate ? 8 : 0, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, raw.length, true)
    lv.setUint16(26, name.length, true)
    local.set(name, 30)
    chunks.push(local, data)

    const cen = new Uint8Array(46 + name.length)
    const cv = new DataView(cen.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(10, deflate ? 8 : 0, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, raw.length, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(42, offset, true)
    cen.set(name, 46)
    central.push(cen)

    offset += local.length + data.length
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)

  const total = offset + centralSize + eocd.length
  const out = new Uint8Array(total)
  let cursor = 0
  for (const part of [...chunks, ...central, eocd]) {
    out.set(part, cursor)
    cursor += part.length
  }
  return out
}

const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章 导数</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">函数 </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>f(x)</w:t></w:r><w:r><w:t> 在区间内单调。</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>先求导</w:t></w:r></w:p>
<w:tbl>
  <w:tr><w:tc><w:p><w:r><w:t>符号</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>含义</w:t></w:r></w:p></w:tc></w:tr>
  <w:tr><w:tc><w:p><w:r><w:t>f'(x)</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>导数</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
<w:p><w:r><w:t>结尾段落</w:t></w:r></w:p>
</w:body></w:document>`

describe('DOCX → Markdown', () => {
  it('把标题、加粗、列表与表格转换成移动端能渲染的 Markdown', () => {
    const markdown = ooxmlToMarkdown(DOCUMENT_XML)
    expect(markdown).toContain('# 第一章 导数')
    expect(markdown).toContain('**f(x)**')
    expect(markdown).toContain('- 先求导')
    expect(markdown).toContain('| 符号 | 含义 |')
    expect(markdown).toContain('| f\'(x) | 导数 |')
    expect(markdown).toContain('结尾段落')
  })

  it('从 ZIP 包里读取 word/document.xml 并转成 Markdown', async () => {
    const zip = storedZip([
      { name: '[Content_Types].xml', text: '<Types/>' },
      { name: 'word/document.xml', text: DOCUMENT_XML },
    ])
    const markdown = await docxToMarkdown(zip)
    expect(markdown).toContain('# 第一章 导数')
    expect(markdown).toContain('| 符号 | 含义 |')
  })

  it('真实 docx 是 deflate 压缩的，同样能解开', async () => {
    const zip = storedZip([{ name: 'word/document.xml', text: DOCUMENT_XML }], true)
    const markdown = await docxToMarkdown(zip)
    expect(markdown).toContain('# 第一章 导数')
    expect(markdown).toContain('- 先求导')
  })

  it('乱码 / 缺失 document.xml 时返回空串而不是抛错', async () => {
    const zip = storedZip([{ name: 'word/other.xml', text: '<x/>' }])
    await expect(docxToMarkdown(zip)).resolves.toBe('')
    await expect(docxToMarkdown(new Uint8Array([1, 2, 3]))).resolves.toBe('')
  })
})

describe('移动端资源树', () => {
  it('按 edges 生成父子关系，并标出可读格式', () => {
    const goal = goalRecord('g1', '导数')
    const root = docNode('d1', '导数总纲', 'g1', '# 导数')
    const child = fileNode('f1', '笔记', '', 'g1')
    child.data = { fileKind: 'local', url: '@files/笔记.md', pathBound: true }
    const tex = fileNode('f2', '公式', '', 'g1')
    tex.data = { fileKind: 'local', url: '@files/公式.tex', pathBound: true }
    const docx = fileNode('f3', '讲义', '', 'g1')
    docx.data = { fileKind: 'local', url: '@files/讲义.docx', pathBound: true }
    const pdf = fileNode('f4', '试卷', '', 'g1')
    pdf.data = { fileKind: 'local', url: '@files/试卷.pdf', pathBound: true }
    const page = fileNode('f5', '知识页', '', 'g1')
    page.data = { fileKind: 'local', url: '@files/知识页.html', pathBound: true }

    let store = makeV4Store([root, child, tex, docx, pdf, page], [goal])
    store = addV4Edge(store, 'd1', 'f1')
    store = addV4Edge(store, 'd1', 'f2')
    store = addV4Edge(store, 'f1', 'f3')
    store = addV4Edge(store, 'd1', 'f4')
    store = addV4Edge(store, 'd1', 'f5')

    const rows = listMobileResources(store, 'g1')
    const byId = new Map(rows.map((row) => [row.id, row]))
    expect(byId.get('d1')?.parentId).toBeNull()
    expect(byId.get('d1')?.format).toBe('markdown')
    expect(byId.get('d1')?.childCount).toBe(4)
    expect(byId.get('f1')?.parentId).toBe('d1')
    expect(byId.get('f1')?.format).toBe('markdown')
    expect(byId.get('f1')?.ext).toBe('md')
    expect(byId.get('f2')?.format).toBe('tex')
    expect(byId.get('f3')?.format).toBe('docx')
    expect(byId.get('f3')?.parentId).toBe('f1')
    expect(byId.get('f4')?.format).toBeUndefined()
    expect(byId.get('f5')?.format).toBe('html')
    expect(byId.get('f5')?.ext).toBe('html')
  })
})