// @vitest-environment happy-dom
/**
 * External prompt file names: new files uniformly use .xml; a hand-written .md / .xml in user input is not stacked on again.
 */
import { describe, expect, it } from 'vitest'
import { safePromptFileName } from '../src/agent/promptFileStore'

describe('safePromptFileName', () => {
  it('默认补 .xml，且不把旧的 .md / .xml 后缀叠成两层', () => {
    expect(safePromptFileName('补充规范')).toBe('补充规范.xml')
    expect(safePromptFileName('补充规范.md')).toBe('补充规范.xml')
    expect(safePromptFileName('补充规范.xml')).toBe('补充规范.xml')
  })

  it('清掉路径分隔符与 Windows 非法字符', () => {
    expect(safePromptFileName('../a/b:c')).toBe('a-b-c.xml')
  })
})
