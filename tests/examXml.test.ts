/**
 * The dedicated syntax and parser for exam paper XML (`.exam.xml`): the paper must exist and
 * be hand-edited independently of the store, and Markdown / LaTeX / SVG must not be broken by
 * escaping.
 */
import { describe, expect, it } from 'vitest'
import type { ExamPaper } from '../src/learn/exam/xml'
import { emptyExamXml, parseExamXml, serializeExamXml } from '../src/learn/exam/xml'

const paper: ExamPaper = {
  examKind: 'test',
  level: 'hard',
  minutes: 60,
  questions: [
    {
      id: 'q1',
      type: 'single',
      stem: '设 $f(x)=x^2$，求 $f\'(x)$。',
      tags: ['derivative', 'power rule'],
      options: [
        { id: 'A', text: '$2x$' },
        { id: 'B', text: '$x$' },
      ],
      answer: ['$2x$'],
      rubric: '幂函数求导：$(x^n)\'=nx^{n-1}$。',
      points: 5,
    },
    {
      id: 'q2',
      type: 'multiple',
      stem: '下列哪些是奇函数？',
      tags: ['functions', 'parity'],
      options: [
        { id: 'A', text: '$x^3$' },
        { id: 'B', text: '$x^2$' },
        { id: 'C', text: '$\\sin x$' },
      ],
      answer: ['$x^3$', '$\\sin x$'],
      points: 6,
    },
    {
      id: 'q3',
      type: 'truefalse',
      stem: '极限若存在则唯一。',
      tags: ['limits'],
      options: [
        { id: 'true', text: 'True' },
        { id: 'false', text: 'False' },
      ],
      answer: ['true'],
      points: 2,
    },
    {
      id: 'q4',
      type: 'fill',
      stem: '$\lim_{x\to 0}\frac{\sin x}{x}=$ ____。',
      tags: ['limits', 'standard limits'],
      answer: ['1'],
      points: 3,
    },
  ],
}

describe('试卷 XML 语法', () => {
  it('序列化 → 解析保持卷面（Markdown / LaTeX / CDATA / 多选 / 对错 / 填空）', () => {
    const xml = serializeExamXml(paper)
    expect(xml).toContain('<exam version="1" kind="test" level="hard" minutes="60">')
    expect(xml).toContain('<stem><![CDATA[设 $f(x)=x^2$')
    expect(xml).toContain('<option id="A"><![CDATA[$2x$]]></option>')
    expect(xml).toContain('<tags><tag><![CDATA[derivative]]></tag><tag><![CDATA[power rule]]></tag></tags>')
    expect(xml).toContain('<answer><![CDATA[$2x$]]></answer>')

    const parsed = parseExamXml(xml)
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (!parsed.ok) return
    expect(parsed.paper).toEqual(paper)
  })

  it('CDATA 里的 ]]> 会被安全拆开，不会截断 XML', () => {
    const tricky: ExamPaper = {
      examKind: 'quiz',
      level: 'medium',
      minutes: 0,
      questions: [
        {
          id: 'q1',
          type: 'short',
          stem: '证明：]]> 不是结束标记。',
          answer: ['用 CDATA 转义'],
          points: 1,
        },
      ],
    }
    const parsed = parseExamXml(serializeExamXml(tricky))
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (parsed.ok) expect(parsed.paper.questions[0].stem).toContain(']]>')
  })

  it('空卷也是合法 XML；没有题目时题量为 0', () => {
    const parsed = parseExamXml(emptyExamXml())
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (parsed.ok) {
      expect(parsed.paper.questions).toEqual([])
      expect(parsed.paper.examKind).toBe('quiz')
    }
  })

  it('手写别名：<q> / <title> / <option> / <answer> 都能认', () => {
    const parsed = parseExamXml(`
      <paper kind="quiz" level="easy" minutes="0" title="手写卷">
        <q id="1" type="single" points="2">
          <title>1 + 1 = ?</title>
          <option id="A">1</option>
          <option id="B">2</option>
          <answer>B</answer>
        </q>
      </paper>
    `)
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (!parsed.ok) return
    expect(parsed.paper.questions[0]).toMatchObject({
      id: '1',
      type: 'single',
      stem: '1 + 1 = ?',
      answer: ['2'],
      tags: ['手写卷'],
      points: 2,
    })
  })

  it('题目标签解析；旧字母答案按选项内容转换后保存', () => {
    const parsed = parseExamXml(`
      <exam kind="quiz" level="easy" minutes="0" title="语法小测">
        <question id="q1" type="single" points="1">
          <stem>from 的词性？</stem>
          <tags><tag>语法</tag><tag>#介词</tag></tags>
          <option id="A">介词</option>
          <option id="B">连词</option>
          <answer>A</answer>
        </question>
      </exam>
    `)
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (!parsed.ok) return
    expect(parsed.paper.questions[0].tags).toEqual(['语法', '介词'])
    expect(parsed.paper.questions[0].answer).toEqual(['介词'])
    const out = serializeExamXml(parsed.paper)
    expect(out).toContain('<answer><![CDATA[介词]]></answer>')
    expect(out).toContain('<tag><![CDATA[语法]]></tag>')
  })

  it('题目包在 questions / sections 里也能解析，并带上根 title', () => {
    const parsed = parseExamXml(`
      <exam kind="test" level="medium" minutes="30" title="包装卷">
        <questions>
          <sections>
            <part>
              <question id="q1" type="judge"><stem>极限存在则唯一。</stem><answer>true</answer></question>
            </part>
          </sections>
        </questions>
      </exam>
    `)
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (!parsed.ok) return
    expect(parsed.paper.title).toBe('包装卷')
    expect(parsed.paper.questions).toHaveLength(1)
    expect(parsed.paper.questions[0]).toMatchObject({ id: 'q1', type: 'truefalse', answer: ['true'] })
  })

  it('根标签不对 / 单选缺答案时给出可修正的错误', () => {
    const wrongRoot = parseExamXml('<lesson><question>一</question></lesson>')
    expect(wrongRoot.ok).toBe(false)
    if (!wrongRoot.ok) expect(wrongRoot.error).toContain('<exam>')

    const noAnswer = parseExamXml(`
      <exam kind="quiz" level="medium" minutes="0">
        <question id="q1" type="single"><stem>一</stem><option id="A">甲</option><option id="B">乙</option></question>
      </exam>
    `)
    expect(noAnswer.ok).toBe(false)
    if (!noAnswer.ok) expect(noAnswer.error).toContain('Missing answer')
  })
})
