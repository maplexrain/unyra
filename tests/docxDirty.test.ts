import { describe, expect, it } from 'vitest'
import { isUserDocxChange } from '../src/components/learn/docx/docxDirty'

describe('docx 脏标记', () => {
  it('只把真正的用户编辑算脏', () => {
    expect(isUserDocxChange({})).toBe(true)
  })

  it('加载 / 刷新 / 恢复文档不算脏', () => {
    expect(isUserDocxChange({ source: 'load' })).toBe(false)
    expect(isUserDocxChange({ source: 'refresh' })).toBe(false)
    expect(isUserDocxChange({ source: 'recovery' })).toBe(false)
  })
})
