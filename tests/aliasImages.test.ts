// @vitest-environment happy-dom
/**
 * `@files` images are the only form new documents write. The pure Markdown renderer must leave
 * them as a data-attribute placeholder (no network URL), and the workspace hydrator must turn
 * them into the same centered figure + caption used by the legacy static path.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { renderNote } from '../src/lib/markdown'
import { hydrateAliasImages, setAliasImageView } from '../src/lib/aliasImages'

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo='

afterEach(() => {
  setAliasImageView(null)
  document.body.innerHTML = ''
})

describe('@files 文档图片', () => {
  it('渲染成待水合的 img，而不是文件链接或远程地址', () => {
    const html = renderNote('![梯度示意](@files/gradient.png)')
    expect(html).toContain('data-moji-alias-src="@files/gradient.png"')
    expect(html).not.toContain('<a href="@files/gradient.png"')
    expect(html).not.toMatch(/\ssrc="@files\/gradient\.png"/)
  })

  it('水合后居中并显示图片名称，图片本身来自本地 data URL', async () => {
    setAliasImageView({
      load: async () => ({ url: DATA_URL, name: 'gradient.png' }),
    })
    document.body.innerHTML = `<div id="root">${renderNote('![梯度示意](@files/gradient.png)')}</div>`
    const root = document.getElementById('root') as HTMLElement
    const stop = hydrateAliasImages(root)
    await new Promise((resolve) => setTimeout(resolve, 0))
    stop()

    const frame = root.querySelector('.moji-static-imgwrap')
    expect(frame?.className).toContain('moji-static-figure')
    expect(frame?.querySelector('img')?.getAttribute('src')).toBe(DATA_URL)
    expect(frame?.querySelector('.moji-static-caption')?.textContent).toBe('梯度示意')
  })

  it('先水合、后注册读取器也能补上（工作区 effect 晚于文档子组件）', async () => {
    document.body.innerHTML = `<div id="root">${renderNote('![示意](@files/late.png)')}</div>`
    const root = document.getElementById('root') as HTMLElement
    hydrateAliasImages(root)
    expect(root.querySelector('img')?.getAttribute('src')).toBeNull()

    setAliasImageView({ load: async () => ({ url: DATA_URL, name: 'late.png' }) })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(root.querySelector('.moji-static-figure img')?.getAttribute('src')).toBe(DATA_URL)
  })

  it('文件缺失时显示缺图卡片，不留破图', async () => {
    setAliasImageView({ load: async () => null })
    document.body.innerHTML = `<div id="root">${renderNote('![示意](@files/missing.png)')}</div>`
    const root = document.getElementById('root') as HTMLElement
    hydrateAliasImages(root)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(root.querySelector('.moji-static-card-missing')).toBeTruthy()
    expect(root.querySelector('img')?.getAttribute('src')).toBeNull()
  })
})