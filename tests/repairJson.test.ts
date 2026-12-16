import { describe, expect, it } from 'vitest'
import { salvageJsonObject } from '../shared/repairJson'

/** Regression: legacy concurrent writes left half-byte garbage at the end of kv.json; the preceding object is still usable. */
describe('salvageJsonObject', () => {
  it('完整对象之后有垃圾时，救回前面的对象', () => {
    const text = '{"words":[{"term":"tool"}]}0afc-ede9-4779-b834-6049aba77165"}]}'
    expect(salvageJsonObject(text)).toEqual({ words: [{ term: 'tool' }] })
  })

  it('正常 JSON 原样返回（含前后空白）', () => {
    expect(salvageJsonObject('\n {"a":1} \n')).toEqual({ a: 1 })
  })

  it('对象内部坏了、顶层是数组、不是 JSON 都返回 null', () => {
    expect(salvageJsonObject('{"a":')).toBeNull()
    expect(salvageJsonObject('[{"a":1}]')).toBeNull()
    expect(salvageJsonObject('not json')).toBeNull()
  })

  it('字符串里出现括号也不会提前截断', () => {
    expect(salvageJsonObject('{"a":"}{","b":2}extra')).toEqual({ a: '}{', b: 2 })
  })
})
