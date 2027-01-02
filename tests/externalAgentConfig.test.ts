// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import {
  agentConfigPathOf,
  agentPromptsDirOf,
} from '../src/agent/agentPaths'
import { normalizeAgentProfileRecord } from '../src/agent/agentConfig'
import {
  createExternalAgent,
  deleteExternalAgent,
  flushExternalAgentWrites,
  getExternalAgents,
  hydrateExternalAgents,
} from '../src/agent/externalAgentStore'
import { createExternalAgentFromSpec } from '../src/agent/agentCreation'
import { profileOf, resetAgentProfile, updateAgentProfile, updateAgentPromptFiles } from '../src/agent/agentProfile'
import { loadAgentSettings } from '../src/agent/settings'
import { copySharedPromptToAgent, hydratePromptFiles, promptFileIdOf } from '../src/agent/promptFileStore'
import { listPromptFiles } from '../src/learn/ai/promptFiles'
import { flushCommits, refreshStorageRoot, setUserScope } from '../src/lib/storage'
import { hydrateUserSettings, readUserSettings } from '../src/lib/userSettings'

const UID = 'u1'
const SETTING_KEY = `users/${UID}/setting.yaml`

type FakeDisk = {
  files: Map<string, string>
  yaml: Map<string, unknown>
  dirs: Set<string>
  root: string
}

function installFakeStorage(initial: {
  files?: Record<string, string>
  yaml?: Record<string, unknown>
} = {}): FakeDisk {
  const disk: FakeDisk = {
    files: new Map(Object.entries(initial.files ?? {})),
    yaml: new Map(Object.entries(initial.yaml ?? {})),
    dirs: new Set<string>(),
    root: 'mem',
  }
  const key = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const storage = {
    info: async () => ({ root: disk.root, defaultRoot: disk.root, isDefault: true }),
    read: async (p: string) => {
      const value = disk.files.get(key(p))
      return value === undefined ? { ok: false, error: 'not found' } : { ok: true, content: value }
    },
    write: async (p: string, content: string) => {
      disk.files.set(key(p), content)
      return { ok: true }
    },
    readYaml: async (p: string) =>
      disk.yaml.has(key(p))
        ? { ok: true, data: disk.yaml.get(key(p)) }
        : { ok: false, error: 'not found' },
    writeYaml: async (p: string, data: unknown) => {
      disk.yaml.set(key(p), data)
      return { ok: true }
    },
    list: async (p: string) => {
      const prefix = `${key(p)}/`
      const entries = new Map<string, { name: string; dir: boolean }>()
      for (const file of disk.files.keys()) {
        if (!file.startsWith(prefix)) continue
        const rest = file.slice(prefix.length)
        if (!rest) continue
        const [name, ...tail] = rest.split('/')
        if (!name) continue
        entries.set(name, { name, dir: tail.length > 0 })
      }
      for (const dir of disk.dirs) {
        if (!dir.startsWith(prefix)) continue
        const rest = dir.slice(prefix.length)
        if (!rest) continue
        const [name, ...tail] = rest.split('/')
        if (!name) continue
        if (tail.length === 0) entries.set(name, { name, dir: true })
      }
      return { ok: true, entries: [...entries.values()] }
    },
    mkdir: async (p: string) => {
      disk.dirs.add(key(p))
      return { ok: true }
    },
    remove: async (p: string) => {
      const target = key(p)
      for (const file of [...disk.files.keys()]) {
        if (file === target || file.startsWith(`${target}/`)) disk.files.delete(file)
      }
      for (const dir of [...disk.dirs]) {
        if (dir === target || dir.startsWith(`${target}/`)) disk.dirs.delete(dir)
      }
      return { ok: true }
    },
  }
  ;(globalThis as unknown as { window: unknown }).window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    mojiNative: { storage, local: {} },
  }
  return disk
}

async function bootFresh(files: Record<string, string> = {}, settingAgent: unknown = {}): Promise<FakeDisk> {
  const disk = installFakeStorage({
    files,
    yaml: { [SETTING_KEY]: { version: 1, agent: settingAgent } },
  })
  setUserScope(UID)
  await refreshStorageRoot()
  await hydrateUserSettings(UID)
  await hydrateExternalAgents(UID)
  await hydratePromptFiles(UID)
  return disk
}

function readDiskJson(disk: FakeDisk, rel: string): Record<string, unknown> {
  const raw = disk.files.get(`users/${UID}/${rel}`)
  expect(raw, `${rel} should exist`).toBeTruthy()
  return JSON.parse(raw!) as Record<string, unknown>
}

