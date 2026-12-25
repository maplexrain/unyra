/**
 * Setting module registry: every configurable app setting is registered here once with a
 * stable id. Provides lookup, regex search, schema validation and the interface signature
 * shown to agents via api.setting.list / search.
 */
import { t } from '../i18n'
import type {
  SettingApplyResult,
  SettingFieldSpec,
  SettingModule,
  SettingModuleInfo,
  SettingValues,
} from './types'

const modules = new Map<string, SettingModule>()

/** Delay between posting the setting bubble and actually applying the change (visible feedback) */
export const SETTING_APPLY_DELAY_MS = 500

export function registerSettingModule(module: SettingModule): void {
  const id = module.id.trim()
  if (!id) throw new Error('Setting module id must not be empty')
  if (modules.has(id)) throw new Error(`Setting module "${id}" is already registered`)
  modules.set(id, { ...module, id })
}

export function getSettingModule(id: string): SettingModule | undefined {
  return modules.get(id.trim())
}

export function listSettingModules(): SettingModule[] {
  return [...modules.values()]
}

function typeText(field: SettingFieldSpec): string {
  if (field.type === 'boolean') return 'boolean'
  if (field.type === 'number') {
    const lo = field.min
    const hi = field.max
    if (lo !== undefined && hi !== undefined) return `number (${lo}..${hi})`
    if (lo !== undefined) return `number (>=${lo})`
    if (hi !== undefined) return `number (<=${hi})`
    return 'number'
  }
  if (field.type === 'select') {
    return (field.options ?? []).map((o) => JSON.stringify(o.value)).join(' | ') || 'string'
  }
  return 'string'
}

export function settingModuleSignature(module: SettingModule): string {
  if (!module.fields.length) return `api.setting.set(${JSON.stringify(module.id)}, {})`
  const body = module.fields.map((f) => `${f.key}?: ${typeText(f)}`).join('; ')
  return `api.setting.set(${JSON.stringify(module.id)}, { ${body} })`
}

function translateField(f: SettingFieldSpec): SettingFieldSpec {
  return {
    ...f,
    label: t(f.label),
    description: f.description ? t(f.description) : f.description,
    placeholder: f.placeholder ? t(f.placeholder) : f.placeholder,
    ...(f.options ? { options: f.options.map((o) => ({ ...o, label: t(o.label) })) } : {}),
  }
}

export function settingModuleInfo(module: SettingModule): SettingModuleInfo {
  return {
    id: module.id,
    title: t(module.title),
    description: t(module.description),
    signature: settingModuleSignature(module),
    fields: module.fields.map(translateField),
    current: module.get(),
  }
}

/**
 * Regex search over module id / title / description and every field's key / label /
 * description / option labels (and values).
 */
export function searchSettingModules(pattern: string): { ok: true; modules: SettingModule[] } | { ok: false; error: string } {
  const source = pattern.trim()
  if (!source) return { ok: false, error: 'setting.search needs a regular expression' }
  let re: RegExp
  try {
    re = new RegExp(source, 'i')
  } catch (e) {
    return { ok: false, error: `Invalid regular expression: ${e instanceof Error ? e.message : String(e)}` }
  }
  const hit = (text: string | undefined): boolean => !!text && re.test(text)
  const modulesHit = listSettingModules().filter((module) => {
    if (hit(module.id) || hit(module.title) || hit(module.description)) return true
    return module.fields.some(
      (f) =>
        hit(f.key) ||
        hit(f.label) ||
        hit(f.description) ||
        hit(f.placeholder) ||
        (f.options ?? []).some((o) => hit(o.label) || hit(o.value)),
    )
  })
  return { ok: true, modules: modulesHit }
}

/** Validate a patch against the module's declared option schema. */
export function validateSettingPatch(
  module: SettingModule,
  raw: unknown,
): { ok: true; patch: SettingValues } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'options must be an object of { fieldKey: value } pairs' }
  }
  const entries = Object.entries(raw as Record<string, unknown>)
  if (!entries.length) return { ok: false, error: 'options is empty; pass at least one field to change' }
  const byKey = new Map(module.fields.map((f) => [f.key, f]))
  const patch: SettingValues = {}
  for (const [key, value] of entries) {
    const field = byKey.get(key)
    if (!field) {
      const allowed = module.fields.map((f) => f.key).join(', ')
      return { ok: false, error: `Unknown option "${key}" for setting "${module.id}". Allowed: ${allowed}` }
    }
    if (value === undefined) continue
    if (field.type === 'boolean') {
      if (typeof value !== 'boolean') return { ok: false, error: `Option "${key}" must be a boolean` }
      patch[key] = value
    } else if (field.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return { ok: false, error: `Option "${key}" must be a finite number` }
      }
      if (field.min !== undefined && value < field.min) {
        return { ok: false, error: `Option "${key}" must be >= ${field.min}` }
      }
      if (field.max !== undefined && value > field.max) {
        return { ok: false, error: `Option "${key}" must be <= ${field.max}` }
      }
      patch[key] = value
    } else if (field.type === 'select') {
      const valueText = typeof value === 'string' ? value : String(value)
      const options = field.options ?? []
      if (options.length && !options.some((o) => o.value === valueText)) {
        return {
          ok: false,
          error: `Option "${key}" must be one of ${options.map((o) => JSON.stringify(o.value)).join(', ')}`,
        }
      }
      patch[key] = valueText
    } else {
      if (typeof value !== 'string') return { ok: false, error: `Option "${key}" must be a string` }
      patch[key] = value
    }
  }
  if (!Object.keys(patch).length) return { ok: false, error: 'options has no changes' }
  return { ok: true, patch }
}

/** Run the registered module's own set() (sync or async) and normalize the result. */
export async function applySettingPatch(
  module: SettingModule,
  patch: SettingValues,
): Promise<{ ok: true; values: SettingValues } | { ok: false; error: string }> {
  try {
    const res = await module.set(patch)
    if (!res.ok) return { ok: false, error: res.error || 'Failed to apply setting' }
    return { ok: true, values: res.values ?? module.get() }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export type { SettingApplyResult }