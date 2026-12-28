import { describe, expect, it } from 'vitest'
import { currentRoleIdOf, peerNameOf } from '../src/components/agent/panel/agentDisplayName'

describe('群聊发送者显示名', () => {
  it('按 from.id 用当前名册覆盖旧消息里的历史名', () => {
    expect(
      peerNameOf(
        { kind: 'role', id: 'tutor', name: '经理龟' },
        [{ id: 'tutor', name: '导师龟' }],
      ),
    ).toBe('导师龟')
  })

  it('退役角色（助理龟）的历史消息保留存储的历史名', () => {
    expect(peerNameOf({ kind: 'role', id: 'dispatcher', name: '助理龟' }, [])).toBe('助理龟')
  })

  it('退役 role 先映射到现役 role，再取当前名', () => {
    expect(currentRoleIdOf('researcher')).toBe('tutor')
    expect(
      peerNameOf(
        { kind: 'role', id: 'researcher', name: '调研龟' },
        [{ id: 'tutor', name: '导师龟' }],
      ),
    ).toBe('导师龟')
  })

  it('名册里没有的人保留历史名，不退化成 id', () => {
    expect(peerNameOf({ kind: 'role', id: 'ext-agent', name: '小助手' }, [])).toBe('小助手')
  })
})
