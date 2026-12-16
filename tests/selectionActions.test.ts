import { describe, expect, it } from 'vitest'
import {
  GLOSS_EMPTY_HINT,
  planSelectionAction,
} from '../src/components/learn/selection/selectionActions'

describe('shared selection action semantics', () => {
  it('mark: opens an existing mark, otherwise creates an empty mark with the shared hint', () => {
    expect(planSelectionAction({ key: 'mark', term: '连续', existingId: 'a1' })).toEqual({
      type: 'open',
      id: 'a1',
      level: 1,
      ai: false,
    })
    expect(planSelectionAction({ key: 'mark', term: '连续' })).toEqual({
      type: 'create',
      level: 1,
      ai: false,
      toast: GLOSS_EMPTY_HINT,
    })
  })

  it('understand: mark + AI gloss; note: mark + gloss manager', () => {
    expect(planSelectionAction({ key: 'understand', term: '连续' })).toEqual({
      type: 'create',
      level: 1,
      ai: true,
    })
    expect(planSelectionAction({ key: 'understand', term: '连续', existingId: 'a1' })).toEqual({
      type: 'open',
      id: 'a1',
      level: 1,
      ai: true,
    })
    expect(planSelectionAction({ key: 'note', term: '连续' })).toEqual({
      type: 'create',
      level: 2,
      ai: false,
    })
    expect(planSelectionAction({ key: 'note', term: '连续', existingId: 'a1' })).toEqual({
      type: 'open',
      id: 'a1',
      level: 2,
      ai: false,
    })
  })

  it('a global mark fallback is not treated as a real local mark', () => {
    expect(
      planSelectionAction({ key: 'understand', term: '连续', existingId: 'global', onGlobalFallback: true }),
    ).toEqual({ type: 'create', level: 1, ai: true })
    expect(planSelectionAction({ key: 'understand', term: '' })).toBeNull()
  })

  it('all surfaces share the same action plan for the same input', () => {
    const inputs = [
      { key: 'understand' as const, term: '词', existingId: 'a1' },
      { key: 'note' as const, term: '词' },
      { key: 'mark' as const, term: '词' },
    ]
    for (const input of inputs) {
      expect(planSelectionAction(input)).toEqual(planSelectionAction({ ...input }))
    }
  })
})