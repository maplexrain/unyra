/**
 * Setting module center: registry, regex search, patch validation, api.setting.* sandbox
 * surface (role + work), channel setting bubble normalization, and prompt sync.
 * Built-in modules mirror the regular settings pages (appearance / input / reminder / notify / window).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applySettingPatch,
  getSettingModule,
  listSettingModules,
  searchSettingModules,
  settingModuleInfo,
  settingModuleSignature,
  validateSettingPatch,
} from '../src/settings'
import { buildApi } from '../src/agent/sandbox/api'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import { normalizeChannels } from '../src/agent/roleWork/registry'
import { GENERIC_ROLE_AGENT_GUIDE } from '../src/learn/ai/executionBase'
import { buildTeacherSystem } from '../src/learn/ai'
import { AGENT_API_PLANES, WORK_FIXED_PLANE, WORK_API_PLANES } from '../src/agent/agentProfile'
import { emptySchedule } from '../src/learn/schedule'
import { setLiveLearnStore, setLiveLearnUpdater } from '../src/learn/store/live'
import type { LearnStore } from '../src/learn/types'
import type { ScheduleSound } from '../src/learn/schedule'

afterEach(() => {
  vi.unstubAllGlobals()
  setLiveLearnUpdater(null)
  setLiveLearnStore(null)
})

describe('setting registry', () => {
  it('注册的模块对应常规设置页（模型 / 外观 / 输入 / 提醒 / 通知 / 窗口 / 存储 / 更新）', () => {
    const ids = listSettingModules().map((m) => m.id)
    expect(ids).toEqual([
      'ai.default',
      'ai.search',
      'ai.capabilities',
      'appearance.theme',
      'appearance.background',
      'appearance.cards',
      'appearance.typography',
      'appearance.locale',
      'input.shortcuts',
      'reminder.sound',
      'notify.agent',
      'window.closeBehavior',
      'storage.root',
      'update.preferences',
    ])
    const cards = getSettingModule('appearance.cards')!
    const sig = settingModuleSignature(cards)
    expect(sig).toContain('api.setting.set("appearance.cards"')
    expect(sig).toContain('cardStackDepth?: number (0.4..1.6)')
    expect(sig).toContain('cardStackMotion?: ')
    const info = settingModuleInfo(cards)
    expect(info.fields.map((f) => f.key)).toEqual(
      expect.arrayContaining(['cardStackDepth', 'cardStackMotion', 'cardStackFeel']),
    )
    expect(info.current).toHaveProperty('cardStackDepth')
    // Shortcut module exposes one field per registered shortcut
    expect(getSettingModule('input.shortcuts')!.fields.length).toBeGreaterThan(5)
  })

  it('search 用正则匹配名称 / 说明 / 字段 / 选项', () => {
    const byTitle = searchSettingModules('sound')
    expect(byTitle.ok).toBe(true)
    if (byTitle.ok) expect(byTitle.modules.map((m) => m.id)).toContain('notify.agent')

    const byField = searchSettingModules('blur')
    expect(byField.ok).toBe(true)
    if (byField.ok) expect(byField.modules.map((m) => m.id)).toContain('appearance.background')

    const byOption = searchSettingModules('Chime')
    expect(byOption.ok).toBe(true)
    if (byOption.ok) expect(byOption.modules.map((m) => m.id)).toContain('notify.agent')

    const bad = searchSettingModules('(')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error).toContain('Invalid regular expression')
  })

  it('validateSettingPatch 按字段 schema 校验', () => {
    const notify = getSettingModule('notify.agent')!
    expect(validateSettingPatch(notify, { enabled: true, volume: 0.3, preset: 'chime' }).ok).toBe(true)
    expect(validateSettingPatch(notify, {}).ok).toBe(false)
    expect(validateSettingPatch(notify, { nope: 1 }).ok).toBe(false)
    expect(validateSettingPatch(notify, { enabled: 'yes' }).ok).toBe(false)
    expect(validateSettingPatch(notify, { volume: 2 }).ok).toBe(false)
    expect(validateSettingPatch(notify, { preset: 'metal' }).ok).toBe(false)

    const bg = getSettingModule('appearance.background')!
    expect(validateSettingPatch(bg, { blur: 10, uiOpacity: 70, fit: 'cover' }).ok).toBe(true)
    expect(validateSettingPatch(bg, { blur: 99 }).ok).toBe(false)
    expect(validateSettingPatch(bg, { fit: 'stretch' }).ok).toBe(false)

    const aiDefault = getSettingModule('ai.default')!
    expect(validateSettingPatch(aiDefault, { effort: 'high' }).ok).toBe(true)
    expect(validateSettingPatch(aiDefault, { effort: 'turbo' }).ok).toBe(false)

    const caps = getSettingModule('ai.capabilities')!
    expect(validateSettingPatch(caps, { noiseGate: 45, ttsMode: 'system' }).ok).toBe(true)
    expect(validateSettingPatch(caps, { noiseGate: 200 }).ok).toBe(false)
    expect(validateSettingPatch(caps, { ocrMode: 'magic' }).ok).toBe(false)

    const storage = getSettingModule('storage.root')!
    expect(validateSettingPatch(storage, { root: '/tmp/data' }).ok).toBe(true)
    expect(validateSettingPatch(storage, { root: 123 }).ok).toBe(false)

    const update = getSettingModule('update.preferences')!
    expect(validateSettingPatch(update, { autoUpdate: false, channel: 'beta' }).ok).toBe(true)
    expect(validateSettingPatch(update, { channel: 'nightly' }).ok).toBe(false)
  })

  it('applySettingPatch 修改 AI 模型设置 / 能力接入（写入用户设置）', async () => {
    const aiDefault = getSettingModule('ai.default')!
    const unknown = await applySettingPatch(aiDefault, { providerId: 'no-such-provider' })
    expect(unknown.ok).toBe(false)
    expect((await applySettingPatch(aiDefault, { effort: 'high' })).ok).toBe(true)
    expect(aiDefault.get().effort).toBe('high')

    const search = getSettingModule('ai.search')!
    expect((await applySettingPatch(search, { apiKey: 'sk-test-key' })).ok).toBe(true)
    expect(search.get()).toEqual({ provider: 'deepseek', apiKey: 'sk-test-key' })
    expect((await applySettingPatch(search, { provider: 'other' })).ok).toBe(false)
    // empty key falls back to reusing the DeepSeek provider key
    expect((await applySettingPatch(search, { apiKey: '' })).ok).toBe(true)
    expect(search.get().apiKey).toBe('')

    const caps = getSettingModule('ai.capabilities')!
    expect((await applySettingPatch(caps, { noiseGate: 45, sttLanguage: 'zh', ocrMode: 'paddle' })).ok).toBe(true)
    expect(caps.get().noiseGate).toBe(45)
    expect(caps.get().sttLanguage).toBe('zh')
    expect(caps.get().ocrMode).toBe('paddle')
  })

  it('applySettingPatch 修改外观 / 快捷键并读回', async () => {
    // minimal DOM for appearance.paint()
    const style = { setProperty: () => {}, removeProperty: () => {}, zoom: '' }
    vi.stubGlobal('document', {
      documentElement: { dataset: {} as Record<string, string>, style },
      body: { style: { setProperty: () => {}, removeProperty: () => {}, fontFamily: '' } },
    })
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: () => {} }) })
    const theme = getSettingModule('appearance.theme')!
    expect((await applySettingPatch(theme, { theme: 'dark' })).ok).toBe(true)
    expect(theme.get()).toEqual({ theme: 'dark' })

    const cards = getSettingModule('appearance.cards')!
    expect((await applySettingPatch(cards, { cardStackDepth: 1.4, cardStackMotion: 'fan', cardStackFeel: 'bouncy' })).ok).toBe(true)
    expect(cards.get()).toEqual({ cardStackDepth: 1.4, cardStackMotion: 'fan', cardStackFeel: 'bouncy' })

    const shortcuts = getSettingModule('input.shortcuts')!
    const res = await applySettingPatch(shortcuts, { 'learn.save': 'Ctrl+Shift+S' })
    expect(res.ok).toBe(true)
    expect(shortcuts.get()['learn.save']).toBe('Ctrl+Shift+S')
    // conflict / reserved combos are rejected by the module's own set()
    const bad = await applySettingPatch(shortcuts, { 'learn.save': 'Ctrl+F' })
    expect(bad.ok).toBe(false)
  })

  it('applySettingPatch 修改日程提醒铃声（写入 live learn store）', async () => {
    let store = {
      schedule: { ...emptySchedule(), sound: { preset: 'chime', volume: 0.7 } },
    } as unknown as LearnStore
    setLiveLearnStore(store)
    setLiveLearnUpdater((fn) => {
      store = fn(store)
      setLiveLearnStore(store)
    })
    const reminder = getSettingModule('reminder.sound')!
    const res = await applySettingPatch(reminder, { preset: 'bell', volume: 0.4 })
    expect(res.ok).toBe(true)
    const sound: ScheduleSound = reminder.get() as unknown as ScheduleSound
    expect(sound).toEqual({ preset: 'bell', volume: 0.4 })
  })
})

describe('api.setting sandbox surface', () => {
  it('未注入 setting ops 时不挂载 setting 组', () => {
    const { api } = buildApi({} as unknown as SandboxOptions, [])
    expect(api.setting).toBeUndefined()
  })

  it('list / search / set 全链路', async () => {
    const set = vi.fn(async (id: string, patch: Record<string, unknown>, description?: string) => ({
      ok: true,
      id,
      patch,
      description,
    }))
    const { api } = buildApi({ setting: { set } } as unknown as SandboxOptions, [])
    const setting = api.setting as {
      list: () => Promise<{ ok: boolean; modules: Array<{ id: string; signature: string }> }>
      search: (p: string) => Promise<{ ok: boolean; modules: Array<{ id: string }>; error?: string }>
      set: (...args: unknown[]) => Promise<{ ok: boolean; error?: string }>
    }

    const listed = await setting.list()
    expect(listed.ok).toBe(true)
    expect(listed.modules.map((m) => m.id)).toContain('appearance.theme')
    expect(listed.modules.find((m) => m.id === 'appearance.theme')?.signature).toContain('api.setting.set')

    const found = await setting.search('volume')
    expect(found.ok).toBe(true)
    expect(found.modules.map((m) => m.id)).toEqual(expect.arrayContaining(['notify.agent', 'reminder.sound']))

    const bad = await setting.search('(')
    expect(bad.ok).toBe(false)

    const ok = await setting.set('appearance.theme', { theme: 'dark' }, '换成深色主题')
    expect(ok.ok).toBe(true)
    expect(set).toHaveBeenCalledWith('appearance.theme', { theme: 'dark' }, '换成深色主题')

    // object form is tolerated too
    await setting.set({ id: 'appearance.cards', options: { cardStackFeel: 'soft' }, description: '牌堆手感柔和一点' })
    expect(set).toHaveBeenLastCalledWith('appearance.cards', { cardStackFeel: 'soft' }, '牌堆手感柔和一点')

    const missing = await setting.set('', { a: 1 })
    expect(missing.ok).toBe(false)
    const empty = await setting.set('appearance.theme', {})
    expect(empty.ok).toBe(false)
  })

  it('role 与 work 固定面都开放 setting 组', () => {
    for (const plane of Object.values(AGENT_API_PLANES)) {
      expect(plane.groups).toContain('setting')
    }
    expect(WORK_FIXED_PLANE.groups).toContain('setting')
    for (const plane of Object.values(WORK_API_PLANES)) {
      expect(plane.groups).toContain('setting')
    }
    expect(GENERIC_ROLE_AGENT_GUIDE).toContain('api.setting.set')
    expect(buildTeacherSystem()).toContain('api.setting.set')
  })
})

describe('channel setting bubble', () => {
  it('normalizeChannels 保留 setting 字段并兜底状态', () => {
    const [msg] = normalizeChannels([
      {
        id: 'm1',
        kind: 'user',
        direction: 'out',
        from: { kind: 'role', id: 'tutor', name: 'Tutor' },
        to: { kind: 'user', id: 'u1', name: 'Me' },
        text: '调小音量',
        ts: 1,
        setting: {
          id: 'm1',
          moduleId: 'notify.agent',
          description: '调小音量',
          patch: { volume: 0.3 },
          status: 'applied',
        },
      },
      {
        id: 'm2',
        kind: 'group',
        direction: 'out',
        from: { kind: 'role', id: 'tutor', name: 'Tutor' },
        to: { kind: 'group', id: 'group', name: 'Group' },
        text: '换成深色主题',
        ts: 2,
        setting: { id: 'm2', moduleId: 'appearance.theme', description: '换成深色主题', patch: { theme: 'dark' } },
      },
    ]) ?? []
    expect(msg.setting?.moduleId).toBe('notify.agent')
    expect(msg.setting?.status).toBe('applied')
    expect(msg.setting?.patch).toEqual({ volume: 0.3 })
  })

  it('残缺的 setting 会被丢弃，消息本身保留', () => {
    const [msg] = normalizeChannels([
      {
        id: 'm1',
        kind: 'user',
        direction: 'out',
        from: { kind: 'role', id: 'tutor', name: 'Tutor' },
        to: { kind: 'user', id: 'u1', name: 'Me' },
        text: 'x',
        ts: 1,
        setting: { id: 'm1', moduleId: '', description: '', patch: {} },
      },
    ]) ?? []
    expect(msg.setting).toBeUndefined()
    expect(msg.text).toBe('x')
  })
})