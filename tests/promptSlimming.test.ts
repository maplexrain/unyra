/**
 * Prompt slimming regression (2026-12-20): conditional blocks and low-frequency API group
 * collapsing.
 *
 * - `<compaction_rules>` is injected only on compact turns (role layer);
 * - `<skill_rules>` is injected only when the agent has skills mounted (work layer);
 * - `<file_content_rules>` is injected only for file-content tasks (work layer);
 * - omitted options keep the complete static copy (settings preview / static builds);
 * - low-frequency groups (mcp / process / browser) collapse to one line with a `__help()` pointer.
 */
import { describe, expect, it } from 'vitest'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { getAgentPromptSections, joinPromptSections } from '../src/learn/ai/promptSections'
import { roleSharedPrefixFor, SHARED_AGENT_PREFIX } from '../src/learn/ai/agentSharedPrefix'
import { buildPromptFileSystem } from '../src/learn/ai/promptFiles'
import { DEFAULT_PROMPT_FILE_SETTINGS } from '../src/agent/promptFiles'

describe('按需注入：compaction_rules 只在压缩轮', () => {
  it('普通轮的 role 提示词不含 <compaction_rules>，压缩轮/默认完整版包含', () => {
    const normal = joinPromptSections(getAgentPromptSections('tutor', { compactTurn: false }))
    expect(normal).not.toContain('<compaction_rules>')
    expect(normal).not.toContain('Long-session handoff summary')
    // 其余共享前缀段仍在
    expect(normal).toContain('<speaking_style>')
    expect(normal).toContain('<collaboration_rules>')
    expect(normal).toContain('<channel_rules>')

    const compact = joinPromptSections(getAgentPromptSections('tutor', { compactTurn: true }))
    expect(compact).toContain('<compaction_rules>')
    expect(compact).toContain('Long-session handoff summary')
    // 默认（不传选项）即完整静态版，设置页预览与测试保持一致
    expect(joinPromptSections(getAgentPromptSections('tutor'))).toBe(compact)
    expect(buildPromptFileSystem('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS)).toContain('<compaction_rules>')
  })

  it('外部智能体同样按 compactTurn 开关 compaction 块', () => {
    const externalId = '新智能体' as never
    expect(joinPromptSections(getAgentPromptSections(externalId, { compactTurn: false }))).not.toContain(
      '<compaction_rules>',
    )
  })

  it('roleSharedPrefixFor({ compactTurn: false }) 等于完整前缀去掉 compaction 块', () => {
    const bare = roleSharedPrefixFor({ compactTurn: false })
    expect(bare).not.toContain('<compaction_rules>')
    expect(SHARED_AGENT_PREFIX.startsWith(bare)).toBe(true)
    expect(SHARED_AGENT_PREFIX.slice(bare.length)).toContain('<compaction_rules>')
  })
})

describe('按需注入：work 层 skill_rules / file_content_rules', () => {
  it('默认完整版含全部块', () => {
    const full = buildWorkSystem('tutor')
    expect(full).toContain('<skill_rules>')
    expect(full).toContain('Only skill frontmatter is injected')
    expect(full).toContain('<file_content_rules>')
    expect(full).toContain('workflow id: file-content')
  })

  it('无 skill 时省略 skill_rules；非文件任务时省略 file_content_rules', () => {
    const lean = buildWorkSystem('tutor', { skills: false, fileContent: false })
    expect(lean).not.toContain('<skill_rules>')
    expect(lean).not.toContain('Only skill frontmatter is injected')
    expect(lean).not.toContain('<file_content_rules>')
    expect(lean).not.toContain('workflow id: file-content')
    // 其余块保持在场
    expect(lean).toContain('<role>')
    expect(lean).toContain('<execution_rules>')
    expect(lean).toContain('<web_search_policy>')
    expect(lean).toContain('<task_rules>')
    expect(lean).toContain('<delivery_rules>')
    expect(lean).toContain('<workspace_rules>')
  })

  it('只开一个条件块时只多出对应块', () => {
    const onlySkills = buildWorkSystem('tutor', { skills: true, fileContent: false })
    expect(onlySkills).toContain('<skill_rules>')
    expect(onlySkills).not.toContain('<file_content_rules>')
    const onlyFile = buildWorkSystem('tutor', { skills: false, fileContent: true })
    expect(onlyFile).not.toContain('<skill_rules>')
    expect(onlyFile).toContain('<file_content_rules>')
  })

  it('buildPromptFileSystem 透传选项，默认完整', () => {
    const lean = buildPromptFileSystem('tutor', 'work', DEFAULT_PROMPT_FILE_SETTINGS, [], undefined, {
      skills: false,
      fileContent: false,
    })
    expect(lean).not.toContain('<skill_rules>')
    expect(lean).not.toContain('<file_content_rules>')
    for (const role of ['examiner', 'designer', 'dispatcher'] as const) {
      expect(buildWorkSystem(role, { skills: false, fileContent: false })).not.toContain('<file_content_rules>')
    }
  })
})

describe('低频组折叠为一行（全签名留给 __help）', () => {
  it('mcp / process / browser 折叠；web / task / setting / files 完整保留', () => {
    const text = buildWorkSystem('tutor', { skills: false, fileContent: false })
    expect(text).toContain('#### api.mcp —')
    expect(text).toContain('`api.mcp.*` —')
    expect(text).toContain('api.mcp.__help()')
    expect(text).toContain('#### api.process —')
    expect(text).toContain('`api.process.*` —')
    expect(text).toContain('#### api.browser —')
    expect(text).toContain('`api.browser.*` —')
    expect(text).toContain('api.browser.__help()')
    // 折叠组不再逐方法铺签名
    expect(text).not.toContain('process.run(')
    expect(text).not.toContain('browser.waitFor(')
    // 高频组保持原样
    expect(text).toContain('#### api.web —')
    expect(text).toContain('api.web.search')
    expect(text).toContain('api.task.submit')
    expect(text).toContain('api.setting.set')
  })
})