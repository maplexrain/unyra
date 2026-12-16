/**
 * Unit cases for rewriting fractional powers in function expressions.
 *
 * Pinned down: which forms get rewritten to nthRoot, and which must be left as-is. A wrong rewrite
 * raises no error in the UI: at best the curve fails to draw (the very bug being fixed), at worst
 * right-associative meaning like `x^(1/3)^2` gets changed — the graph looks fine but says something else.
 */
import { describe, expect, it } from 'vitest'

import { normalizePlotData, rewritePowers } from '../src/lib/plotExpr'

describe('分数次幂改写成 nthRoot', () => {
  const cases: Array<[string, string]> = [
    // The two cases that failed in the user's document
    ['x^(1/3)-x', 'nthRoot(x,3)-x'],
    ['1.25-x+x^(1/3)', '1.25-x+nthRoot(x,3)'],
    // Exponent with numerator and negative sign
    ['x^(2/3)', 'nthRoot(x,3)^(2)'],
    ['x^(-1/3)', 'nthRoot(x,3)^(-1)'],
    ['x^(3/2)', 'nthRoot(x,2)^(3)'],
    // Decimal exponent: the common 0.5 must be recognized
    ['x^0.5', 'nthRoot(x,2)'],
    ['x^1.5', 'nthRoot(x,2)^(3)'],
    ['x^0.25', 'nthRoot(x,4)'],
    // Various base forms
    ['(1+x)^(1/3)', 'nthRoot((1+x),3)'],
    ['sin(x)^(1/3)', 'nthRoot(sin(x),3)'],
    ['2^(1/3)', 'nthRoot(2,3)'],
    ['2*x^(1/3)/(1+x)', '2*nthRoot(x,3)/(1+x)'],
    ['x^(1/3)*y^(1/3)', 'nthRoot(x,3)*nthRoot(y,3)'],
    // Whitespace
    ['x ^ ( 1 / 3 )', 'nthRoot(x,3)'],
    // Denominator up to the upper limit
    ['x^(1/64)', 'nthRoot(x,64)'],
  ]

  for (const [input, expected] of cases) {
    it(`${input} → ${expected}`, () => {
      expect(rewritePowers(input)).toBe(expected)
    })
  }

  it('改写是幂等的：改完再过一遍不变', () => {
    for (const [input] of cases) {
      const once = rewritePowers(input)
      expect(rewritePowers(once)).toBe(once)
    }
  })

  it('整数次幂不动：库自己算得了', () => {
    for (const expr of ['x^2', 'x^0', 'x^(-1)', 'x^(4/2)', 'x^1', 'sqrt(x)-x', 'exp(x)+log(x)']) {
      expect(rewritePowers(expr)).toBe(expr)
    }
  })

  it('认不出「就是要那个分数」时不动：宁可变不出来也不改错', () => {
    for (const expr of [
      'x^0.333', // A 3.3e-4 margin: there is no telling whether 1/3 was intended
      'x^(1/100)', // Denominator exceeds the upper limit
      'x^y', // Exponent is a variable
      'x^(1/n)',
      'x^(1/3)^2', // Power chain: right-associative; rewriting changes the meaning
      'x^2^(1/3)', // Same as above: here 1/3 is the base of 2's exponent
    ]) {
      expect(rewritePowers(expr)).toBe(expr)
    }
  })

  it('没有 ^ 的表达式原样返回', () => {
    for (const expr of ['', 'sqrt(x)', 'sin(2*x)+1', 'x']) {
      expect(rewritePowers(expr)).toBe(expr)
    }
  })
})

describe('归一化 data 里的表达式字段', () => {
  it('fn / x / y / r 与 derivative.fn 都改写', () => {
    const data = [
      { fn: 'x^(1/3)', derivative: { fn: 'x^(1/3)', x0: 1 } },
      { graphType: 'polyline', fnType: 'parametric', x: 't^(1/2)', y: 't^(2/3)' },
      { graphType: 'polyline', fnType: 'polar', r: '1+theta^(1/2)' },
    ]
    expect(normalizePlotData(data)).toEqual([
      { fn: 'nthRoot(x,3)', derivative: { fn: 'nthRoot(x,3)', x0: 1 } },
      { graphType: 'polyline', fnType: 'parametric', x: 'nthRoot(t,2)', y: 'nthRoot(t,3)^(2)' },
      { graphType: 'polyline', fnType: 'polar', r: '1+nthRoot(theta,2)' },
    ])
  })

  it('不改动传进来的对象（同一份文档可能被反复渲染）', () => {
    const data = [{ fn: 'x^(1/3)' }]
    normalizePlotData(data)
    expect(data[0].fn).toBe('x^(1/3)')
  })

  it('非对象项、散点、颜色等字段原样带过', () => {
    const data = [
      null,
      { graphType: 'scatter', fnType: 'points', points: [[1, 1], [2, 4]], color: '#a8432f' },
      { fn: 'x^2', range: [0, 1], nSamples: 100 },
    ]
    expect(normalizePlotData(data)).toEqual(data)
  })

  it('data 不是数组时原样返回（脏文档不该在这里炸）', () => {
    expect(normalizePlotData(undefined)).toBeUndefined()
    expect(normalizePlotData('x^(1/3)')).toBe('x^(1/3)')
  })
})
