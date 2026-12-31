import { describe, expect, it } from 'vitest'
import {
  addAgentGroup,
  assignAgentToGroup,
  removeAgentGroup,
  renameAgentGroup,
  type AgentGroupingState,
} from '../src/components/learn/agent-team/agentGrouping'

function state(): AgentGroupingState {
  let next = addAgentGroup({ groups: [], assignments: {} }, '学习小组')
  next = assignAgentToGroup(next, 'tutor', next.groups[0]!.id)
  return next
}

describe('agent grouping rename / remove', () => {
  it('renames a group, rejecting empty and duplicate names', () => {
    const start = state()
    const id = start.groups[0]!.id
    expect(renameAgentGroup(start, id, '   ')).toBe(start)
    const renamed = renameAgentGroup(start, id, ' 数学组 ')
    expect(renamed.groups[0]!.name).toBe('数学组')
    expect(renamed.assignments).toEqual(start.assignments)

    const second = addAgentGroup(renamed, '第二组')
    const secondId = second.groups[1]!.id
    expect(renameAgentGroup(second, secondId, '数学组')).toBe(second)
    expect(renameAgentGroup(second, id, '数学组')).toBe(second)
  })

  it('removes the group and clears member assignments so agents fall back to default', () => {
    const start = state()
    const id = start.groups[0]!.id
    const removed = removeAgentGroup(start, id)
    expect(removed.groups).toEqual([])
    expect(removed.assignments).toEqual({})
    expect(removeAgentGroup(removed, id)).toBe(removed)
  })
})
