// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { planDocChunks, totalEstimatedHeight } from '../src/lib/docChunks'

function htmlOf(chunks: ReturnType<typeof planDocChunks>): string {
  const host = document.createElement('div')
  for (const chunk of chunks) {
    for (const node of chunk.nodes) host.appendChild(node.cloneNode(true))
  }
  return host.innerHTML
}

describe('planDocChunks', () => {
  it('短文档保持一整片', () => {
    const html = '<h1>标题</h1><p>一小段。</p><pre><code>const a = 1</code></pre>'
    const chunks = planDocChunks(html, document)
    expect(chunks).toHaveLength(1)
    expect(chunks[0]!.nodes.length).toBe(3)
    expect(chunks[0]!.estimatedHeight).toBeGreaterThan(0)
  })

  it('长文档切成多片，节点顺序与原文一致', () => {
    const paragraphs = Array.from({ length: 60 }, (_, i) => `<p>第 ${i} 段：${'内容'.repeat(40)}</p>`)
    const html = '<h1>大文档</h1>' + paragraphs.join('')
    const chunks = planDocChunks(html, document)
    expect(chunks.length).toBeGreaterThan(1)
    expect(totalEstimatedHeight(chunks)).toBeGreaterThan(720)
    for (const chunk of chunks) expect(chunk.nodes.length).toBeGreaterThan(0)
    expect(htmlOf(chunks)).toBe(html)
  })

  it('表格、代码块这类顶层结构不会被拆开', () => {
    const table = '<table><tbody><tr><td>甲</td><td>乙</td></tr><tr><td>丙</td><td>丁</td></tr></tbody></table>'
    const html = `<p>前文</p>${table}<p>后文</p>`
    const chunks = planDocChunks(html, document)
    const all = chunks.flatMap((chunk) => chunk.nodes)
    expect(all).toHaveLength(3)
    expect((all[1] as Element).tagName).toBe('TABLE')
    expect((all[1] as Element).querySelectorAll('tr')).toHaveLength(2)
  })

  it('空正文不产生分片', () => {
    expect(planDocChunks('   \n  ', document)).toEqual([])
  })
})
