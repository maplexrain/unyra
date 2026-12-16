/**
 * Four hard rules for the pathlist (application path roster):
 * 1. Registered entries are **functions**; values resolve at call time — switching goal / agent reflects immediately;
 * 2. The return is **one text block**: first line common prefix, the rest one per line, indentation marks parent/child dirs;
 * 3. Child lines write only "the remainder after the parent line", no repeat of segments the parent already stated (key to saving tokens);
 * 4. When nothing is available, return text starting with `error:`, never faking success with an empty list.
 */
import { describe, expect, it } from 'vitest'
import { pathListOf, registerPath } from '../src/agent/sandbox/pathRegistry'
import { agentSkillsDirOf } from '../src/agent/agentPaths'

const CTX = { userRoot: 'C:/data/users/u1', storageRoot: 'C:/data', goalId: 'g1', agentId: 'tutor' }

/** Fetch the line for a given name (including indentation) */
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
    // Not JSON / a structured array
    expect(text).not.toContain('"items"')
    expect(text).not.toContain('ok: true')
  })

  it('公共前缀只写一次，子行只写父行之后的余段，且每行都带用途说明', () => {
    const text = pathListOf(CTX)
    // 'C:/data' must not reappear after the prefix line
    expect(text.split('C:/data').length - 1).toBe(1)
    // root is the prefix itself
    expect(lineOf(text, 'root')).toMatch(/^root: \. {2}# .+$/)
    // goal writes only the goal id (the goals segment in goals/g1 is stated by the ancestor line)
    expect(lineOf(text, 'goal')).toMatch(/^ {4}goal: g1 {2}# .+$/)
    // workspace writes only its own segment
    expect(lineOf(text, 'workspace')).toMatch(/^ {6}workspace: workspaces {2}# .+$/)
    // skills hangs under agent, writes only skills; mcp is mcp.json under agent
    expect(lineOf(text, 'skills')).toMatch(/^ {4}skills: skills {2}# .+$/)
    expect(lineOf(text, 'mcp')).toMatch(/^ {4}mcp: mcp\.json {2}# .+$/)
    // The ancestor line keeps the full remainder (not folded away)
    expect(lineOf(text, 'user')).toMatch(/^user: users\/u1 {2}# .+$/)
  })

  it('注册时必须声明用途：说明会跟着路径一起输出', () => {
    const text = pathListOf(CTX)
    // Every built-in path has a description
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
    // No built-in resolves → only the probe registered in the test remains (it also cannot resolve userRoot)
    expect(text.startsWith('error:')).toBe(true)
  })

  it('skills 目录就是 agent 目录下的 skills/', () => {
    expect(agentSkillsDirOf('tutor')).toBe('agents/tutor/skills')
  })
})
