/**
 * The real scan chain for the role-layer skill index: aliases in frontmatter must be parsed out,
 * and the role index exposes only id / name / aliases / description, leaking neither SKILL.md body
 * nor absolute paths.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const files = new Map<string, string>()
const dirs = new Map<string, string[]>()

vi.mock('../src/lib/storage', () => ({
  listUserDir: vi.fn(async (dir: string) =>
    (dirs.get(dir) ?? []).map((name) => ({ name, dir: true })),
  ),
  readUserText: vi.fn(async (path: string) => files.get(path) ?? null),
  userAbsPath: vi.fn((path: string) => '/abs/' + path),
}))

import { refreshAgentSkills, skillIndexSection, skillsOfAgent } from '../src/agent/skillStore'

describe('role Skill 索引的扫描与注入文本', () => {
  beforeEach(() => {
    files.clear()
    dirs.clear()
    dirs.set('agents', ['designer'])
    dirs.set('agents/designer/skills', ['process-feedback'])
    files.set(
      'agents/designer/skills/process-feedback/SKILL.md',
      [
        '---',
        'name: 流程反馈',
        'aliases: "环境反馈, 复盘"',
        'description: 反馈 harness 问题',
        '---',
        '',
        '# 正文',
        '这一段绝不能进 role 索引。',
      ].join('\n'),
    )
  })

  it('扫描时解析 aliases，正文不进索引', async () => {
    await refreshAgentSkills()
    const [skill] = skillsOfAgent('designer')
    expect(skill?.aliases).toEqual(['环境反馈', '复盘'])

    const text = skillIndexSection('designer')
    expect(text).toContain('`process-feedback`')
    expect(text).toContain('流程反馈')
    expect(text).toContain('环境反馈 / 复盘')
    expect(text).toContain('反馈 harness 问题')
    expect(text).not.toContain('/abs/')
    expect(text).not.toContain('这一段绝不能进 role 索引')
  })

  it('YAML 块列表的 aliases 也能解析', async () => {
    dirs.set('agents/designer/skills', ['block-skill'])
    files.set(
      'agents/designer/skills/block-skill/SKILL.md',
      ['---', 'name: 块技能', 'aliases:', '  - 甲', '  - 乙', 'description: 块写法', '---'].join('\n'),
    )
    await refreshAgentSkills()
    expect(skillsOfAgent('designer')[0]?.aliases).toEqual(['甲', '乙'])
  })
})
