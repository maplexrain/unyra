/**
 * Plugin module loader (renderer).
 *
 * A plugin directory is not just one main.tsx: `import { x } from './src/foo'` and
 * `import './lib/bar.tsx'` are resolved here by file path. Each module is compiled to CJS with
 * Sucrase and cached on success; relative imports cannot leave the plugin directory.
 *
 * External dependencies are left to the host manager (unyra / react / jsx runtime); no third-
 * party package is recognized here — a plugin is a standalone directory with no node_modules.
 */
import * as React from 'react'
import { transform } from 'sucrase'
import type { PluginSourceFile } from '../../shared/ipc'
import { t } from '../i18n'

const MODULE_EXT = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'json']
const REPLACE_EXT = /\.(js|jsx|mjs|cjs)$/i

function normalizePath(raw: string): string {
  const parts: string[] = []
  for (const seg of raw.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (!parts.length) return '../' + raw
      parts.pop()
      continue
    }
    parts.push(seg)
  }
  return parts.join('/')
}

function isExternal(id: string): boolean {
  return !id.startsWith('./') && !id.startsWith('../')
}

function jsonExports(value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = { __esModule: true, default: value }
  if (value && typeof value === 'object' && !Array.isArray(value)) Object.assign(out, value)
  return out
}

export interface RunPluginOptions {
  pluginId: string
  entry: string
  files: PluginSourceFile[]
  /** Non-relative imports (unyra / react / jsx runtime) */
  requireExternal: (id: string) => unknown
}

/** Execute the plugin entry; returns the entry module's exports. Thrown errors already carry the module path. */
export function runPluginModules({ pluginId, entry, files, requireExternal }: RunPluginOptions): Record<string, unknown> {
  const sources = new Map<string, string>()
  for (const file of files) {
    const path = normalizePath(file.path)
    if (!path || path.startsWith('../')) throw new Error(t('Invalid plugin module path: {0}', file.path))
    if (sources.has(path)) throw new Error(t('Duplicate plugin module path: {0}', path))
    sources.set(path, file.content)
  }
  const entryPath = normalizePath(entry)
  if (!sources.has(entryPath)) throw new Error(t('Plugin entry is missing from its sources: {0}', entry))
  const cache = new Map<string, Record<string, unknown>>()

  const resolve = (from: string, id: string): string => {
    const base = normalizePath(from.includes('/') ? from.slice(0, from.lastIndexOf('/')) + '/' + id : id)
    if (!base || base.startsWith('../')) throw new Error(t('Plugin modules cannot leave the plugin folder: {0}', id))
    const candidates: string[] = [base]
    if (REPLACE_EXT.test(base)) {
      for (const ext of MODULE_EXT) candidates.push(base.replace(REPLACE_EXT, '.' + ext))
    }
    for (const ext of MODULE_EXT) candidates.push(base + '.' + ext)
    for (const ext of MODULE_EXT) candidates.push(base + '/index.' + ext)
    const hit = candidates.find((p) => sources.has(p))
    if (!hit) throw new Error(t('Plugin module "{0}" not found (imported from {1})', id, from))
    return hit
  }

  const load = (path: string): Record<string, unknown> => {
    const cached = cache.get(path)
    if (cached) return cached
    const source = sources.get(path)
    if (source === undefined) throw new Error(t('Plugin module is missing from its sources: {0}', path))
    const module: { exports: Record<string, unknown> } = { exports: {} }
    cache.set(path, module.exports)

    if (path.endsWith('.json')) {
      try {
        const parsed = JSON.parse(source) as unknown
        module.exports = jsonExports(parsed)
        cache.set(path, module.exports)
        return module.exports
      } catch (err) {
        cache.delete(path)
        throw new Error(t('Could not parse plugin JSON module "{0}": {1}', path, err instanceof Error ? err.message : String(err)))
      }
    }

    let code: string
    try {
      code = transform(source, {
        transforms: ['typescript', 'jsx', 'imports'],
        jsxRuntime: 'automatic',
        jsxImportSource: 'react',
        production: true,
      }).code
    } catch (err) {
      cache.delete(path)
      throw new Error(t('Could not compile plugin module "{0}": {1}', path, err instanceof Error ? err.message : String(err)))
    }

    const req = (id: string): unknown => {
      if (isExternal(id)) {
        try {
          return requireExternal(id)
        } catch (err) {
          throw new Error(
            t('Plugin module "{0}" could not import "{1}": {2}', path, id, err instanceof Error ? err.message : String(err)),
          )
        }
      }
      const target = resolve(path, id)
      return load(target)
    }

    try {
      const fn = new Function(
        'require',
        'module',
        'exports',
        'React',
        `${code}\n//# sourceURL=unyra-plugin:///${encodeURIComponent(pluginId)}/${path}`,
      )
      fn(req, module, module.exports, React)
    } catch (err) {
      cache.delete(path)
      if (err instanceof Error && err.message.startsWith('Plugin module')) throw err
      throw new Error(t('Plugin module "{0}" failed to run: {1}', path, err instanceof Error ? err.message : String(err)))
    }
    cache.set(path, module.exports)
    return module.exports
  }

  return load(entryPath)
}
