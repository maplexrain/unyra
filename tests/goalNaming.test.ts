import { describe, expect, it } from 'vitest'
import { nextDefaultGoalTitle } from '../src/components/learn/workspace/goalNaming'

describe('新建学习目标默认名', () => {
  it('没有旧目标时从 1 开始', () => {
    expect(nextDefaultGoalTitle([])).toBe('New goal [1]')
  })

  it('取已有编号最大值 +1，忽略无关标题', () => {
    expect(
      nextDefaultGoalTitle([
        { title: 'New goal [3]' },
        { title: '函数与极限' },
        { title: 'New goal（8）' },
        { title: 'New goal [2]' },
      ]),
    ).toBe('New goal [9]')
  })

  it('标题缺失或空白不会抛错，也不占编号', () => {
    expect(nextDefaultGoalTitle([{}, { title: '   ' }, { title: 'New goal [1]' }])).toBe('New goal [2]')
  })

  it('裸占位名与其他前缀的编号标题不参与取最大编号', () => {
    expect(
      nextDefaultGoalTitle([
        { title: 'New goal' },
        { title: 'Untitled goal' },
        { title: 'Untitled goal [5]' },
        { title: 'New goal [3]' },
      ]),
    ).toBe('New goal [4]')
  })

  it('legacy Chinese default titles are no longer counted', () => {
    expect(nextDefaultGoalTitle([{ title: '新目标 [4]' }, { title: '新目标（2）' }])).toBe('New goal [1]')
    expect(nextDefaultGoalTitle([{ title: '未命名目标' }, { title: '新目标' }])).toBe('New goal [1]')
  })
})
