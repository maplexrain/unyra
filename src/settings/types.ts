/**
 * Setting module center: type contracts. A setting module is a registered, stable-id unit
 * that exposes (1) a schema of option fields, (2) read/apply functions, and (3) a form
 * component. Both the settings page and the agent-facing `api.setting.*` surface read from
 * the same registry; chat bubbles reuse the same form component.
 */
import type { ComponentType } from 'react'

export type SettingFieldType = 'boolean' | 'number' | 'string' | 'select'

export interface SettingFieldOption {
  value: string
  label: string
}

export interface SettingFieldSpec {
  key: string
  label: string
  description?: string
  type: SettingFieldType
  options?: SettingFieldOption[]
  min?: number
  max?: number
  step?: number
  placeholder?: string
}

export type SettingValues = Record<string, unknown>

export interface SettingFormProps {
  /** Compact mode: rendered inside a chat bubble rather than the settings page */
  compact?: boolean
}

export interface SettingApplyResult {
  ok: boolean
  error?: string
  /** Full values after applying; omit to let the registry read `get()` */
  values?: SettingValues
}

export interface SettingModule {
  /** Stable id used as the index for api.setting.set */
  id: string
  title: string
  description: string
  fields: readonly SettingFieldSpec[]
  get: () => SettingValues
  set: (patch: SettingValues) => SettingApplyResult | Promise<SettingApplyResult>
  /** Form component shared by the settings page and the chat setting bubble */
  form: ComponentType<SettingFormProps>
}

export interface SettingModuleInfo {
  id: string
  title: string
  description: string
  signature: string
  fields: SettingFieldSpec[]
  current: SettingValues
}