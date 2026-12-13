import { describe, expect, it } from 'vitest'
import { teachingWarnings } from '../src/learn/teachingLint'

describe('教学文档写入体检', () => {
  it('裸组件标签会被提醒，围栏内的组件不提醒', () => {
    const bare = teachingWarnings('<Notice type="warn">\n  <div #title>注意</div>\n</Notice>')
    expect(bare.join('\n')).toContain('<Notice> 没有包在 ```component 围栏里')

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
    expect(warnings).toContain('公式定界符')
    expect(warnings).toContain('数量为奇数')
  })

  it('未闭合的 $$ 块会被提醒', () => {
    expect(teachingWarnings('前文\n$$\nx^2\n后文').join('\n')).toContain('$$ 块没有闭合')
  })
})