afterEach(async () => {
  await flushExternalAgentWrites()
  await flushCommits()
  setUserScope(null)
  await hydrateUserSettings(null)
  await hydrateExternalAgents(null)
  await hydratePromptFiles(null)
})

describe('外部 Agent 配置统一到 agents/<id>/', () => {
  it('创建规格可一次写入简介、头像、基线角色与专属提示词，并立即进入名册', async () => {
    const disk = await bootFresh()
    const result = await createExternalAgentFromSpec({
      name: '口语教练',
      bio: '陪你练口语，纠正发音和表达',
      rolePrompt: 'You are a patient spoken-English coach. Correct pronunciation and keep the learner speaking.',
      avatar: 'spark',
      baseRole: 'examiner',
    })
    expect(result.ok).toBe(true)
    expect(result.agent).toMatchObject({
      name: '口语教练',
      bio: '陪你练口语，纠正发音和表达',
      avatar: 'spark',
      baseRole: 'examiner',
    })
    const id = result.agent!.id
    await flushExternalAgentWrites()
    expect(readDiskJson(disk, agentConfigPathOf(id))).toMatchObject({
      name: '口语教练',
      bio: '陪你练口语，纠正发音和表达',
      avatar: 'spark',
      baseRole: 'examiner',
      prompts: [
        {
          id: 'role-prompt',
          name: 'Role instructions',
          layer: 'role',
          content: 'You are a patient spoken-English coach. Correct pronunciation and keep the learner speaking.',
        },
      ],
    })
    expect(getExternalAgents().map((a) => a.id)).toContain(id)
    expect(loadAgentSettings().profiles?.[id]).toMatchObject({
      name: '口语教练',
      bio: '陪你练口语，纠正发音和表达',
      external: true,
    })

    // Invalid / missing catalog avatar falls back to the creator icon; unknown base role falls back to tutor
    const fallback = await createExternalAgentFromSpec({
      name: '笔记助手',
      rolePrompt: 'You turn rough notes into clean outlines.',
      avatar: 'not-a-real-avatar',
      baseRole: 'researcher',
    })
    expect(fallback.ok).toBe(true)
    expect(fallback.agent).toMatchObject({ avatar: 'spark', baseRole: 'tutor' })
    expect(fallback.agent?.bio).toBe('You turn rough notes into clean outlines.')

    expect(await createExternalAgentFromSpec(null)).toMatchObject({ ok: false })
    expect(await createExternalAgentFromSpec({ name: '', rolePrompt: 'x' })).toMatchObject({ ok: false })
    expect(await createExternalAgentFromSpec({ name: '空提示词', rolePrompt: '   ' })).toMatchObject({ ok: false })
  })

  it('创建时只写目录：agent.json + prompts/ + assets/，setting.yaml 不出现外部 profile', async () => {
    const disk = await bootFresh()
    const created = await createExternalAgent('Writer')
    expect(created).toBeTruthy()
    const id = created!.id
    await flushExternalAgentWrites()

    const cfg = readDiskJson(disk, agentConfigPathOf(id))
    expect(cfg).toMatchObject({ schemaVersion: 2, name: 'Writer' })
    expect(cfg).not.toHaveProperty('id')
    expect(cfg).not.toHaveProperty('profile')
    expect(disk.dirs.has(`users/${UID}/${agentPromptsDirOf(id)}`)).toBe(true)

    const rawSetting = readUserSettings('agent') as { profiles?: Record<string, unknown> }
    expect(rawSetting.profiles?.[id]).toBeUndefined()
    expect(loadAgentSettings().profiles?.[id]).toMatchObject({ name: 'Writer', external: true })
    expect(getExternalAgents().map((a) => a.id)).toContain(id)

    expect(await deleteExternalAgent(id)).toBe(true)
    expect(disk.files.has(`users/${UID}/agents/${id}/agent.json`)).toBe(false)
    expect(loadAgentSettings().profiles?.[id]).toBeUndefined()
  })

  it('模型 / 策略 / API / 工作流 / 专属提示词都写入 agent.json，重置保留身份与 baseRole', async () => {
    const disk = await bootFresh()
    const created = await createExternalAgent('教练')
    const id = created!.id

    updateAgentProfile(id, {
      name: '数学教练',
      bio: '盯住解题步骤',
      avatar: 'assets/a.png',
      baseRole: 'tutor',
      providerId: 'p1',
      model: 'm1',
      effort: 'high',
      apiAdditions: [{ layer: 'work', group: 'web' }],
      prompts: [{ id: 'p-inline', name: 'Only me', layer: 'role', content: 'Be strict' }],
      workflowDefs: [
        {
          id: 'wf-custom',
          name: 'Custom workflow',
          description: 'desc',
          params: [],
          todoList: ['Do it'],
        },
      ],
    })
    await flushExternalAgentWrites()

    const cfg = readDiskJson(disk, agentConfigPathOf(id))
    expect(cfg).toMatchObject({
      name: '数学教练',
      bio: '盯住解题步骤',
      avatar: 'assets/a.png',
      baseRole: 'tutor',
      providerId: 'p1',
      model: 'm1',
      effort: 'high',
      apiAdditions: [{ layer: 'work', group: 'web' }],
    })
    expect(Array.isArray(cfg.prompts)).toBe(true)
    expect(Array.isArray(cfg.workflowDefs)).toBe(true)
    expect(profileOf(loadAgentSettings(), id)).toMatchObject({
      name: '数学教练',
      providerId: 'p1',
      model: 'm1',
      avatar: 'assets/a.png',
      baseRole: 'tutor',
    })

    resetAgentProfile(id)
    await flushExternalAgentWrites()
    const resetCfg = readDiskJson(disk, agentConfigPathOf(id))
    expect(resetCfg).toMatchObject({ name: '数学教练', bio: '盯住解题步骤', avatar: 'assets/a.png', baseRole: 'tutor' })
    expect(resetCfg).not.toHaveProperty('providerId')
    expect(resetCfg).not.toHaveProperty('prompts')
    expect(resetCfg).not.toHaveProperty('workflowDefs')
    expect(resetCfg).not.toHaveProperty('promptFiles')
    expect(profileOf(loadAgentSettings(), id).name).toBe('数学教练')
  })

  it('外部 Agent 自己的 prompts/ 自动生效；顺序与停用写入 agent.json 的文件名', async () => {
    const files = {
      [`users/${UID}/agents/coach/agent.json`]: JSON.stringify({ schemaVersion: 2, name: 'Coach' }),
      [`users/${UID}/agents/coach/prompts/a.xml`]: 'A',
      [`users/${UID}/agents/coach/prompts/b.xml`]: 'B',
    }
    const disk = await bootFresh(files)

    const roleFiles = listPromptFiles('coach' as never, 'role', loadAgentSettings().promptFiles, [], 'coach' as never)
    expect(roleFiles.filter((f) => !f.builtin).map((f) => f.name)).toEqual(['a', 'b'])

    updateAgentPromptFiles('coach', {
      order: { coach: { role: ['coach-base', promptFileIdOf('b.xml', 'coach')] } } as never,
      disabled: { coach: { role: [promptFileIdOf('a.xml', 'coach')] } } as never,
    })
    await flushExternalAgentWrites()
    const cfg = readDiskJson(disk, 'agents/coach/agent.json')
    expect(cfg.promptFiles).toEqual({
      order: { role: ['b.xml'] },
      disabled: { role: ['a.xml'] },
    })
    const after = listPromptFiles('coach' as never, 'role', loadAgentSettings().promptFiles, [], 'coach' as never)
    expect(after.filter((f) => !f.builtin).map((f) => [f.name, f.enabled])).toEqual([
      ['b', true],
      ['a', false],
    ])

    // 删掉文件后重载，配置中的旧文件名不复活
    disk.files.delete(`users/${UID}/agents/coach/prompts/a.xml`)
    await hydratePromptFiles(UID)
    const shrunk = listPromptFiles('coach' as never, 'role', loadAgentSettings().promptFiles, [], 'coach' as never)
    expect(shrunk.filter((f) => !f.builtin).map((f) => f.name)).toEqual(['b'])
  })

  it('公共提示词添加到外部 Agent 时复制进它的 prompts/ 目录', async () => {
    const disk = await bootFresh({
      [`users/${UID}/prompts/shared.xml`]: '<shared>rules</shared>',
    })
    const created = await createExternalAgent('copycat')
    const id = created!.id
    await hydratePromptFiles(UID)

    const copied = await copySharedPromptToAgent('shared.xml', id)
    expect(copied).toBeTruthy()
    expect(copied!.scope).toBe('agent')
    expect(copied!.agentId).toBe(id)
    expect(disk.files.get(`users/${UID}/agents/${id}/prompts/shared.xml`)).toBe('<shared>rules</shared>')

    // same content is idempotent; different content with the same name gets a suffix
    const again = await copySharedPromptToAgent('shared.xml', id)
    expect(again!.fileName).toBe('shared.xml')
    disk.files.set(`users/${UID}/prompts/shared.xml`, '<shared>changed</shared>')
    await hydratePromptFiles(UID)
    const second = await copySharedPromptToAgent('shared.xml', id)
    expect(second!.fileName).toBe('shared-2.xml')
    expect(disk.files.get(`users/${UID}/agents/${id}/prompts/shared-2.xml`)).toBe('<shared>changed</shared>')
  })
})

