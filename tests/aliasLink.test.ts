// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  aliasFromMarkdownHref,
  aliasHref,
  handleAliasLink,
  parseAliasHref,
  setAliasLinkHandler,
  tryAliasLinkFromEvent,
} from '../src/lib/aliasLink'
import { renderNote } from '../src/lib/markdown'

afterEach(() => setAliasLinkHandler(null))

describe('文档里的 @alias 链接', () => {
  it('只认 @files / @goal / @docs，且必须带目标', () => {
    expect(aliasFromMarkdownHref('@files/calculus/notes.pdf')).toBe('@files/calculus/notes.pdf')
    expect(aliasFromMarkdownHref('@goal/derived/table.csv')).toBe('@goal/derived/table.csv')
    expect(aliasFromMarkdownHref('@docs/3f2a1b')).toBe('@docs/3f2a1b')
    // 旧写法仍解析成 @files（保留历史文档的可点性）
    expect(aliasFromMarkdownHref('@workspaces/old/x.pdf')).toBe('@files/old/x.pdf')
    expect(aliasFromMarkdownHref('@files')).toBeNull()
    expect(aliasFromMarkdownHref('https://example.com/a')).toBeNull()
    expect(aliasFromMarkdownHref('C:/Users/a.pdf')).toBeNull()
    expect(aliasFromMarkdownHref('moji:static/x')).toBeNull()
  })

  it('href 编解码可逆（中文、空格、括号）', () => {
    for (const alias of ['@files/讲义 (v2).pdf', '@docs/节点 id', '@goal/a/b.csv']) {
      const href = aliasHref(alias)
      expect(href.startsWith('unyra:alias/')).toBe(true)
      expect(parseAliasHref(href)).toBe(alias)
    }
    expect(parseAliasHref('unyra:file/C%3A%2Fa')).toBeNull()
  })

  it('渲染成 in-app href，链接文字原样保留', () => {
    const html = renderNote('[下载讲义](@files/讲义.pdf)')
    expect(html).toContain('unyra:alias/')
    expect(html).toContain('下载讲义')
    expect(html).not.toContain('href="@files')
  })

  it('@files 图片渲染成待水合图片，而不是文件链接或裂图', () => {
    const html = renderNote('![受力示意图](@files/figures/force.png)')
    expect(html).toContain('<img data-moji-alias-src="@files/figures/force.png"')
    expect(html).toContain('alt="受力示意图"')
    expect(html).not.toContain('href="unyra:alias/')
  })

  it('点击时把别名交给宿主解析；没有处理器时不抛异常', () => {
    handleAliasLink('@files/x.pdf')

    const seen: string[] = []
    setAliasLinkHandler((alias) => seen.push(alias))
    const anchor = document.createElement('a')
    anchor.setAttribute('href', aliasHref('@files/讲义.pdf'))
    const span = document.createElement('span')
    anchor.appendChild(span)
    document.body.appendChild(anchor)

    const hit = tryAliasLinkFromEvent({ target: span })
    expect(hit).toBe(true)
    expect(seen).toEqual(['@files/讲义.pdf'])

    // 普通外链不受影响
    const web = document.createElement('a')
    web.setAttribute('href', 'https://example.com')
    document.body.appendChild(web)
    expect(tryAliasLinkFromEvent({ target: web })).toBe(false)
  })
})