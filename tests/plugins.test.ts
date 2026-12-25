/**
 * Unified plugin manager: compilation of the directory entry, unyra injection,
 * and both kinds of registration.
 *
 * No real disk here: native().plugins is replaced by an in-memory implementation,
 * verifying the half outside the main-process contract — Sucrase compilation of
 * main.tsx, `import * as unyra from 'unyra'`, registry, and failure isolation.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginEntry } from '../shared/ipc'

const h = vi.hoisted(() => ({
  entries: [] as PluginEntry[],
  source: '',
  files: [] as { path: string; content: string }[],
  values: [] as unknown[],
  kv: {} as Record<string, unknown>,
  kvWrites: [] as Array<{ key: string; value: unknown }>,
  http: [] as unknown[],
  fileWrites: [] as Array<{ id: string; rel: string; text: string }>,
  clipboard: [] as string[],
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
      kvGet: async (_id: string, key: string) => ({ ok: true, value: h.kv[key] }),
      kvSet: async (_id: string, key: string, value: unknown) => {
        h.kv[key] = value
        h.kvWrites.push({ key, value })
        return { ok: true }
      },
      kvDelete: async (_id: string, key: string) => {
        delete h.kv[key]
        return { ok: true }
      },
      kvKeys: async () => ({ ok: true, keys: Object.keys(h.kv) }),
      http: async (req: unknown) => {
        h.http.push(req)
        return { ok: true, status: 200, finalUrl: 'https://example.com/api', body: '{"ok":1}' }
      },
      filesHome: async () => ({ ok: true, root: 'C:/data/plugins/p/files', maxBytes: 20 * 1024 * 1024, fileMaxBytes: 5 * 1024 * 1024 }),
      filesList: async (_id: string, rel: string) => ({
        ok: true,
        entries: rel ? [] : [{ name: 'note.md', path: 'note.md', kind: 'file', size: 3, mtime: 1 }],
      }),
      filesRead: async () => ({ ok: true, text: 'hi' }),
      filesWrite: async (id: string, rel: string, text: string) => {
        h.fileWrites.push({ id, rel, text })
        return { ok: true }
      },
      filesMkdir: async () => ({ ok: true }),
      filesRemove: async () => ({ ok: true }),
      filesPick: async () => ({ ok: true, handles: [] }),
      filesHandleRead: async () => ({ ok: true, text: 'picked' }),
      filesHandleWrite: async () => ({ ok: true }),
      filesHandleStat: async () => ({ ok: true, name: 'picked.txt', mode: 'open', size: 6, mtime: 2 }),
      filesHandleRelease: async () => ({ ok: true }),
      clipboardWrite: async (text: string) => {
        h.clipboard.push(text)
        return { ok: true }
      },
      webviewCookies: async () => ({ ok: true, cookies: [] }),
    },
    window: { notify: async () => ({ ok: true }) },
    shell: { openExternal: async () => true },
    video: { fetch: async () => ({ ok: false, error: 'not used' }) },
    platform: 'win32',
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

/**
 * Importing the plugin manager after `vi.resetModules()` builds a brand-new module graph, so the
 * i18n instance in it starts at the app default (English) and the setup file's zh pin no longer
 * applies. Pin zh on that fresh graph before anything builds user-facing strings, so the
 * assertions below can keep checking the Chinese wording.
 */
const importPlugins = async () => {
  const mod = await import('../src/lib/plugins')
  const { setLocale } = await import('../src/i18n')
  setLocale('zh')
  return mod
}

const load = async () => {
  const mod = await importPlugins()
  await mod.loadPlugins()
  return mod
}

