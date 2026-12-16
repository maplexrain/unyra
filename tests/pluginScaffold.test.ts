/**
 * Plugin scaffold: template structure and built-in type declarations.
 *
 * The template is the single source written out by the "Create plugin" button, so it is
 * pinned here: multi-file structure, manifest pointing at main.tsx, unyra.d.ts covering the
 * two new storage / theme APIs, and the template itself runs under the module loader (not
 * just a pile of generated files).
 */
import * as React from 'react'
import * as JSXRuntime from 'react/jsx-runtime'
import { describe, expect, it } from 'vitest'
import { UNYRA_DTS, scaffoldPluginFiles } from '../shared/pluginScaffold'
import { runPluginModules } from '../src/lib/pluginModules'
import { pluginTheme } from '../src/lib/pluginTheme'

describe('插件脚手架', () => {
  it('生成目录化、多文件的模板', () => {
    const files = scaffoldPluginFiles('  演示插件  ')
    const paths = files.map((f) => f.path)
    expect(paths).toEqual([
      'manifest.json',
      'main.tsx',
      'src/settings.tsx',
      'src/store.ts',
      'unyra.d.ts',
      'tsconfig.json',
      'package.json',
      'scripts/build.mjs',
      'README.md',
      'cover.svg',
      'data.jsonl',
      'kv.json',
    ])
    expect(new Set(paths).size).toBe(paths.length)

    const manifest = JSON.parse(files.find((f) => f.path === 'manifest.json')?.content ?? '{}') as {
      name?: string
      version?: string
      main?: string
      apiVersion?: string
    }
    expect(manifest.name).toBe('演示插件')
    expect(manifest.version).toBe('0.1.0')
    expect(manifest.main).toBe('main.tsx')
    expect(manifest.apiVersion).toBe('4')

    const main = files.find((f) => f.path === 'main.tsx')?.content ?? ''
    expect(main).toContain("from './src/settings'")
    expect(main).toContain('registerPage')
    expect(main).toContain('onDispose')
    expect(main).toContain('commands.register')

    const store = files.find((f) => f.path === 'src/store.ts')?.content ?? ''
    expect(store).toContain('unyra.storage.read')
    expect(store).toContain('unyra.storage.write')

    const settings = files.find((f) => f.path === 'src/settings.tsx')?.content ?? ''
    expect(settings).toContain('unyra.theme.colors')
    expect(settings).toContain('unyra.theme.fonts')

    const tsconfig = JSON.parse(files.find((f) => f.path === 'tsconfig.json')?.content ?? '{}') as {
      compilerOptions?: { jsx?: string; jsxImportSource?: string }
      include?: string[]
    }
    expect(tsconfig.compilerOptions?.jsx).toBe('react-jsx')
    expect(tsconfig.compilerOptions?.jsxImportSource).toBe('react')
    expect(tsconfig.include).toContain('**/*.d.ts')

    const pkg = JSON.parse(files.find((f) => f.path === 'package.json')?.content ?? '{}') as {
      scripts?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    expect(pkg.devDependencies?.['@types/react']).toBeTruthy()
    expect(pkg.devDependencies?.esbuild).toBeTruthy()
    expect(pkg.scripts?.build).toBe('node scripts/build.mjs')

    const buildScript = files.find((f) => f.path === 'scripts/build.mjs')?.content ?? ''
    expect(buildScript).toContain("from 'esbuild'")
    expect(buildScript).toContain('manifest.json')
    expect(buildScript).toContain('assets')
    expect(buildScript).toContain('dist')
    expect(buildScript).toContain('.uxt')
  })

  it('unyra.d.ts 覆盖 storage / theme 与全部注册 API', () => {
    expect(UNYRA_DTS).toContain("declare module 'unyra'")
    expect(UNYRA_DTS).toContain('readonly storage: PluginStorage')
    expect(UNYRA_DTS).toContain('readonly kv: PluginKvStore')
    expect(UNYRA_DTS).toContain('readonly theme: PluginTheme')
    expect(UNYRA_DTS).toContain('readonly WebView: PluginWebViewComponent')
    expect(UNYRA_DTS).toContain('registerPage(page: PluginSettingsPageDef)')
    expect(UNYRA_DTS).toContain('registerSettingsPage(page: PluginSettingsPageDef)')
    expect(UNYRA_DTS).toContain('registerMediaSource(source: PluginMediaSourceDef)')
    expect(UNYRA_DTS).toContain('readonly commands:')
    expect(UNYRA_DTS).toContain('readonly ui: PluginUi')
    expect(UNYRA_DTS).toContain('readonly files: PluginFiles')
    expect(UNYRA_DTS).toContain('readonly clipboard:')
    expect(UNYRA_DTS).toContain('readonly docs: PluginDocs')
    expect(UNYRA_DTS).toContain('readonly events: PluginEvents')
    expect(UNYRA_DTS).toContain('readonly design: PluginDesign')
    expect(UNYRA_DTS).toContain('readonly classroom: PluginClassroom')
    expect(UNYRA_DTS).toContain('readonly media: PluginMedia')
    expect(UNYRA_DTS).toContain('interface PluginLogger')
    expect(UNYRA_DTS).toContain('log: PluginLogger')
    expect(UNYRA_DTS).toContain('debug(...args: unknown[]): void')
    expect(UNYRA_DTS).toContain('confirm(opts: PluginConfirmOptions | string): Promise<boolean>')
    expect(UNYRA_DTS).toContain('prompt(opts: PluginPromptOptions | string): Promise<string | null>')
    expect(UNYRA_DTS).toContain('readonly http:')
    expect(UNYRA_DTS).toContain('onDispose(fn: () => void)')
    expect(UNYRA_DTS).toContain('export const storage: PluginStorage')
    expect(UNYRA_DTS).toContain('export const theme: PluginTheme')
    expect(UNYRA_DTS).toContain('export const WebView: PluginWebViewComponent')
    expect(UNYRA_DTS).toContain('export function registerPage(page: PluginSettingsPageDef)')
  })

  it('生成的模板能被模块加载器直接执行并注册配置页', () => {
    const files = scaffoldPluginFiles('演示插件').filter((f) => /\.(ts|tsx|js|jsx)$/.test(f.path) && !f.path.endsWith('.d.ts'))
    let page: { title: string } | undefined
    const api = {
      manifest: { name: '演示插件', version: '0.1.0' },
      fields: {},
      storage: { read: async () => [], write: async () => undefined, append: async () => undefined },
      data: { read: async () => [], append: async () => undefined, replace: async () => undefined },
      theme: pluginTheme(),
      asset: (p: string) => 'unyra-plugin://x/assets/' + p,
      fetch: async () => ({ ok: false, error: 'smoke' }),
      log: () => undefined,
      registerPage: (def: { title: string }) => {
        page = def
        return () => undefined
      },
      registerSettingsPage: (def: { title: string }) => {
        page = def
      },
      registerMediaSource: () => undefined,
    }
    runPluginModules({
      pluginId: '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
      entry: 'main.tsx',
      files,
      requireExternal: (id) => {
        if (id === 'unyra') return api
        if (id === 'react') return React
        if (id === 'react/jsx-runtime') return JSXRuntime
        throw new Error('unexpected external ' + id)
      },
    })
    expect(page?.title).toBe('演示插件')
  })
})
