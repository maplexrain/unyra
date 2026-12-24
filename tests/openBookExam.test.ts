/**
 * Open-book papers are still exam XML, but with a much tighter grammar: every question is a
 * single-blank fill question whose accepted answer is a continuous plain-text fragment from the
 * material. These tests pin the parser gate so a generated paper cannot silently open as a normal
 * exam or ship an answer that can never be found in a preview.
 */
import { describe, expect, it } from 'vitest'
import type { ExamPaper } from '../src/learn/exam/xml'
import { OPEN_EXAM_XML_EXT, emptyExamXml, parseExamXml, serializeExamXml } from '../src/learn/exam/xml'
import { fallbackMinutes, resolveExamMinutes } from '../src/learn/exam/view'
import { gradeObjective, normalizeFillAnswer } from '../src/learn/exam/grade'
import { matchOpenBookValue } from '../src/components/exam/useOpenBookMatch'
import { validateOpenBookQuestions } from '../src/learn/exam/parse'

const openBook: ExamPaper = {
  examKind: 'openbook',
  level: 'medium',
  minutes: 0,
  questions: [
    {
      id: 'q1',
      type: 'fill',
      stem: '在资料中，导数描述的是函数在某一点的 ____。',
      answer: ['瞬时变化率'],
      points: 5,
    },
  ],
}

describe('开卷考试 XML', () => {
  it('序列化 → 解析保留 openbook 类型与原文答案', () => {
    const xml = serializeExamXml(openBook)
    expect(xml).toContain('<exam version="1" kind="openbook"')
    const parsed = parseExamXml(xml)
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (!parsed.ok) return
    expect(parsed.paper.examKind).toBe('openbook')
    expect(parsed.paper.questions[0]?.answer).toEqual(['瞬时变化率'])
  })

  it('空开卷壳也能解析，拖进画布后可以先由 AI 出题', () => {
    const parsed = parseExamXml(emptyExamXml('空开卷壳', 'openbook'))
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (!parsed.ok) return
    expect(parsed.paper.examKind).toBe('openbook')
    expect(parsed.paper.questions).toEqual([])
  })

  it('拒绝非填空题、多个空和带 Markdown/LaTeX 的答案', () => {
    expect(validateOpenBookQuestions([{ ...openBook.questions[0], type: 'single' }])).not.toEqual([])
    expect(
      validateOpenBookQuestions([{ ...openBook.questions[0], stem: '____ 和 ____' }]),
    ).not.toEqual([])
    expect(
      validateOpenBookQuestions([{ ...openBook.questions[0], answer: ['$x^2$'] }]),
    ).not.toEqual([])
    expect(
      validateOpenBookQuestions([{ ...openBook.questions[0], stem: '瞬时变化率是 ____。' }]),
    ).not.toEqual([])
    expect(
      validateOpenBookQuestions([{ ...openBook.questions[0], answer: ['____'] }]),
    ).not.toEqual([])
  })

  it('答案太短或包含换行时也拒绝', () => {
    expect(validateOpenBookQuestions([{ ...openBook.questions[0], answer: ['a'] }])).not.toEqual([])
    expect(
      validateOpenBookQuestions([{ ...openBook.questions[0], answer: ['第一行\n第二行'] }]),
    ).not.toEqual([])
  })

  it('扩展名与默认时长：开卷默认不限时', () => {
    expect(OPEN_EXAM_XML_EXT).toBe('.open.exam.xml')
    expect(fallbackMinutes('openbook', 12)).toBe(0)
    expect(resolveExamMinutes(undefined, 'openbook', 12)).toEqual({ ok: true, minutes: 0 })
    expect(resolveExamMinutes(30, 'openbook', 12).ok).toBe(true)
  })

  it('判分接受任一原文答案，并忽略大小写与多余空白', () => {
    const question = { ...openBook.questions[0], answer: ['瞬时变化率', '瞬时速度'] }
    const answer = (text: string) => ({ questionId: 'q1', value: [], text })
    expect(gradeObjective(question, answer('瞬时速度'))).toBe(true)
    expect(gradeObjective(question, answer(' 瞬时变化率 '))).toBe(true)
    expect(normalizeFillAnswer('  A   B ')).toBe('a b')
  })

  it('重叠高亮时任一点击候选命中空位即可', () => {
    expect(matchOpenBookValue(['导数', '导数的定义'], ['导数的定义'])).toBe('导数的定义')
    expect(matchOpenBookValue(['导数'], ['导数的定义'])).toBeUndefined()
  })
})