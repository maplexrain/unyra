/**
 * Format validators after content generation: focus on guarding the XML parser and HTML structure; do not re-test rendering.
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
    expect(empty.errors.join('\n')).toContain('No questions parsed')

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

  it('超级文档必须带 viewer 标记；没有标记的 HTML 直接判失败', () => {
    const html = '<!doctype html><html><head><title>页面</title></head><body><h1>正文</h1></body></html>'
    expect(validateFileContent('superdoc', html).ok).toBe(false)
    expect(validateFileContent('superdoc', html).errors.join('\n')).toContain('unyra-viewer')

    const superdoc = html.replace('<title>页面</title>', '<title>实验</title><meta name="unyra-viewer" content="superdoc">')
    expect(validateFileContent('superdoc', superdoc).ok).toBe(true)
  })
})
