import { describe, expect, it } from 'vitest'
import { normalizeEscapedFences, teachingWarnings } from '../src/learn/teachingLint'

describe('教学文档写入体检', () => {
  it('裸组件标签会被提醒，围栏内的组件不提醒', () => {
    const bare = teachingWarnings('<Notice type="warn">\n  <div #title>注意</div>\n</Notice>')
    expect(bare.join('\n')).toContain('<Notice> is not wrapped in a ```component fence')

    const fenced = teachingWarnings('```component\n<Notice type="warn">\n  <div #title>注意</div>\n</Notice>\n```')
    expect(fenced).toEqual([])
  })

  it('代码块和行内代码里的标签与美元符不参与体检', () => {
    const text = [
      '示例：`<Notice>` 和 `$x$`',
      '```ts',
      'const s = "<Notice>$"',
      '```',
      '正文公式 $x^2$ 是成对的。',
    ].join('\n')
    expect(teachingWarnings(text)).toEqual([])
  })

  it('\\( \\) / \\[ \\] 与奇数美元符会被提醒', () => {
    const text = '先看 \\(x\\)，再看 $y，最后 \n\\[z\\]'
    const warnings = teachingWarnings(text).join('\n')
    expect(warnings).toContain('formula delimiter')
    expect(warnings).toContain('odd number')
  })

  it('未闭合的 $$ 块会被提醒', () => {
    expect(teachingWarnings('前文\n$$\nx^2\n后文').join('\n')).toContain('The $$ block in the body is not closed')
  })
})

describe('String.raw 手写转义围栏的修复', () => {
  // 反斜杠 + 三个反引号，正是 String.raw 里手写转义留下的形态
  const escaped = '```'
  const damaged = '\\' + escaped + 'component\n<Notice>hi</Notice>\n\\' + escaped

  it('行首被转义的围栏还原成正常围栏，并报告条数', () => {
    const fixed = normalizeEscapedFences(damaged)
    expect(fixed.count).toBe(2)
    expect(fixed.text).toBe('```component\n<Notice>hi</Notice>\n```')
    expect(fixed.text).not.toContain('\\`')
  })

  it('行内代码里的反引号不动：只修行首围栏', () => {
    const inline = '正文示例 `\\`\\`\\`` 保持原样'
    expect(normalizeEscapedFences(inline)).toEqual({ text: inline, count: 0 })
  })

  it('修复后的正文不再报裸组件标签', () => {
    const fixed = normalizeEscapedFences(damaged).text
    expect(teachingWarnings(fixed)).toEqual([])
  })
})
