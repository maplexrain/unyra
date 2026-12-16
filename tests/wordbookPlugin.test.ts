/**
 * End-to-end regression: load docs/examples/wordbook as a real plugin.
 *
 * This is not testing the wordbook business; it proves that "a plugin calling only the
 * public API" really can be loaded by the host: manifest apiVersion 4 / permissions are
 * accepted, Sucrase compiles the multi-file entry and relative imports, the three ui.surface
 * pieces register and the commands work, with no hidden host-side special interfaces.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ID = 'ac5cf75b-1b3e-499a-9b1d-fb20a63cb11d'

const h = vi.hoisted(() => ({ items: [] as unknown[][], kv: undefined as unknown }))

vi.mock('../src/lib/native', async () => {
  const { readFileSync, readdirSync, statSync } = await import('node:fs')
  const { join } = await import('node:path')
  const root = join(process.cwd(), 'docs', 'examples', 'wordbook')
  const walk = (dir: string, rel = ''): Array<{ path: string; content: string }> => {
    const out: Array<{ path: string; content: string }> = []
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name)
      const relPath = rel ? `${rel}/${name}` : name
      if (statSync(abs).isDirectory()) out.push(...walk(abs, relPath))
      else out.push({ path: relPath, content: readFileSync(abs, 'utf8') })
    }
    return out
  }
  const files = walk(root)
  const entry = {
    id: 'ac5cf75b-1b3e-499a-9b1d-fb20a63cb11d',
    dir: 'C:/data/plugins/ac5cf75b',
    manifest: {
      name: '单词本',
      version: '1.0.0',
      apiVersion: '4',
      main: 'main.tsx',
      permissions: ['page', 'network'],
    },
    name: '单词本',
    version: '1.0.0',
    description: '网页划词入本',
    main: 'main.tsx',
    permissions: ['page', 'network'],
    bytes: 1,
    mtime: 1,
    enabled: true,
  }
  return {
    native: () => ({
      plugins: {
        list: async () => ({ ok: true, dir: 'C:/data/plugins', entries: [entry] }),
        read: async () => ({ ok: true, content: '', files }),
        dataRead: async () => ({ ok: true, values: [] }),
        dataAppend: async () => ({ ok: true }),
        dataReplace: async () => ({ ok: true }),
        kvGet: async () => ({ ok: true, value: h.kv }),
        kvSet: async () => ({ ok: true }),
        kvDelete: async () => ({ ok: true }),
        kvKeys: async () => ({ ok: true, keys: [] }),
        http: async () => ({ ok: false, error: 'offline' }),
        setEnabled: async () => ({ ok: true }),
      },
      browser: {
        onWebSelection: () => () => {},
        onSelectionChange: () => () => {},
        onMarkAction: () => () => {},
        setPluginSelectionItems: (items: unknown[]) => {
          h.items.push(items)
        },
      },
      window: { notify: async () => ({ ok: true }) },
      shell: { openExternal: async () => true },
      video: { fetch: async () => ({ ok: false, error: 'not used' }) },
      platform: 'win32',
    }),
  }
})

beforeEach(() => {
  h.items.length = 0
  h.kv = undefined
})

describe('单词本插件（完整案例）', () => {
  it('能在宿主里装载，并注册工具条 / 浮层 / 划词项 / 命令', async () => {
    const mod = await import('../src/lib/plugins')
    const { __resetPluginSurfaces, toolButtonsOf, panelsOf } = await import('../src/lib/pluginSurface')
    __resetPluginSurfaces()
    await mod.loadPlugins()
    const status = mod.pluginStatuses().find((p) => p.id === ID)
    expect(status?.error ?? null).toBeNull()
    expect(mod.enabledPlugins().map((p) => p.id)).toContain(ID)
    expect(toolButtonsOf('web').map((b) => b.key)).toEqual([`${ID}:wordbook`])
    expect(panelsOf('web').map((p) => [p.key, p.trigger])).toEqual([[`${ID}:wordbook`, 'hover']])
    expect(h.items.at(-1)).toEqual([
      {
        action: `plugin:${ID}:add`,
        label: '加入单词本',
        icon: expect.stringContaining('<svg'),
        shortOnly: true,
      },
    ])
    expect(mod.pluginCommands().map((c) => `${c.pluginId}:${c.id}`)).toContain(`${ID}:open`)
  })

  it('插件重新加载后按词表把当前页的标记画回去', async () => {
    const mod = await import('../src/lib/plugins')
    const { registerWebTab, setActiveWebTab, listMarks } = await import('../src/lib/pluginPage')
    registerWebTab('t1', {
      wcId: 7,
      url: 'https://example.com/a',
      title: 'A',
      paint: () => {},
    })
    setActiveWebTab('t1')
    h.kv = [
      {
        id: 'w1',
        term: 'alpha',
        meaning: '阿尔法',
        createdAt: 1,
        learned: false,
        sourceUrl: 'https://example.com/a',
        occurrence: 1,
      },
    ]
    await mod.reloadUserPlugin(ID)
    await vi.waitFor(() => {
      expect(listMarks(`plugin:${ID}`).map((m) => [m.term, m.occurrence])).toEqual([['alpha', 1]])
    })
  })
})
