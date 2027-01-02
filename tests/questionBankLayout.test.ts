import { describe, expect, it } from 'vitest'
import {
  chooseSingleChoiceLayout,
  correctOptionIndexes,
  trueFalseVerdict,
} from '../src/components/learn/questionBank/questionBankLayout'

describe('question bank card layout helpers', () => {
  it('single-choice layout picks row / 2x2 / stack from option content', () => {
    expect(chooseSingleChoiceLayout(['1', '2', '3', '4'], 320)).toBe('row')
    expect(chooseSingleChoiceLayout(['介词', '连词', '副词', '限定词'], 320)).toBe('row')
    expect(
      chooseSingleChoiceLayout(
        ['与训练集一致', '所有样本', '只有一个样本', '空集'],
        320,
      ),
    ).toBe('grid')
    expect(
      chooseSingleChoiceLayout(
        [
          '这是一个非常非常长的选项，用来确保在窄卡片里必须单列展示才优雅',
          '第二个同样很长的选项内容也需要独占一行显示',
          '第三个长选项内容独占一行',
          '第四个长选项内容独占一行',
        ],
        320,
      ),
    ).toBe('stack')
  })

  it('matches correct option indexes by content, including answers containing commas', () => {
    expect([...correctOptionIndexes({ options: ['1', '2'], answer: '2' })]).toEqual([1])
    expect([...correctOptionIndexes({ options: ['甲', '乙', '丙'], answer: '甲, 丙' })]).toEqual([0, 2])
    expect([...correctOptionIndexes({ options: ['x, y', 'z'], answer: 'x, y, z' })]).toEqual([0, 1])
    expect([...correctOptionIndexes({ options: ['甲', '乙'], answer: '' })]).toEqual([])
  })

  it('parses true/false verdicts', () => {
    expect(trueFalseVerdict('true')).toBe('true')
    expect(trueFalseVerdict('False')).toBe('false')
    expect(trueFalseVerdict('对')).toBe('true')
    expect(trueFalseVerdict('不确定')).toBeNull()
  })
})
