/**
 * pathlist（应用路径名册）的三条硬约定：
 * 1. 名册里注册的是**函数**，取值在调用那一刻发生——换目标 / 换 agent 立刻反映；
 * 2. 返回值折叠公共前缀：items.path 是相对 prefix 的余段（可能空串）；
 * 3. 没有任何可用项时明确失败（ok:false），不返回一张空清单冒充成功。
 */
import { describe, expect, it } from 'vitest'
import { pathListOf, registerPath } from '../src/agent/sandbox/pathRegistry'
import { agentSkillsDirOf } from '../src/agent/agentPaths'

describe('api.pathlist 的路径名册', () => {
  it('内置名册给出用户 / 目标 / 当前目标 / agent / skills / workspace 六类路径', () => {
    const ctx = {
      userRoot: 'C:/data/users/u1',
      storageRoot: 'C:/data',
      goalId: 'g1',
      agentId: 'tutor',
    }
    const res = pathListOf(ctx)
    expect(res.ok).toBe(true)
    const names = (res.items ?? []).map((x) => x.name)
    for (const n of ['user', 'root', 'goals', 'goal', 'workspace', 'agent', 'skills']) {
      expect(names, n).toContain(n)
    }
    // 公共前缀只写一次：所有 path 都不含 'C:/data'（'root' 那条余段为空串）
    for (const item of res.items ?? []) expect(item.path).not.toContain('C:/data')
  })

  it('取值是惰性的：同一次调用前改上下文，拿到的就是新路径', () => {
    const base = { userRoot: 'C:/data/users/u1', storageRoot: 'C:/data', agentId: 'tutor' }
    const a = pathListOf({ ...base, goalId: 'g1' })
    const b = pathListOf({ ...base, goalId: 'g2' })
    const pick = (r: typeof a, name: string) => (r.items ?? []).find((x) => x.name === name)?.path
    expect(pick(a, 'goal')).not.toBe(pick(b, 'goal'))
    expect(pick(a, 'goal')).toContain('goals/g1')
    expect(pick(b, 'goal')).toContain('goals/g2')
  })

  it('自定义项按名注册、同名重复注册不会把清单变长', () => {
    registerPath('probe', (c) => (c.userRoot ? c.userRoot + '/probe' : null))
    const once = (pathListOf({ userRoot: 'C:/data/users/u1', storageRoot: null, goalId: null, agentId: null }).items ?? []).filter(
      (x) => x.name === 'probe',
    ).length
    registerPath('probe', (c) => c.userRoot)
    const again = (pathListOf({ userRoot: 'C:/data/users/u1', storageRoot: null, goalId: null, agentId: null }).items ?? []).filter(
      (x) => x.name === 'probe',
    ).length
    expect(once).toBe(1)
    expect(again).toBe(1)
  })

  it('没有上下文时明确失败，而不是回一张空清单', () => {
    const res = pathListOf({ userRoot: null, storageRoot: null, goalId: null, agentId: null })
    // 内置项全部取不到值 → 只剩测试里注册的 probe（它同样取不到 userRoot）
    expect(res.ok).toBe(false)
  })

  it('skills 目录就是 agent 目录下的 skills/', () => {
    expect(agentSkillsDirOf('tutor')).toBe('agents/tutor/skills')
  })
})
