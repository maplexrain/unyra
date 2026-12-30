/**
 * api.setting.*: agent participation in app configuration.
 * - setting.list: every registered module with signature + current values;
 * - setting.search: regex over modules / fields;
 * - setting.set: validate options, post an interactive setting bubble into the current chat
 *   channel (through host-injected ops.set), then apply ~500 ms later.
 */
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'
import { listSettingModules, searchSettingModules, settingModuleInfo } from '../../../settings'

function parseSetArgs(args: unknown[]): { id: string; patch: Record<string, unknown>; description: string } {
  const first = args[0]
  if (first && typeof first === 'object' && !Array.isArray(first)) {
    const a = asRecord(first)
    const id = asText(a.id).trim()
    const rawOptions = a.options ?? a.values ?? a.patch
    const patch = rawOptions !== undefined ? asRecord(rawOptions) : omitKeys(a, ['id', 'options', 'values', 'patch', 'description', 'note'])
    const description = asText(a.description ?? a.note).trim()
    return { id, patch, description }
  }
  return {
    id: asText(first).trim(),
    patch: asRecord(args[1]),
    description: asText(args[2]).trim(),
  }
}

function omitKeys(record: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(record)) {
    if (!keys.includes(k)) out[k] = v
  }
  return out
}

export function installSettingModule(ctx: ApiModuleContext): void {
  const ops = ctx.service<NonNullable<SandboxOptions['setting']>>('setting')
  if (!ops) return
  const { api, log } = ctx

  wrapApi(api, 'setting.list', () => {
    return { ok: true, modules: listSettingModules().map(settingModuleInfo) }
  }, log)

  wrapApi(api, 'setting.search', (args) => {
    const pattern = asText(args[0]).trim()
    const found = searchSettingModules(pattern)
    if (!found.ok) return { ok: false, error: found.error }
    return { ok: true, modules: found.modules.map(settingModuleInfo) }
  }, log)

  wrapApi(api, 'setting.set', async (args) => {
    const { id, patch, description } = parseSetArgs(args)
    if (!id) {
      return { ok: false, error: 'setting.set needs a module id (use api.setting.list() / search() to find the stable id)' }
    }
    if (!Object.keys(patch).length) {
      return { ok: false, error: 'setting.set needs an options object with at least one field to change' }
    }
    try {
      return await ops.set(id, patch, description || undefined)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }, log)
}

/** Compatibility wrapper for existing callers/tests. */
export function installSetting(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installSettingModule(legacyApiModuleContext(api, opts, log))
}