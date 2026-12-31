/**
 * Prompt files: normalization, built-in/external file order, enablement, and runtime assembly.
 *
 * External file content lives in xml (compatible with legacy md) under prompts/ and agents/<id>/prompts/ (scanned by promptFileStore),
 * here the store is swapped for an in-memory fake file library to verify "explicit opt-in + per-layer orchestration".
 */
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_PROMPT_FILE_SETTINGS,
  normalizePromptFileSettings,
} from '../src/agent/promptFiles'
import { normalizeAgentSettings } from '../src/agent/settings'

vi.mock('../src/agent/promptFileStore', () => {
  const files = [
    {
      id: 'ext:补充规范.md',
      fileName: '补充规范.md',
      relPath: 'prompts/补充规范.md',
      scope: 'common',
      name: '补充规范',
      content: 'EXTERNAL-CONTENT',
    },
    {
      id: 'ext:work 附加.md',
      fileName: 'work 附加.md',
      relPath: 'prompts/work 附加.md',
      scope: 'common',
      name: 'work 附加',
      content: 'WORK-EXT',
    },
    {
      id: 'agent:tutor:导师专属.md',
      fileName: '导师专属.md',
      relPath: 'agents/tutor/prompts/导师专属.md',
      scope: 'agent',
      agentId: 'tutor',
      name: '导师专属',
      content: 'TUTOR-ONLY',
    },
  ]
  return {
    getExternalPromptFiles: (agentId?: string) =>
      agentId
        ? files.filter((file) => file.scope === 'common' || file.agentId === agentId)
        : files,
    subscribePromptFiles: () => () => {},
  }
})

const { buildPromptFileSystem, listPromptFiles } = await import('../src/learn/ai/promptFiles')

describe('提示词文件归一化', () => {
  it('保留 Agent 实体专属提示词并按层裁剪', () => {
    const settings = normalizeAgentSettings({
      profiles: {
        tutor: {
          prompts: [
            { id: 'p1', name: '角色补充', layer: 'role', content: 'ROLE' },
            { id: 'p2', name: '', layer: 'work', content: 'WORK' },
            { id: 'p1', name: '重复 id', layer: 'role', content: 'DUP' },
            { id: 'p3', name: '空正文', layer: 'role', content: '   ' },
          ],
        },
      },
    })
    expect(settings.profiles?.tutor?.prompts).toEqual([
      { id: 'p1', name: '角色补充', layer: 'role', content: 'ROLE' },
      { id: 'p2', name: 'Exclusive prompts', layer: 'work', content: 'WORK' },
    ])
  })

  it('旧数据没有字段时给空库', () => {
    expect(normalizePromptFileSettings(undefined)).toEqual(DEFAULT_PROMPT_FILE_SETTINGS)
    expect(normalizeAgentSettings({}).promptFiles).toEqual(DEFAULT_PROMPT_FILE_SETTINGS)
  })

  it('旧 external 字段被忽略；order / disabled 只保留合法 agent 与字符串 id', () => {
    const files = normalizePromptFileSettings({
      external: [{ id: 'ext-a', name: '旧版外置', layer: 'work', content: '内容 A' }],
      order: { tutor: { role: ['x', 'x', 'y'] }, nope: { role: ['z'] } },
      disabled: { tutor: { work: ['w'] } },
    })
    expect(files).not.toHaveProperty('external')
    expect(files.order?.tutor?.role).toEqual(['x', 'y'])
    expect(files.order).not.toHaveProperty('nope')
    expect(files.disabled?.tutor?.work).toEqual(['w'])
  })
})

