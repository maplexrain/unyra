/** @vitest-environment happy-dom */
/**
 * Inline atoms in full-page translation: `<code>`, formulas, `translate="no"` must not disappear
 * from the translated block. Here the extract / insert two guest scripts are run directly,
 * verifying the [xN] placeholders and the original nodes after insertion.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { buildExtractBlocksScript, buildInsertTranslationsScript } from '../src/learn/web/guestTranslate'

interface ExtractResult {
  ok: boolean
  candidates?: Array<{ id: string; text: string }>
}

function extract(): { id: string; text: string } {
  const res = new Function('return ' + buildExtractBlocksScript('zh-CN'))() as ExtractResult
  expect(res.ok).toBe(true)
  expect(res.candidates).toHaveLength(1)
  return res.candidates![0]
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('网页整页翻译的行内元素', () => {
  it('行内 code 换成 [xN] 占位，回填时原样出现在译文里', () => {
    document.body.innerHTML = [
      '<article>',
      '  <p id="p">Namespacing tools by service (e.g., <code>asana_search</code>, <code>jira_search</code>) helps agents.</p>',
      '</article>',
    ].join('')
    const p = document.getElementById('p') as HTMLElement
    // happy-dom has no layout, offsetParent defaults to null; the extract script uses it to judge visibility
    Object.defineProperty(p, 'offsetParent', { configurable: true, get: () => document.body })

    const candidate = extract()
    expect(candidate.text).toContain('[x0]')
    expect(candidate.text).toContain('[x1]')
    expect(candidate.text).not.toContain('asana_search')

    new Function(
      buildInsertTranslationsScript([
        { id: candidate.id, translation: '按服务（例如 [x0]、[x1]）给工具命名空间化，能帮助智能体选对工具。' },
      ]),
    )()

    const trans = document.querySelector(`[data-unyra-for="${candidate.id}"]`) as HTMLElement
    expect(trans).not.toBeNull()
    const codes = Array.from(trans.querySelectorAll('code'))
    expect(codes.map((c) => c.textContent)).toEqual(['asana_search', 'jira_search'])
    expect(trans.textContent).not.toContain('[x0]')
  })

  it('链接与行内 code 同时存在时，a/x 占位符各自回到原位', () => {
    document.body.innerHTML =
      '<p id="p">Read <a href="https://example.com/docs">the docs</a> and run <code>asana_search</code>.</p>'
    const p = document.getElementById('p') as HTMLElement
    Object.defineProperty(p, 'offsetParent', { configurable: true, get: () => document.body })

    const candidate = extract()
    expect(candidate.text).toContain('[a0]the docs[/a0]')
    expect(candidate.text).toContain('[x0]')

    new Function(
      buildInsertTranslationsScript([
        { id: candidate.id, translation: '阅读 [a0]文档[/a0] 并运行 [x0]。' },
      ]),
    )()

    const trans = document.querySelector(`[data-unyra-for="${candidate.id}"]`) as HTMLElement
    expect((trans.querySelector('a') as HTMLAnchorElement).getAttribute('href')).toBe('https://example.com/docs')
    expect(trans.querySelector('code')?.textContent).toBe('asana_search')
  })

  it('机翻删掉 [xN] 时，原子也在译文段末兜底出现，而不是整段丢失', () => {
    document.body.innerHTML =
      '<p id="p">Use <code>asana_projects_search</code> and <kbd>Ctrl</kbd> to search.</p>'
    const p = document.getElementById('p') as HTMLElement
    Object.defineProperty(p, 'offsetParent', { configurable: true, get: () => document.body })

    const candidate = extract()
    new Function(
      buildInsertTranslationsScript([{ id: candidate.id, translation: '使用这些快捷键来搜索。' }]),
    )()

    const trans = document.querySelector(`[data-unyra-for="${candidate.id}"]`) as HTMLElement
    expect(trans.querySelector('[data-unyra-atoms-tray], .unyra-trans-atoms-tray')).not.toBeNull()
    expect(trans.textContent).toContain('asana_projects_search')
    expect(trans.textContent).toContain('Ctrl')
  })
})
