// @vitest-environment happy-dom
/**
 * 导出件里的插图形态（教学文档会以 PDF / HTML 分享出去，这一份不能比应用内少东西）。
 *
 * 导出不是复用水合后的 DOM：它直接从 Markdown 重新渲染，所以 lib/staticView 加的 figure 外壳
 * 在导出里不存在，必须由 exportBody 自己补上 —— 也就必须单独钉住，否则哪天改了渲染链就会
 * 悄悄退化成"左对齐、没有图注"。
 */
import { describe, expect, it } from 'vitest'

import { exportBody } from '../src/lib/exportDoc'

const UUID = '3f2a1b7c-1111-4222-8333-444455556666'
const DATA_URL = 'data:image/png;base64,iVBORw0KGgo='

const body = (source: string, name = 'gradient-descent'): Promise<{ html: string; css: string }> =>
  exportBody({
    source,
    resolveAsset: async () => ({ name, url: DATA_URL }),
  })

describe('导出件里的插图', () => {
  it('包成 figure，图注取 Markdown 的 alt', async () => {
    const out = await body(`![梯度下降三步示意](moji:static/${UUID})`)

    expect(out.html).toContain('moji-static-imgwrap moji-static-figure')
    expect(out.html).toContain(`src="${DATA_URL}"`)
    expect(out.html).toMatch(/<span class="moji-static-caption">梯度下降三步示意<\/span>/)
  })

  it('没有 alt 时用资源名称兜底，绝不出现空图注', async () => {
    const out = await body(`![](moji:static/${UUID})`)

    expect(out.html).toMatch(/<span class="moji-static-caption">gradient-descent<\/span>/)
    expect(out.html).not.toMatch(/<span class="moji-static-caption">\s*<\/span>/)
  })

  it('@files 图片走同一条 figure 链，图注取 Markdown 的 alt', async () => {
    const out = await exportBody({
      source: `![梯度下降三步示意](@files/gradient.png)`,
      resolveAliasImage: async () => ({ name: 'gradient.png', url: DATA_URL }),
    })

    expect(out.html).toContain('moji-static-imgwrap moji-static-figure')
    expect(out.html).toContain(`src="${DATA_URL}"`)
    expect(out.html).toMatch(/<span class="moji-static-caption">梯度下降三步示意<\/span>/)
  })

  it('关掉内嵌图片时保持原来的“缺图说明”，不会留下空的 figure 壳', async () => {
    const out = await exportBody({
      source: `![示意](moji:static/${UUID})`,
      resolveAsset: async () => ({ name: 'gradient-descent', url: DATA_URL }),
      embedImages: false,
    })

    expect(out.html).toContain('moji-export-note')
    expect(out.html).not.toContain('moji-static-figure')
  })
})