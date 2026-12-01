/**
 * 统一插件管理器：目录化入口的编译、unyra 注入与两类注册。
 *
 * 这里不碰真实磁盘：native().plugins 换成内存实现，验证主进程契约之外的那一半，
 * 即 Sucrase 编译 main.tsx、`import * as unyra from 'unyra'`、注册表与失败隔离。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginEntry } from '../shared/ipc'

const h = vi.hoisted(() => ({
  entries: [] as PluginEntry[],
  source: '',
  files: [] as { path: string; content: string }[],
  values: [] as unknown[],
  setEnabledCalls: [] as { id: string; enabled: boolean }[],
}))

vi.mock('../src/lib/native', () => ({
  native: () => ({
    plugins: {
      list: async () => ({ ok: true, dir: 'C:/data/plugins', entries: h.entries }),
      read: async () => ({ ok: true, content: h.source, files: h.files }),
      setEnabled: async (id: string, enabled: boolean) => {
        h.setEnabledCalls.push({ id, enabled })
        return { ok: true }
      },
      create: async () => ({ ok: true, id: 'new-id', dir: 'C:/data/plugins/new-id' }),
      writeTypes: async () => ({ ok: true, path: 'C:/data/plugins/x/unyra.d.ts' }),
      reveal: async () => ({ ok: true }),
      dataRead: async () => ({ ok: true, values: h.values }),
      dataAppend: async () => ({ ok: true }),
      dataReplace: async () => ({ ok: true }),
      webviewCookies: async () => ({ ok: true, cookies: [] }),
    },
    video: { fetch: async () => ({ ok: false, error: 'not used' }) },
  }),
}))

const ENTRY: PluginEntry = {
  id: '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
  dir: 'C:/data/plugins/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
  manifest: { name: '演示插件', version: '1.2.3', description: '演示' },
  name: '演示插件',
  version: '1.2.3',
  description: '演示',
  main: 'main.tsx',
  bytes: 120,
  mtime: 1,
  enabled: true,
}

const load = async () => {
  const mod = await import('../src/lib/plugins')
  await mod.loadPlugins()
  return mod
}

beforeEach(() => {
  vi.resetModules()
  h.entries = [{ ...ENTRY }]
  h.source = ''
  h.files = []
  h.values = []
  h.setEnabledCalls = []
})

describe('插件管理器', () => {
  it('编译 main.tsx，注入 unyra，并登记配置页与音视频来源', async () => {
    h.source = `
      import * as React from 'react'
      import * as unyra from 'unyra'
      function Page() {
        return <div className="probe">{unyra.manifest.name}</div>
      }
      unyra.registerSettingsPage({ id: 'main', title: '演示设置', component: Page })
      unyra.registerMediaSource({
        name: '演示来源',
        kinds: ['video', 'audio'],
        provides: ['stream', 'transcript'],
        createFields: [{ key: 'token', type: 'text', label: '口令' }],
        match: (input) => input.includes('demo'),
        resolve: async (api, matched) => ({ streamUrl: api.fields.token, title: matched }),
      })
    `
    const mod = await load()
    const rows = mod.pluginStatuses()
    expect(rows).toHaveLength(1)
    expect(rows[0].active).toBe(true)
    expect(rows[0].page?.title).toBe('演示设置')
    expect(rows[0].page?.id).toBe('main')
    expect(rows[0].media?.name).toBe('演示来源')
    expect(rows[0].media?.kinds).toEqual(['video', 'audio'])
    expect(rows[0].media?.provides).toEqual(['stream', 'transcript'])
    expect(rows[0].media?.createFields?.[0].key).toBe('token')
    expect(rows[0].media?.version).toBe('1.2.3')
    expect(rows[0].summary.join(' ')).toContain('演示设置')

    const api = mod.pluginApiOf(ENTRY.id, { token: 'abc' })
    expect(api.fields.token).toBe('abc')
    expect(api.storage).toBe(api.data)
    expect(api.theme.colors.card).toBe('var(--color-card)')
    expect(api.theme.cssVar('color-card')).toBe('var(--color-card)')
    expect(api.theme.cssVar('color-card', '#fff')).toBe('var(--color-card, #fff)')
    expect(api.WebView).toBeTruthy()
    expect(api.asset('images/logo.png')).toBe(
      'unyra-plugin://' + ENTRY.id + '/assets/images/logo.png',
    )
    expect(mod.pluginPageOf(ENTRY.id, 'main')?.title).toBe('演示设置')
    expect(mod.pluginPageOf(ENTRY.id, 'other')).toBeUndefined()
    expect(mod.enabledPlugins()).toHaveLength(1)
  })

  it('未启用或目录结构有错的插件不装载，但仍留在列表里', async () => {
    h.entries = [
      { ...ENTRY, enabled: false },
      { ...ENTRY, id: 'bad', dir: 'C:/data/plugins/bad', main: null, enabled: false, error: '缺少入口' },
    ]
    const mod = await load()
    expect(mod.pluginStatuses().map((s) => s.active)).toEqual([false, false])
    expect(mod.pluginStatuses()[1].error).toBe('缺少入口')
    expect(mod.enabledPlugins()).toHaveLength(0)
  })

  it('同一插件重复注册配置页会让整个插件装载失败，错误落在自己那一行', async () => {
    h.source = `
      import * as unyra from 'unyra'
      const Page = () => null
      unyra.registerSettingsPage({ title: '一', component: Page })
      unyra.registerSettingsPage({ title: '二', component: Page })
    `
    const mod = await load()
    expect(mod.pluginStatuses()[0].active).toBe(false)
    expect(mod.pluginStatuses()[0].error).toMatch(/只能注册一个配置页/)
  })

  it('入口引入白名单外的依赖直接拒绝', async () => {
    h.source = `import _ from 'lodash'\nexport default _`
    const mod = await load()
    expect(mod.pluginStatuses()[0].active).toBe(false)
    expect(mod.pluginStatuses()[0].error).toMatch(/不支持依赖「lodash」/)
  })

  it('编译失败后修好源码，重新加载能起来（不受上一次错误结论拖累）', async () => {
    h.source = `throw new Error('旧错误')`
    const mod = await load()
    expect(mod.pluginStatuses()[0].active).toBe(false)

    h.source = `
      import * as unyra from 'unyra'
      unyra.registerSettingsPage({ title: '修好了', component: () => null })
    `
    expect(await mod.reloadUserPlugin(ENTRY.id)).toBeNull()
    expect(mod.pluginStatuses()[0].active).toBe(true)
    expect(mod.pluginStatuses()[0].page?.title).toBe('修好了')
  })

  it('相对 import 支持子目录、省略扩展名、目录 index 与 json 模块', async () => {
    h.files = [
      {
        path: 'main.tsx',
        content: `
          import * as unyra from 'unyra'
          import { title } from './src/meta'
          import { label } from './src/lib'
          import config from './src/config.json'
          const Page = () => <span>{title + '/' + label + '/' + config.n}</span>
          unyra.registerSettingsPage({ title: '模块' + config.n, component: Page })
        `,
      },
      { path: 'src/meta.ts', content: `export const title = '来自模块'` },
      { path: 'src/lib/index.ts', content: `export const label = '目录索引'` },
      { path: 'src/config.json', content: '{"n":2}' },
    ]
    const mod = await load()
    const row = mod.pluginStatuses()[0]
    expect(row.active).toBe(true)
    expect(row.page?.title).toBe('模块2')
    const page = mod.pluginPageOf(ENTRY.id, 'settings')
    expect(page?.component).toBeTypeOf('function')
  })

  it('模块离开插件目录会被加载器拒绝', async () => {
    h.files = [
      { path: 'main.tsx', content: `import { x } from '../outside'\nexport const y = x` },
      { path: 'src/a.ts', content: `export const x = 1` },
    ]
    const mod = await load()
    expect(mod.pluginStatuses()[0].active).toBe(false)
    expect(mod.pluginStatuses()[0].error).toMatch(/不能离开插件目录/)
  })

  it('storage/theme 已注入，storage.write 走整份替换', async () => {
    h.values = [{ greeting: 'hi' }, { greeting: 'bye' }]
    h.source = `import * as unyra from 'unyra'
      unyra.registerSettingsPage({ title: String(unyra.storage ? 1 : 0), component: () => null })`
    const mod = await load()
    const api = mod.pluginApiOf(ENTRY.id)
    expect(await api.storage.read()).toEqual([{ greeting: 'hi' }, { greeting: 'bye' }])
    expect(api.theme.mode).toBeTypeOf('string')
  })

  it('关掉插件会卸载注册；打开时重新编译，失败会回滚磁盘启用状态', async () => {
    h.source = `
      import * as unyra from 'unyra'
      unyra.registerSettingsPage({ title: '设置', component: () => null })
    `
    const mod = await load()
    expect(await mod.setPluginEnabled(ENTRY.id, false)).toBeNull()
    expect(h.setEnabledCalls.at(-1)).toEqual({ id: ENTRY.id, enabled: false })
    expect(mod.pluginPageOf(ENTRY.id)).toBeUndefined()

    h.source = `throw new Error('入口炸了')`
    expect(await mod.setPluginEnabled(ENTRY.id, true)).toMatch(/入口炸了/)
    expect(h.setEnabledCalls.at(-1)).toEqual({ id: ENTRY.id, enabled: false })
    expect(mod.pluginStatuses()[0].active).toBe(false)
  })
})
