/**
 * pathlist（应用路径名册）的四条硬约定：
 * 1. 名册里注册的是**函数**，取值在调用那一刻发生——换目标 / 换 agent 立刻反映；
 * 2. 返回的是**一整段文本**：首行公共前缀，其余一行一条，缩进即父子目录；
 * 3. 子行只写「父行之后的余段」，父行已交代的段不重复（省 token 的关键）；
 * 4. 没有任何可用项时返回以 `error:` 开头的文本，不拿空清单冒充成功。
 */
import { describe, expect, it } from 'vitest'
import { pathListOf, registerPath } from '../src/agent/sandbox/pathRegistry'
import { agentSkillsDirOf } from '../src/agent/agentPaths'

const CTX = { userRoot: 'C:/data/users/u1', storageRoot: 'C:/data', goalId: 'g1', agentId: 'tutor' }

/** 按行取某条名称那一行（含缩进） */
function lineOf(text: string, name: string): string {
  const line = text.split('\n').find((l) => l.trim().startsWith(`${name}:`))
  if (!line) throw new Error(`清单里没有 ${name}：\n${text}`)
  return line
}

describe('api.pathlist 的路径名册', () => {
  it('返回一整段文本：首行 prefix，其余内置路径逐行', () => {
    const text = pathListOf(CTX)
    expect(typeof text).toBe('string')
    expect(text.split('\n')[0]).toBe('prefix: C:/data')
    for (const n of ['user', 'root', 'goals', 'goal', 'workspace', 'workspaces', 'agent', 'skills', 'mcp']) {
      expect(text, n).toMatch(new RegExp(`^\\s*${n}: `, 'm'))
    }
    // 不是 JSON / 结构化数组
    expect(text).not.toContain('"items"')
    expect(text).not.toContain('ok: true')
  })

  it('公共前缀只写一次，子行只写父行之后的余段，且每行都带用途说明', () => {
    const text = pathListOf(CTX)
    // prefix 那一行之后不该再出现 'C:/data'
    expect(text.split('C:/data').length - 1).toBe(1)
    // root 就是 prefix 本身
    expect(lineOf(text, 'root')).toMatch(/^root: \. {2}# .+$/)
    // goal 只写目标 id（goals/g1 里的 goals 由祖先行交代）
    expect(lineOf(text, 'goal')).toMatch(/^ {4}goal: g1 {2}# .+$/)
    // workspace 只写自己那一段
    expect(lineOf(text, 'workspace')).toMatch(/^ {6}workspace: workspaces {2}# .+$/)
    // skills 挂在 agent 下，只写 skills；mcp 是 agent 下的 mcp.json
    expect(lineOf(text, 'skills')).toMatch(/^ {4}skills: skills {2}# .+$/)
    expect(lineOf(text, 'mcp')).toMatch(/^ {4}mcp: mcp\.json {2}# .+$/)
    // 祖先行完整写着余段（不被折叠掉）
    expect(lineOf(text, 'user')).toMatch(/^user: users\/u1 {2}# .+$/)
  })

  it('注册时必须声明用途：说明会跟着路径一起输出', () => {
    const text = pathListOf(CTX)
    // 内置路径无一漏说明
    for (const n of ['user', 'root', 'goals', 'goal', 'workspace', 'workspaces', 'agent', 'skills', 'mcp']) {
      expect(lineOf(text, n), n).toContain('  # ')
    }
    expect(lineOf(text, 'skills')).toContain('SKILL.md')
    expect(lineOf(text, 'mcp')).toContain('MCP')
  })

  it('取值是惰性的：同一次调用前改上下文，拿到的就是新路径', () => {
    const a = pathListOf({ ...CTX, goalId: 'g1' })
    const b = pathListOf({ ...CTX, goalId: 'g2' })
    expect(lineOf(a, 'goal')).toContain('g1')
    expect(lineOf(b, 'goal')).toContain('g2')
    expect(lineOf(a, 'goal')).not.toBe(lineOf(b, 'goal'))
  })

  it('workspaces 始终可用；workspace 用落盘编码后的节点 id，不能把 o: 直接拼进路径', () => {
    const noNode = pathListOf(CTX)
    expect(lineOf(noNode, 'workspaces')).toContain('workspaces')

    const oldOutline = pathListOf({ ...CTX, nodeId: 'o:d1' })
    expect(lineOf(oldOutline, 'workspace')).toContain('o%3ad1')
    expect(lineOf(oldOutline, 'workspace')).not.toContain('o:d1')
  })

  it('自定义项按名注册、同名重复注册不会把清单变长', () => {
    registerPath('probe', (c) => (c.userRoot ? c.userRoot + '/probe' : null), '测试用自定义路径')
    const once = pathListOf(CTX).split('\n').filter((l) => l.trim().startsWith('probe:')).length
    registerPath('probe', (c) => c.userRoot, '测试用同名覆盖')
    const again = pathListOf(CTX).split('\n').filter((l) => l.trim().startsWith('probe:')).length
    expect(once).toBe(1)
    expect(again).toBe(1)
  })

  it('没有上下文时明确失败，而不是回一张空清单', () => {
    const text = pathListOf({ userRoot: null, storageRoot: null, goalId: null, agentId: null })
    // 内置项全部取不到值 → 只剩测试里注册的 probe（它同样取不到 userRoot）
    expect(text.startsWith('error:')).toBe(true)
  })

  it('skills 目录就是 agent 目录下的 skills/', () => {
    expect(agentSkillsDirOf('tutor')).toBe('agents/tutor/skills')
  })
})
