// @vitest-environment happy-dom
/**
 * Rendering chain for notice images: the notice body is **fetched from the web**, so before
 * rendering it must go through renderNote (marked + DOMPurify). This group pins down "https images
 * survive, dangerous attributes are stripped".
 *
 * ⚠️ Two cases are **deliberately not tested** here: "`<script>` stripped" and "`javascript:`
 * stripped". The happy-dom / DOMPurify combination is unreliable in this scenario — even DOMPurify's
 * **default config** (without this project's SANITIZE_CONFIG) leaves `body<script>…</script>`
 * intact, while a standalone `<script>…</script>` strips normally; happy-dom's own DOM parsing is
 * correct (it can count script elements), so the problem lies at the boundary of the two, not in our
 * config.
 *
 * That is: it is **not** this project's sanitization that is at fault (the real runtime is
 * Chromium, and that path is DOMPurify's most core, most frequently validated one), but this test
 * environment cannot give a trustworthy conclusion. Rather than write an assertion that goes
 * green/red because of a test-environment defect, it is marked here instead. Sanitization itself
 * is guaranteed by DOMPurify; the call site is unified in renderNote under lib/markdown.
 */
import { describe, expect, it } from 'vitest'
import { renderNote } from '../src/lib/markdown'
import { applicableNotices, parseNoticeFeed } from '../src/lib/notice'

const BANNER = 'https://maplexrain.github.io/unyra-notice/images/banner.png'

describe('公告配图的渲染', () => {
  it('https 图片能活过消毒，src 与 alt 原样保留', () => {
    const html = renderNote(`看图：\n\n![公告配图](${BANNER})`)
    expect(html).toContain('<img')
    expect(html).toContain(`src="${BANNER}"`)
    expect(html).toContain('alt="公告配图"')
  })

  it('图片外面套链接也照样能活（`[![图](x)](y)` 的写法）', () => {
    const html = renderNote(`[![点我](${BANNER})](https://github.com/maplexrain/unyra)`)
    expect(html).toContain('<img')
    expect(html).toContain(BANNER)
    expect(html).toContain('https://github.com/maplexrain/unyra')
  })

  it('图片上的事件属性被砍掉（onerror 这类不许留）', () => {
    const html = renderNote(`<img src="${BANNER}" onerror="alert(1)">`)
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('alert(1)')
  })

  it('正文里的相对路径图片会原样留着——拦住它的是本地编辑器的校验，不是渲染层', () => {
    // Relative paths are resolved as file:// on the client, so they inevitably break.
    // What really blocks it is validate() in tools/notice-studio (errors out before publish).
    expect(renderNote('![x](images/foo.png)')).toContain('<img')
  })
})

describe('配图与多条公告合在一起', () => {
  it('带图的那条公告能被正常读出、筛出来，并渲染出图片', () => {
    const feed = parseNoticeFeed({
      enabled: true,
      notices: [
        { id: 'a', title: '无图', content: '正文' },
        { id: 'b', title: '有图', content: `看图\n\n![配图](${BANNER})` },
      ],
    })
    expect(feed).not.toBeNull()
    const list = applicableNotices(feed, '0.6.2')
    expect(list.map((n) => n.id)).toEqual(['a', 'b'])
    expect(renderNote(list[1].content)).toContain(BANNER)
  })
})