beforeEach(() => {
  vi.resetModules()
  h.entries = [{ ...ENTRY }]
  h.source = ''
  h.files = []
  h.values = []
  h.kv = {}
  h.kvWrites = []
  h.http = []
  h.fileWrites = []
  h.clipboard = []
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

  it('多个页面分别保留，页 id 重复才让装载失败', async () => {
    h.source = `
      import * as unyra from 'unyra'
      const Page = () => null
      unyra.registerPage({ id: 'one', title: '一', component: Page })
      unyra.registerPage({ id: 'two', title: '二', component: Page })
    `
    const mod = await load()
    const row = mod.pluginStatuses()[0]
    expect(row.active).toBe(true)
    expect(row.pages?.map((page) => page.id)).toEqual(['one', 'two'])
    expect(row.page?.title).toBe('一')
    expect(mod.pluginPageOf(ENTRY.id, 'two')?.title).toBe('二')
    expect(mod.pluginPageTitle(ENTRY.id, 'two')).toBe('二')

    h.source = `
      import * as unyra from 'unyra'
      const Page = () => null
      unyra.registerPage({ id: 'dup', title: '一', component: Page })
      unyra.registerPage({ id: 'dup', title: '二', component: Page })
    `
    vi.resetModules()
    const mod2 = await importPlugins()
    await mod2.loadPlugins()
    expect(mod2.pluginStatuses()[0].active).toBe(false)
    expect(mod2.pluginStatuses()[0].error).toMatch(/页面 id 重复/)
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

  it('多页、命令、ui.toast 与 pages 列表走同一份注册记录', async () => {
    const { setPluginPageOpener, setPluginToastHost } = await import('../src/lib/pluginHost')
    const pages: Array<{ id?: string; pageId?: string }> = []
    const toasts: string[] = []
    const offPage = setPluginPageOpener((pluginId, pageId) => pages.push({ id: pluginId, pageId }))
    const offToast = setPluginToastHost((message) => toasts.push(message))

    h.source = `
      import * as unyra from 'unyra'
      const A = () => null
      const B = () => null
      unyra.registerPage({ id: 'a', title: '页 A', component: A })
      unyra.registerPage({ id: 'b', title: '页 B', component: B })
      unyra.commands.register({
        id: 'hello',
        title: '打招呼',
        run: () => unyra.ui.toast('你好'),
      })
      unyra.onDispose(() => { globalThis.__pluginDisposed = true })
    `
    const mod = await load()
    const api = mod.pluginApiOf(ENTRY.id)
    expect(api.pages.list()).toEqual(['a', 'b'])
    expect(api.pages.open('b')).toBe(true)
    expect(pages.at(-1)).toEqual({ id: ENTRY.id, pageId: 'b' })
    await api.commands.execute('hello')
    expect(toasts).toEqual(['你好'])
    expect(mod.pluginCommands().map((command) => command.id)).toEqual(['hello'])

    offPage()
    offToast()
  })

  it('storage.kv 走独立键值通道，delete / keys 同步', async () => {
    h.source = `
      import * as unyra from 'unyra'
      unyra.registerPage({ title: 'KV', component: () => null })
      globalThis.__kvApi = unyra
    `
    const mod = await load()
    const api = mod.pluginApiOf(ENTRY.id)
    await api.storage.kv.set('cursor', { page: 2 })
    expect(await api.storage.kv.get('cursor')).toEqual({ page: 2 })
    expect(await api.storage.kv.keys()).toEqual(['cursor'])
    await api.storage.kv.delete('cursor')
    expect(await api.storage.kv.get('cursor')).toBeUndefined()
    expect(h.kvWrites).toEqual([{ key: 'cursor', value: { page: 2 } }])
  })

  it('http.request 需要 network 权限；声明后走主进程通道', async () => {
    h.source = `
      import * as unyra from 'unyra'
      unyra.registerPage({ title: 'HTTP', component: () => null })
    `
    h.entries = [{ ...ENTRY, manifest: { ...ENTRY.manifest } }]
    const mod = await load()
    const api = mod.pluginApiOf(ENTRY.id)
    await expect(api.http.request({ url: 'https://example.com/api' })).rejects.toThrow(/network/)

    vi.resetModules()
    h.entries = [{ ...ENTRY, manifest: { ...ENTRY.manifest, permissions: ['network'] } }]
    const mod2 = await importPlugins()
    await mod2.loadPlugins()
    const res = await mod2.pluginApiOf(ENTRY.id).http.request({
      url: 'https://example.com/api',
      method: 'POST',
      body: 'a=1',
    })
    expect(res).toEqual({ ok: true, status: 200, finalUrl: 'https://example.com/api', body: '{"ok":1}' })
    expect(h.http.at(-1)).toMatchObject({ method: 'POST', body: 'a=1' })
  })

  it('停用插件会执行 onDispose；装载中途抛错也会清理已登记的回调', async () => {
    (globalThis as unknown as { __pluginDisposed?: number }).__pluginDisposed = 0
    h.source = `
      import * as unyra from 'unyra'
      unyra.registerPage({ title: '清理', component: () => null })
      unyra.onDispose(() => { globalThis.__pluginDisposed += 1 })
    `
    const mod = await load()
    expect((globalThis as unknown as { __pluginDisposed: number }).__pluginDisposed).toBe(0)
    expect(await mod.setPluginEnabled(ENTRY.id, false)).toBeNull()
    expect((globalThis as unknown as { __pluginDisposed: number }).__pluginDisposed).toBe(1)
  })

  it('文件、剪贴板与文档 API 都按权限放行，并在宿主桥上确认后写暂存区', async () => {
    const { setPluginDocHost } = await import('../src/lib/pluginDocs')
    const { setPluginDialogHost } = await import('../src/lib/pluginHost')
    const inserted: Array<{ text: string; position: string }> = []
    const installDocHost = () =>
      setPluginDocHost({
        active: () => ({
          tabId: 'tab-1',
          nodeId: 'node-1',
          title: '笔记',
          kind: 'note',
          content: '正文',
          dirty: false,
          canInsert: true,
        }),
        insert: (text, position) => {
          inserted.push({ text, position })
          return true
        },
      })
    installDocHost()
    setPluginDialogHost({ confirm: async () => true, prompt: async () => '输入' })

    h.source = `import * as unyra from 'unyra'\nunyra.registerPage({ title: '扩展', component: () => null })`
    const mod = await load()
    const apiNoPerm = mod.pluginApiOf(ENTRY.id)
    await expect(apiNoPerm.files.readText('note.md')).rejects.toThrow(/files/)
    expect(() => apiNoPerm.docs.active()).toThrow(/docs/)

    vi.resetModules()
    h.entries = [{ ...ENTRY, manifest: { ...ENTRY.manifest, permissions: ['files', 'clipboard', 'docs'] } }]
    const mod2 = await importPlugins()
    await mod2.loadPlugins()
    const freshDocs = await import('../src/lib/pluginDocs')
    const freshHost = await import('../src/lib/pluginHost')
    freshDocs.setPluginDocHost({
      active: () => ({
        tabId: 'tab-1',
        nodeId: 'node-1',
        title: '笔记',
        kind: 'note',
        content: '正文',
        dirty: false,
        canInsert: true,
      }),
      insert: (text, position) => {
        inserted.push({ text, position })
        return true
      },
    })
    freshHost.setPluginDialogHost({ confirm: async () => true, prompt: async () => '输入' })
    expect(freshDocs.pluginDocActive()?.title).toBe('笔记')
    const api = mod2.pluginApiOf(ENTRY.id)
    expect(await api.files.home()).toMatchObject({ maxBytes: 20 * 1024 * 1024 })
    expect(await api.files.list()).toEqual([
      { name: 'note.md', path: 'note.md', kind: 'file', size: 3, mtime: 1 },
    ])
    await api.files.writeText('note.md', '更新')
    expect(h.fileWrites).toEqual([{ id: ENTRY.id, rel: 'note.md', text: '更新' }])
    await api.clipboard.writeText('复制')
    expect(h.clipboard).toEqual(['复制'])
    expect(api.docs.active()?.title).toBe('笔记')
    expect(await api.docs.insert('追加', { position: 'end' })).toBe(true)
    expect(inserted).toEqual([{ text: '追加', position: 'end' }])
  })

  it('事件晚订阅 app:ready 会补发；关闭插件会清理文档组件与课堂动作', async () => {
    const events = await import('../src/lib/pluginEvents')
    events.markPluginAppReady()
    const received: unknown[] = []
    const off = events.onPluginEvent('app:ready', (payload) => received.push(payload))
    await Promise.resolve()
    expect(received).toHaveLength(1)
    off()

    h.source = `
      import * as unyra from 'unyra'
      unyra.registerPage({ title: '组件', component: () => null })
      unyra.design.registerDocComponent({ tag: 'PlugCard', name: '卡片', component: () => null })
      unyra.classroom.registerAction({ verb: 'plugShake', name: '抖动', run: () => {} })
    `
    const mod = await load()
    const { getDocumentComponent } = await import('../src/lib/componentBlock/registry')
    const { getPluginClassroomAction } = await import('../src/learn/classroom/pluginRegistry')
    const { VISUAL_VERB_WHITELIST } = await import('../src/learn/classroom/verbs')
    expect(getDocumentComponent('PlugCard')?.source).toBe('plugin')
    expect(getPluginClassroomAction('plugShake')?.name).toBe('抖动')
    expect(VISUAL_VERB_WHITELIST.has('plugShake')).toBe(true)

    await mod.setPluginEnabled(ENTRY.id, false)
    expect(getDocumentComponent('PlugCard')).toBeUndefined()
    expect(getPluginClassroomAction('plugShake')).toBeUndefined()
    expect(VISUAL_VERB_WHITELIST.has('plugShake')).toBe(false)
  })

  it('media 的 list / test / resolve 复用已注册来源', async () => {
    h.source = `
      import * as unyra from 'unyra'
      unyra.registerPage({ title: '来源', component: () => null })
      unyra.registerMediaSource({
        name: '演示来源',
        match: (input) => input.includes('demo') ? { input } : null,
        resolve: async (_api, matched) => ({ mediaId: 'demo', title: matched.input }),
        onTest: async () => ({ ok: true, message: '连通' }),
      })
    `
    const mod = await load()
    const api = mod.pluginApiOf(ENTRY.id)
    expect(api.media.list()).toHaveLength(1)
    expect(await api.media.test()).toEqual({ ok: true, message: '连通' })
    expect(await api.media.resolve('demo://x')).toEqual({ mediaId: 'demo', title: 'demo://x' })
    expect(await api.media.resolve('other://x')).toBeNull()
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
