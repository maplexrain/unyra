/**
 * Prompt slimming & format regression (2026-12-20, second pass).
 *
 * - Cache-friendly ordering: `<compaction_rules>` is a tail block appended only on compact turns;
 *   `<skill_rules>` / `<file_content_rules>` are conditional tails at the end of the work prompt;
 * - omitted options keep the complete static copy (settings preview / static builds);
 * - low-frequency groups (mcp / process / browser) collapse to one line with a `__help()` pointer;
 * - compact signature quick reference (work): one line per group, no repeated `api.<group>.` prefix;
 * - Markdown syntax: no raw triple-backtick text, no nested bold.
 */
import { describe, expect, it } from 'vitest'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { getAgentPromptSections, joinPromptSections } from '../src/learn/ai/promptSections'
import { roleCompactionBlockFor, SHARED_AGENT_PREFIX } from '../src/learn/ai/agentSharedPrefix'
import { buildPromptFileSystem } from '../src/learn/ai/promptFiles'
import { buildTeacherSystem } from '../src/learn/ai/teacherSystem'
import { DEFAULT_PROMPT_FILE_SETTINGS } from '../src/agent/promptFiles'

describe('按需注入：compaction_rules 只在压缩轮且位于提示词尾部', () => {
  it('普通轮的 role 提示词不含 <compaction_rules>，压缩轮/默认完整版包含', () => {
    const normal = joinPromptSections(getAgentPromptSections('tutor', { compactTurn: false }))
    expect(normal).not.toContain('<compaction_rules>')
    expect(normal).not.toContain('Long-session handoff summary')
    expect(normal).toContain('<speaking_style>')
    expect(normal).toContain('<collaboration_rules>')
    expect(normal).toContain('<channel_rules>')

    const compact = joinPromptSections(getAgentPromptSections('tutor', { compactTurn: true }))
    expect(compact).toContain('<compaction_rules>')
    expect(compact).toContain('Long-session handoff summary')
    expect(joinPromptSections(getAgentPromptSections('tutor'))).toBe(compact)
    expect(buildPromptFileSystem('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS)).toContain('<compaction_rules>')
  })

  it('compaction 块拼在提示词最末尾（不打断静态前缀缓存）', () => {
    const compact = buildTeacherSystem()
    expect(compact.endsWith('</compaction_rules>')).toBe(true)
    // 静态共享前缀在压缩轮与普通轮完全一致
    expect(compact.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
    expect(SHARED_AGENT_PREFIX).not.toContain('<compaction_rules>')
    // compaction 位于 role 段末尾，而不是夹在共享前缀中间
    expect(compact.indexOf('<compaction_rules>')).toBeGreaterThan(compact.indexOf('<duties>'))
  })

  it('外部智能体同样按 compactTurn 开关 compaction 块', () => {
    const externalId = '新智能体' as never
    expect(joinPromptSections(getAgentPromptSections(externalId, { compactTurn: false }))).not.toContain(
      '<compaction_rules>',
    )
    expect(roleCompactionBlockFor({ compactTurn: false })).toBe('')
  })
})

describe('按需注入：work 层 skill_rules / file_content_rules 尾部注入', () => {
  it('默认完整版含全部块，且条件块位于静态内容之后（提示词尾部）', () => {
    const full = buildWorkSystem('tutor')
    expect(full).toContain('<skill_rules>')
    expect(full).toContain('Only skill frontmatter is injected')
    expect(full).toContain('<file_content_rules>')
    expect(full).toContain('workflow id: file-content')
    expect(full.indexOf('<skill_rules>')).toBeGreaterThan(full.indexOf('<work_discipline>'))
    expect(full.indexOf('<file_content_rules>')).toBeGreaterThan(full.indexOf('<skill_rules>'))
  })

  it('无 skill 时省略 skill_rules；非文件任务时省略 file_content_rules', () => {
    const lean = buildWorkSystem('tutor', { skills: false, fileContent: false })
    expect(lean).not.toContain('<skill_rules>')
    expect(lean).not.toContain('Only skill frontmatter is injected')
    expect(lean).not.toContain('<file_content_rules>')
    expect(lean).not.toContain('workflow id: file-content')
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

describe('低频组折叠与紧凑签名速查', () => {
  it('mcp / process / browser 折叠；web / task / setting / files 一行签名', () => {
    const text = buildWorkSystem('tutor', { skills: false, fileContent: false })
    expect(text).toContain('#### api.mcp —')
    expect(text).toContain('`api.mcp.*` —')
    expect(text).toContain('api.mcp.__help()')
    expect(text).toContain('#### api.process —')
    expect(text).toContain('`api.process.*` —')
    expect(text).toContain('#### api.browser —')
    expect(text).toContain('`api.browser.*` —')
    expect(text).toContain('api.browser.__help()')
    expect(text).not.toContain('process.run(')
    expect(text).not.toContain('browser.waitFor(')
    // 高频组保持在场（紧凑单行签名）
    expect(text).toContain('#### api.web —')
    expect(text).toContain('`fetch(url | { url })` | `search(')
    expect(text).toContain('`submit({ force? })`')
    expect(text).toContain('`set(id, options, description?)`')
  })

  it('紧凑签名不重复 api.<group>. 前缀，也不逐方法铺废话描述', () => {
    const text = buildWorkSystem('tutor', { skills: false, fileContent: false })
    expect(text).toContain('`set({ key, value, ttlMs? })` | `get(key)`')
    expect(text).not.toContain('`api.tmp.set({ key, value, ttlMs? })`')
    expect(text).not.toContain('`api.node.list({ kind?, goalId?, detached? }?)`')
    expect(text).not.toContain('Store a temporary value')
    expect(text).not.toContain('Create a directory')
    // 保留反直觉提示
    expect(text).toContain('all async (await)')
    expect(text).toContain('8s hard timeout')
  })
})

describe('Markdown 语法卫生', () => {
  it('系统提示词里不出现未闭合的行内三反引号，也不嵌套加粗', () => {
    for (const text of [buildTeacherSystem(), buildWorkSystem('tutor'), buildWorkSystem('designer')]) {
      expect(text).not.toMatch(/[^`]```[a-z]+ fences/)
      expect(text).not.toContain('(data tree, **read-only')
      expect(text).not.toContain('### Speaking style')
      expect(text).not.toContain('### Long-session handoff summary')
    }
  })

  it('系统提示词不含任何 Markdown 加粗语法（**）', () => {
    for (const text of [buildTeacherSystem(), buildWorkSystem('tutor'), buildWorkSystem('designer'), buildWorkSystem('examiner')]) {
      expect(text).not.toContain('**')
    }
  })

  it('除合法代码围栏外，每一行的行内反引号都成对闭合', () => {
    for (const text of [buildTeacherSystem(), buildWorkSystem('tutor'), buildWorkSystem('designer')]) {
      const odd = text
        .split('\n')
        .filter((line) => !/^\s*```/.test(line))
        .filter((line) => (line.match(/`/g)?.length ?? 0) % 2 === 1)
      expect(odd).toEqual([])
    }
  })
})