describe('提示词文件装配', () => {
  it('只有显式加入当前层的文件才注入；没加入的外置文件不会自动应用', () => {
    const none = listPromptFiles('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS)
    expect(none.some((file) => file.id.startsWith('ext:'))).toBe(false)
    expect(none.some((file) => file.id.startsWith('agent:'))).toBe(false)
    expect(buildPromptFileSystem('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS)).not.toContain('EXTERNAL-CONTENT')
  })

  it('外部智能体 role 层只有通用执行基座，不包含任何学习执行基座', () => {
    const externalId = '新智能体' as never
    const listed = listPromptFiles(externalId, 'role', DEFAULT_PROMPT_FILE_SETTINGS)
    expect(listed.map((file) => file.id)).toEqual([`${externalId}-base`])
    // External agents share the tutor's generic execution base byte-for-byte: project role-work
    // architecture is generic, with no learning base, no API quick reference, no capability
    // self-description, no role division, and no compaction rules.
    const tutorBase = listPromptFiles('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS).find((file) => file.id === 'tutor-base')!
    expect(listed[0]?.content).toBe(tutorBase.content)
    expect(listed[0]?.content).toContain('<agent_common>')
    expect(listed[0]?.content).toContain('<speaking_style>')
    expect(listed[0]?.content).toContain('<collaboration_rules>')
    expect(listed[0]?.content).toContain('<channel_rules>')
    expect(listed[0]?.content).toContain('<agent_rules>')
    expect(listed[0]?.content).not.toContain('<learning_rules>')
    expect(listed[0]?.content).not.toContain('<compaction_rules>')
    expect(listed[0]?.content).not.toContain('<tool_capabilities>')
    expect(listed[0]?.content).not.toContain('角色分工')
    expect(listed[0]?.content).not.toContain('<my_capabilities>\n')
  })

  it('外部智能体 work 层只有通用执行基座', () => {
    const externalId = '新智能体' as never
    const listed = listPromptFiles(externalId, 'work', DEFAULT_PROMPT_FILE_SETTINGS)
    expect(listed.map((file) => file.id)).toEqual(['work-base'])
    expect(listed[0]?.content).toContain('internal working session')
    expect(listed[0]?.content).toContain('<role>')
    expect(listed[0]?.content).toContain('<task_rules>')
    expect(listed[0]?.content).toContain('<delivery_rules>')
    expect(listed[0]?.content).toContain('api.host.send')
    expect(listed[0]?.content).not.toContain('导师')
    expect(listed[0]?.content).not.toContain('<learning_rules>')
    expect(listed[0]?.content).not.toContain('<files_rules>')
    expect(listed[0]?.content).not.toContain('<learning_execution_rules>')
    expect(listed[0]?.content).not.toContain('api.node')
    expect(listed[0]?.content).not.toContain('api.chat')
    expect(listed[0]?.content).not.toContain('@docs/')
  })

  it('role 层按用户顺序注入已加入的外置文件；基座段置顶且不可停用', () => {
    const builtin = listPromptFiles('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS)
    const base = builtin.find((file) => file.id === 'tutor-base')!
    const learning = builtin.find((file) => file.id === 'tutor-learning-base')!
    const caps = builtin.find((file) => file.id === 'tutor-capabilities')!
    expect(base).toMatchObject({ id: 'tutor-base', enabled: true, pinned: true })
    expect(learning).toMatchObject({ id: 'tutor-learning-base', enabled: true, pinned: true })
    expect(caps).toMatchObject({ pinned: true })
    const settings = normalizePromptFileSettings({
      order: { tutor: { role: ['ext:补充规范.md'] } },
      disabled: {
        tutor: {
          role: builtin.filter((file) => file.builtin && !file.pinned).map((file) => file.id).concat(base.id),
        },
      },
    })
    expect(buildPromptFileSystem('tutor', 'role', settings)).toBe(
      `${base.content}\n\n${learning.content}\n\n${caps.content}\n\nEXTERNAL-CONTENT`,
    )
    const listed = listPromptFiles('tutor', 'role', settings)
    expect(listed[0]).toMatchObject({ id: 'tutor-base', pinned: true, enabled: true })
    expect(listed[1]).toMatchObject({ id: 'tutor-learning-base', pinned: true, enabled: true })
    expect(listed[2]).toMatchObject({ id: 'tutor-capabilities', pinned: true, enabled: true })
    expect(listed[3]).toMatchObject({
      id: 'ext:补充规范.md',
      order: 4,
      enabled: true,
      builtin: false,
      fileName: '补充规范.md',
      scope: 'common',
    })
  })

  it('专属文件只对所属 agent 可见，且同样需要显式加入', () => {
    const settings = normalizePromptFileSettings({
      order: { tutor: { role: ['agent:tutor:导师专属.md'] } },
    })
    const tutor = listPromptFiles('tutor', 'role', settings)
    expect(tutor.some((file) => file.id === 'agent:tutor:导师专属.md')).toBe(true)
    expect(buildPromptFileSystem('tutor', 'role', settings)).toContain('TUTOR-ONLY')

    const examiner = listPromptFiles('examiner', 'role', settings)
    expect(examiner.some((file) => file.id === 'agent:tutor:导师专属.md')).toBe(false)
  })

  it('同一文件在不同层分别选择、分别启停', () => {
    const settings = normalizePromptFileSettings({
      order: { tutor: { role: ['ext:补充规范.md'], work: ['ext:work 附加.md'] } },
      disabled: { tutor: { work: ['ext:work 附加.md'] } },
    })
    const work = listPromptFiles('tutor', 'work', settings)
    expect(work.some((file) => file.id === 'ext:补充规范.md')).toBe(false)
    expect(work.find((file) => file.id === 'ext:work 附加.md')?.enabled).toBe(false)
  })

  it('Agent 实体专属提示词按层追加，不占文件顺序也不受停用表影响', () => {
    const prompts = [
      { id: 'p1', name: 'role 专属', layer: 'role' as const, content: 'ROLE-INLINE' },
      { id: 'p2', name: 'work 专属', layer: 'work' as const, content: 'WORK-INLINE' },
    ]
    const role = listPromptFiles('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS, prompts)
    expect(role.at(-1)).toMatchObject({ id: 'inline:p1', inline: true, enabled: true, content: 'ROLE-INLINE' })
    expect(role.some((file) => file.id === 'inline:p2')).toBe(false)
    expect(buildPromptFileSystem('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS, prompts)).toContain('ROLE-INLINE')
    expect(buildPromptFileSystem('tutor', 'work', DEFAULT_PROMPT_FILE_SETTINGS, prompts)).toContain('WORK-INLINE')
  })
})
