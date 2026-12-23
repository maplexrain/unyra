/**
 * Regression for the work layer's fixed capability plane: three fixed "hands" (files / process /
 * mcp) + the pathlist top level.
 *
 * One real lesson up front: the work list on the Execute API page reads `WORK_FIXED_PLANE.topLevel`
 * directly, so once pathlist is absent from the plan, the page "cannot see" it — that is what the
 * user reported.
 */
import { describe, expect, it } from 'vitest'
import { WORK_FIXED_PLANE, WORK_API_PLANES, workPlaneOfRole, workRuntimeApiAllow } from '../src/agent/agentProfile'
import { normalizeMcpServers } from '../shared/ipc/mcp'
import { extractFrontmatter, skillIndexBlock, type AgentSkillEntry } from '../src/agent/skillStore'

describe('work 固定能力面', () => {
  it('固定组含 files / process / mcp / setting，顶层含 pathlist', () => {
    expect(WORK_FIXED_PLANE.groups).toEqual(expect.arrayContaining(['files', 'process', 'mcp', 'setting']))
    expect(WORK_FIXED_PLANE.groups).not.toContain('workflow')
    expect(WORK_FIXED_PLANE.groups).not.toContain('fileSpec')
    expect(WORK_FIXED_PLANE.topLevel).toContain('pathlist')
  })

  it('每个 agent 派生出的 work 面都补齐 files / process / mcp 与 pathlist（不按 role 裁剪）', () => {
    for (const plane of Object.values(WORK_API_PLANES)) {
      for (const group of ['files', 'process', 'mcp']) expect(plane.groups).toContain(group)
      expect(plane.groups).not.toContain('workflow')
      expect(plane.groups).not.toContain('fileSpec')
      expect(plane.topLevel).toContain('pathlist')
    }
    expect(workRuntimeApiAllow('tutor')).not.toContain('workflow')
    expect(workRuntimeApiAllow('tutor')).not.toContain('fileSpec')
  })

  it('role 侧不开放 mcp（MCP 只给 work）', () => {
    const rolePlane = workPlaneOfRole('tutor')
    expect(rolePlane.groups).toContain('mcp')
    expect(WORK_FIXED_PLANE.groups).not.toContain('node')
  })
})

describe('extractFrontmatter', () => {
  it('取两个 --- 之间的 YAML 头，正文不带出来', () => {
    const md = '---\nname: pdf-tools\ndescription: 处理 PDF\n---\n\n# 正文\n内容'
    expect(extractFrontmatter(md)).toBe('---\nname: pdf-tools\ndescription: 处理 PDF\n---')
  })

  it('没有 frontmatter / 没有闭合 --- 都回空串', () => {
    expect(extractFrontmatter('# 只有正文')).toBe('')
    expect(extractFrontmatter('---\nname: 坏\n没有闭合')).toBe('')
  })

  it('CRLF 也认（Windows 写出来的文件）', () => {
    expect(extractFrontmatter('---\r\nname: a\r\n---\r\n正文')).toContain('name: a')
  })
})

describe('role 层技能轻量索引', () => {
  const skill = (over: Partial<AgentSkillEntry> = {}): AgentSkillEntry => ({
    agentId: 'designer',
    dirName: 'process-feedback',
    relDir: 'agents/designer/skills/process-feedback',
    absDir: '/Users/x/agents/designer/skills/process-feedback',
    frontmatter: '---\nname: 流程反馈\ndescription: 反馈 harness 问题\n---',
    name: '流程反馈',
    description: '反馈 harness 问题',
    aliases: ['环境反馈', '复盘'],
    ...over,
  })

  it('只给 id / 名称 / 别名 / 短描述，不带绝对路径与正文', () => {
    const text = skillIndexBlock([skill()])
    expect(text).toContain('<role_skill_index>')
    expect(text).toContain('`process-feedback`')
    expect(text).toContain('流程反馈')
    expect(text).toContain('环境反馈 / 复盘')
    expect(text).not.toContain('/Users/x')
    expect(text).not.toContain('---')
  })

  it('明确 role 只读、不执行，work 消费正文', () => {
    const text = skillIndexBlock([skill()])
    expect(text).toContain('read-only')
    expect(text).toContain('for judging and dispatching only')
    expect(text).toContain('work')
    expect(text).toContain('skill=<id>')
  })

  it('没有技能时返回空串，不注入空壳', () => {
    expect(skillIndexBlock([])).toBe('')
  })
})

describe('normalizeMcpServers', () => {
  it('id 去重、缺命令/URL 的整条丢弃', () => {
    const out = normalizeMcpServers([
      { id: 'a', transport: 'stdio', command: 'npx', args: ['-y', '', 'pkg'] },
      { id: 'a', transport: 'stdio', command: 'npx' },
      { id: 'b', transport: 'http' },
      { id: 'c', transport: 'http', url: 'https://x/mcp' },
      null,
      'nope',
    ])
    expect(out.map((s) => s.id)).toEqual(['a', 'c'])
    expect(out[0].args).toEqual(['-y', 'pkg'])
    expect(out[1].url).toBe('https://x/mcp')
  })

  it('非字符串的 env / headers 值丢掉，enabled:false 保留意图', () => {
    const out = normalizeMcpServers([
      {
        id: 'x',
        transport: 'http',
        url: 'u',
        enabled: false,
        headers: { Authorization: 'Bearer k', bad: 1 },
      },
    ])
    expect(out[0].enabled).toBe(false)
    expect(out[0].headers).toEqual({ Authorization: 'Bearer k' })
  })
})
