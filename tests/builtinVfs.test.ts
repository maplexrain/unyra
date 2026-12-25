/**
 * Built-in virtual directory @unyra: build-time packed files, read-only files API interception,
 * and the pathlist roster entry.
 */
import { describe, expect, it } from 'vitest'
import {
  BUILTIN_ALIAS,
  BUILTIN_READONLY_ERROR,
  builtinList,
  builtinRead,
  builtinStat,
  resolveBuiltinPath,
} from '../src/agent/builtinVfs'
import { installFiles } from '../src/agent/sandbox/api/files'
import { pathListOf } from '../src/agent/sandbox/pathRegistry'

describe('@unyra 内置虚拟目录', () => {
  it('根目录包含 skills / agents 与 README；全局与 agent 自己的 skill 分开存放', () => {
    const root = builtinList('@unyra')
    expect(root.ok).toBe(true)
    if (!root.ok) return
    expect(root.entries.map((e) => e.name)).toEqual(expect.arrayContaining(['README.md', 'skills', 'agents']))
    expect(root.entries.find((e) => e.name === 'skills')?.isDirectory).toBe(true)
    expect(root.entries.find((e) => e.name === 'agents')?.isDirectory).toBe(true)

    const skills = builtinList('@unyra/skills')
    expect(skills.ok).toBe(true)
    if (!skills.ok) return
    const names = skills.entries.map((e) => e.name)
    expect(names).toEqual(expect.arrayContaining(['process-feedback', 'workflow-compact']))
    expect(names).not.toContain('workflow-teach-node')

    const tutorSkills = builtinList('@unyra/agents/tutor/skills')
    expect(tutorSkills.ok).toBe(true)
    if (!tutorSkills.ok) return
    expect(tutorSkills.entries.map((e) => e.name)).toEqual(
      expect.arrayContaining(['workflow-teach-node', 'workflow-outline', 'workflow-explain']),
    )
    const designerSkills = builtinList('@unyra/agents/designer/skills')
    expect(designerSkills.ok).toBe(true)
    if (designerSkills.ok) {
      expect(designerSkills.entries.map((e) => e.name)).toEqual(
        expect.arrayContaining(['content-generation', 'workflow-classroom', 'workflow-file-content']),
      )
    }
  })

  it('stat / read 支持文本、分片、base64，并拒绝越界路径', () => {
    const file = '@unyra/skills/process-feedback/SKILL.md'
    const stat = builtinStat(file)
    expect(stat.ok).toBe(true)
    if (stat.ok) {
      expect(stat.stat.exists).toBe(true)
      expect(stat.stat.isFile).toBe(true)
      expect(stat.stat.size).toBeGreaterThan(0)
    }

    const full = builtinRead(file)
    expect(full.ok).toBe(true)
    if (!full.ok) return
    expect(full.content).toContain('Process Feedback')
    expect(full.content).toContain('references/feedback-template.md')

    const sliced = builtinRead(file, { offset: 5, maxBytes: 20 })
    expect(sliced.ok).toBe(true)
    if (sliced.ok) expect(sliced.content).toBe(full.content.slice(5, 25))

    const b64 = builtinRead(file, { encoding: 'base64' })
    expect(b64.ok).toBe(true)
    if (b64.ok) {
      const bin = atob(b64.content)
      const decoded = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
      expect(decoded).toBe(full.content)
    }

    expect(resolveBuiltinPath('@unyra/../secret').ok).toBe(false)
    expect(resolveBuiltinPath('@unyra/a//b').ok).toBe(false)
    expect(builtinRead('@unyra/skills/process-feedback').ok).toBe(false)
    expect(builtinRead('@unyra/not-found.md').ok).toBe(false)
  })

  it('files API 读取/列目录/stat 走虚拟目录，写操作统一报只读错误', async () => {
    const api: Record<string, unknown> = {}
    installFiles(api, { paths: () => ({ goalId: 'g1' }) } as never, [])
    const files = api.files as Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>

    const read = await files.read('@unyra/README.md')
    expect(read.ok).toBe(true)
    expect(String(read.content)).toContain('Built-in Virtual Directory')

    const list = await files.list('@unyra/agents/tutor/skills')
    expect(list.ok).toBe(true)
    expect((list.entries as Array<{ name: string }>).map((e) => e.name)).toContain('workflow-teach-node')

    const stat = await files.stat('@unyra/README.md')
    expect(stat.ok).toBe(true)
    expect((stat.stat as { isFile: boolean }).isFile).toBe(true)

    const readonlyCalls: Array<Promise<Record<string, unknown>>> = [
      files.write('@unyra/new.md', 'x'),
      files.edit('@unyra/README.md', { content: 'x' }),
      files.mkdir('@unyra/new-dir'),
      files.delete('@unyra/README.md'),
      files.move('@unyra/README.md', '@files/readme.md'),
      files.copy('@unyra/README.md', '@unyra/copied.md'),
    ]
    for (const call of readonlyCalls) {
      const res = await call
      expect(res).toMatchObject({ ok: false, error: BUILTIN_READONLY_ERROR })
    }
  })

  it('pathlist 追加只读内置目录别名', () => {
    const text = pathListOf({ userRoot: 'C:/data/users/u1', storageRoot: 'C:/data', goalId: 'g1', agentId: 'tutor' })
    expect(text.split('\n')[0]).toBe('prefix: C:/data')
    expect(text).toContain(`builtin: ${BUILTIN_ALIAS}  #`)
  })
})