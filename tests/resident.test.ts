/**
 * Residency selection rules for tabs (see learn/resident.ts).
 *
 * Why these rules deserve their own tests: they decide "which docs' DOM stays in memory". A wrong
 * rule never raises an error; the symptoms are — switching back is still slow (something that should
 * reside did not), or memory keeps growing (closed tabs are still kept), or the current tab gets
 * unmounted and rebuilt (the least acceptable kind).
 */
import { describe, expect, it } from 'vitest'
import { RESIDENT_MAX, markActive, residentIds } from '../src/learn/resident'

describe('markActive（最近激活过的页签）', () => {
  it('最新的排最前，重复激活只是把它提上来', () => {
    expect(markActive(['b', 'a'], 'c')).toEqual(['c', 'b', 'a'])
    expect(markActive(['c', 'b', 'a'], 'a')).toEqual(['a', 'c', 'b'])
    expect(markActive(['a'], 'a')).toEqual(['a'])
  })

  it('超出上限的丢掉（上限是内存的闸门）', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']
    expect(markActive(many, 'z')).toEqual(['z', 'a', 'b', 'c', 'd', 'e', 'f', 'g'])
    expect(markActive(many, 'z').length).toBe(RESIDENT_MAX)
  })

  it('上限为 0 就什么都不记（关掉这个特性的开关）', () => {
    expect(markActive(['a', 'b'], 'c', 0)).toEqual([])
  })
})

describe('residentIds（这一轮常驻哪几片）', () => {
  const open = ['t1', 't2', 't3', 't4', 't5', 't6']

  it('当前显示的那几片一定在，而且排在页签栏顺序上', () => {
    expect(residentIds(open, ['t3'], ['t3'])).toEqual(['t3'])
    // Recently used t5, t2: all three reside, but order follows the tab strip (DOM positions do not jump by "recent")
    expect(residentIds(open, ['t3'], ['t3', 't5', 't2'])).toEqual(['t2', 't3', 't5'])
  })

  it('分割之后每一格显示的那一片都常驻（少一片就要在切回来时重建整片 DOM）', () => {
    expect(residentIds(open, ['t4', 't1'], ['t4'])).toEqual(['t1', 't4'])
    // A freshly split empty pane (empty id) carries nothing
    expect(residentIds(open, ['t2', ''], ['t2'])).toEqual(['t2'])
  })

  it('名额用完就不再往下拿', () => {
    const manyOpen = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10']
    const manyRecent = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9']
    expect(residentIds(manyOpen, ['t1'], manyRecent).length).toBe(RESIDENT_MAX)
    expect(residentIds(open, ['t1'], ['t1', 't2', 't3', 't4', 't5'], 2)).toEqual(['t1', 't2'])
  })

  it('已关掉的页签不再常驻（否则内存一直涨）', () => {
    // t2 has already been closed from the tab strip, even though it is still in "recently used"
    expect(residentIds(['t1', 't3'], ['t3'], ['t3', 't2', 't1'])).toEqual(['t1', 't3'])
  })

  it('当前页签自己都不在打开的列表里（切换的那一帧）：这一轮谁都不常驻', () => {
    expect(residentIds(open, ['gone'], ['gone'])).toEqual([])
    expect(residentIds(open, [], ['t1'])).toEqual([])
  })

  it('上限为 0 时整个特性关掉', () => {
    expect(residentIds(open, ['t1'], ['t1', 't2'], 0)).toEqual([])
  })
})
