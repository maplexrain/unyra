/**
 * 内容生成后的格式校验器：重点守住 XML 解析器与 HTML 结构，不重复测渲染。
 */
import { describe, expect, it } from 'vitest'
import { validateFileContent } from '../src/learn/fileContent/validators'

const VALID_EXAM = `<exam version="1" kind="quiz" level="easy" minutes="10" title="小测">
  <question id="q1" type="single" points="1">
    <stem><![CDATA[$1+1$ 等于？]]></stem>
    <option id="A"><![CDATA[1]]></option>
    <option id="B"><![CDATA[2]]></option>
    <answer>B</answer>
    <rubric><![CDATA[直接相加]]></rubric>
  </question>
</exam>`

const VALID_LESSON = `<lesson version="1" id="course_demo" title="测试课堂">
  <scene id="s1" title="开场">
    <board><![CDATA[<div id="stage"><div id="hello" data-hidden>你好</div></div>]]></board>
    <actions>
      <visual verb="appear" target="hello"/>
      <wait duration="300"/>
      <speak>先看一个例子</speak>
    </actions>
  </scene>
</lesson>`

describe('fileContent validators', () => {
  it('试卷：空骨架失败，有题目通过并统计题量', () => {
    const empty = validateFileContent('exam', '<exam version="1" kind="quiz" level="easy"></exam>')
    expect(empty.ok).toBe(false)
    expect(empty.errors.join('\n')).toContain('没有解析到任何题目')

    const valid = validateFileContent('exam', VALID_EXAM)
    expect(valid.ok).toBe(true)
    expect(valid.stats.questions).toBe(1)
  })

  it('课堂：空场景失败，完整 scene 通过 audit', () => {
    const empty = validateFileContent('classroom', '<lesson version="1" id="c1" title="空课堂"></lesson>')
    expect(empty.ok).toBe(false)
    expect(empty.errors.join('\n')).toContain('scenes')

    const valid = validateFileContent('classroom', VALID_LESSON)
    expect(valid.ok).toBe(true)
    expect(valid.stats.scenes).toBe(1)
  })

  it('超级文档必须带 viewer 标记，普通 HTML 反而不能带', () => {
    const html = '<!doctype html><html><head><title>页面</title></head><body><h1>正文</h1></body></html>'
    expect(validateFileContent('html', html).ok).toBe(true)

    const superdoc = html.replace('<title>页面</title>', '<title>实验</title><meta name="unyra-viewer" content="superdoc">')
    expect(validateFileContent('superdoc', superdoc).ok).toBe(true)
    expect(validateFileContent('html', superdoc).ok).toBe(false)
  })

  it('Markdown / TeX 检查空内容与结构闭合', () => {
    expect(validateFileContent('markdown', '').ok).toBe(false)
    expect(validateFileContent('markdown', '正文\n```ts\nconst a = 1\n```').ok).toBe(true)
    expect(validateFileContent('markdown', '正文\n```ts\nconst a = 1').ok).toBe(false)
    expect(validateFileContent('tex', '\\documentclass{article}\n\\begin{document}\n正文\n\\end{document}').ok).toBe(true)
    expect(validateFileContent('tex', '正文').ok).toBe(false)
  })

  it('Word 明确要求按 url 检查二进制', () => {
    const check = validateFileContent('word', '')
    expect(check.ok).toBe(false)
    expect(check.errors.join('\n')).toContain('url')
  })
})