describe('旧配置迁移', () => {
  it('setting.yaml 中的 external profile / promptFiles 合并进 agent.json，并清理旧条目', async () => {
    const disk = await bootFresh(
      {
        [`users/${UID}/agents/coach/agent.json`]: JSON.stringify({
          name: '目录旧名',
          bio: '目录简介',
          avatar: 'agents/coach/assets/old.png',
          createdAt: 10,
        }),
        [`users/${UID}/agents/coach/prompts/own.xml`]: '<own/>',
        [`users/${UID}/agents/coach/prompts/disabled.xml`]: '<disabled/>',
        [`users/${UID}/prompts/shared.xml`]: '<shared/>',
      },
      {
        profiles: {
          tutor: { name: '导师' },
          coach: {
            name: '旧教练',
            bio: '来自 setting.yaml',
            external: true,
            baseRole: 'researcher',
            effort: 'high',
            providerId: 'p1',
            model: 'm1',
            prompts: [{ id: 'inline-1', name: '规则', layer: 'role', content: '严格批改' }],
          },
          orphan: { name: '已删除但残留', external: true },
        },
        promptFiles: {
          order: {
            tutor: ['tutor-base'],
            coach: { role: ['ext:shared.xml', 'agent:coach:own.xml'], work: ['agent:coach:own.xml'] },
          },
          disabled: {
            coach: { role: ['agent:coach:disabled.xml'] },
          },
        },
      },
    )
    await flushExternalAgentWrites()
    await flushCommits()

    const cfg = readDiskJson(disk, 'agents/coach/agent.json')
    expect(cfg).toMatchObject({
      schemaVersion: 2,
      name: '旧教练',
      bio: '来自 setting.yaml',
      avatar: 'assets/old.png',
      baseRole: 'tutor',
      effort: 'high',
      providerId: 'p1',
      model: 'm1',
      promptFiles: {
        order: { role: ['shared.xml', 'own.xml'], work: ['own.xml'] },
        disabled: { role: ['disabled.xml'] },
      },
    })
    expect(cfg).not.toHaveProperty('external')
    expect(disk.files.get(`users/${UID}/agents/coach/prompts/shared.xml`)).toBe('<shared/>')

    const rawSetting = readUserSettings('agent') as {
      profiles?: Record<string, unknown>
      promptFiles?: { order?: Record<string, unknown>; disabled?: Record<string, unknown> }
    }
    expect(rawSetting.profiles).toEqual({ tutor: { name: '导师' } })
    expect(rawSetting.promptFiles?.order).toEqual({ tutor: ['tutor-base'] })
    expect(rawSetting.promptFiles?.disabled).toEqual({})

    const merged = loadAgentSettings()
    expect(merged.profiles?.coach).toMatchObject({
      name: '旧教练',
      bio: '来自 setting.yaml',
      avatar: 'assets/old.png',
      external: true,
      baseRole: 'tutor',
    })
    expect(merged.profiles?.coach?.prompts?.[0].content).toBe('严格批改')
    expect(merged.profiles?.orphan).toBeUndefined()
    expect((merged.promptFiles.order as Record<string, unknown>)?.coach).toEqual({
      role: ['agent:coach:shared.xml', 'agent:coach:own.xml'],
      work: ['agent:coach:own.xml'],
    })
    const files = listPromptFiles('coach' as never, 'role', merged.promptFiles, merged.profiles?.coach?.prompts ?? [], 'coach' as never)
    expect(files.filter((f) => !f.builtin && !f.inline).map((f) => f.name)).toEqual(['shared', 'own', 'disabled'])
    expect(files.find((f) => f.name === 'disabled')?.enabled).toBe(false)

    // migration is idempotent: a second hydrate writes the same manifest
    const before = disk.files.get(`users/${UID}/agents/coach/agent.json`)
    await hydrateExternalAgents(UID)
    await flushExternalAgentWrites()
    expect(disk.files.get(`users/${UID}/agents/coach/agent.json`)).toBe(before)
  })
})

describe('schema normalization helpers', () => {
  it('legacy baseRole / prompt ids / avatar prefixes still normalize in the shared schema', () => {
    expect(normalizeAgentProfileRecord({ baseRole: 'fixer' })?.baseRole).toBe('tutor')
    expect(normalizeAgentProfileRecord({ baseRole: 'grader' })?.baseRole).toBe('examiner')
  })
})
