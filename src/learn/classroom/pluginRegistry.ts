/**
 * Classroom views and actions registered by plugin runtime.
 *
 * The classroom's built-in components/effects come from the external TSX in
 * `registry.ts`; plugins have no filesystem, so an in-memory registry is kept separately:
 * - `registerView`: a `<ui-*>` / `<x-*>` component usable in classroom HTML;
 * - `registerAction`: a custom verb callable in a timeline `visual` action.
 *
 * On plugin unload the manager calls `clearPluginClassroom` to clear it, so a tag left by
 * an old plugin is no longer referenced by the course.
 */
import type { ClassroomComponentDef } from './registry'

export interface PluginClassroomViewDef {
  tag: string
  name: string
  description?: string
  category?: ClassroomComponentDef['category']
  defaultProps?: Record<string, string>
  example?: string
  component: NonNullable<ClassroomComponentDef['component']>
}

export interface PluginClassroomActionDef {
  verb: string
  name: string
  description?: string
  /** Default action duration (ms), overridable via params.duration */
  duration?: number
  run(target: HTMLElement, params?: Record<string, unknown>): void | Promise<void>
}

const views = new Map<string, { pluginId: string; def: ClassroomComponentDef }>()
const actions = new Map<string, { pluginId: string; def: PluginClassroomActionDef }>()

function normalizeTag(raw: unknown): string {
  const tag = typeof raw === 'string' ? raw.trim() : ''
  if (!/^(ui-|x-)[a-z0-9-]+$/.test(tag)) throw new Error('课堂组件 tag 必须以 ui- 或 x- 开头，只含小写字母/数字/连字符')
  return tag
}

function normalizeVerb(raw: unknown): string {
  const verb = typeof raw === 'string' ? raw.trim() : ''
  if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(verb)) throw new Error('课堂动作 verb 必须以字母开头，只含字母/数字/下划线')
  return verb
}

export function registerPluginClassroomView(pluginId: string, raw: PluginClassroomViewDef): () => void {
  const tag = normalizeTag(raw.tag)
  if (views.has(tag.toLowerCase())) throw new Error(`课堂组件 tag 重复：${tag}`)
  if (typeof raw.component !== 'function') throw new Error('课堂组件必须提供 component React 组件')
  const def: ClassroomComponentDef = {
    tag,
    name: raw.name?.trim() || tag,
    description: raw.description ?? '',
    category: raw.category ?? 'custom',
    source: 'plugin',
    ...(raw.defaultProps ? { defaultProps: raw.defaultProps } : {}),
    example: raw.example ?? `<${tag}>\n  <div>内容</div>\n</${tag}>`,
    component: raw.component,
  }
  views.set(tag.toLowerCase(), { pluginId, def })
  return () => {
    if (views.get(tag.toLowerCase())?.pluginId === pluginId) views.delete(tag.toLowerCase())
  }
}

export function registerPluginClassroomAction(pluginId: string, raw: PluginClassroomActionDef): () => void {
  const verb = normalizeVerb(raw.verb)
  if (actions.has(verb.toLowerCase())) throw new Error(`课堂动作 verb 重复：${verb}`)
  if (typeof raw.run !== 'function') throw new Error('课堂动作必须提供 run(target, params) 函数')
  const def = { ...raw, verb }
  actions.set(verb.toLowerCase(), { pluginId, def })
  return () => {
    if (actions.get(verb.toLowerCase())?.pluginId === pluginId) actions.delete(verb.toLowerCase())
  }
}

export function getPluginClassroomComponent(tag: string): ClassroomComponentDef | undefined {
  return views.get(tag.trim().toLowerCase())?.def
}

export function getPluginClassroomAction(verb: string): PluginClassroomActionDef | undefined {
  return actions.get(verb.trim().toLowerCase())?.def
}

export function listPluginClassroomActions(): PluginClassroomActionDef[] {
  return [...actions.values()].map((item) => item.def)
}

export function pluginActionVerbsOf(pluginId: string): string[] {
  return [...actions.values()].filter((item) => item.pluginId === pluginId).map((item) => item.def.verb)
}

export function clearPluginClassroom(pluginId: string): void {
  for (const [key, value] of views) {
    if (value.pluginId === pluginId) views.delete(key)
  }
  for (const [key, value] of actions) {
    if (value.pluginId === pluginId) actions.delete(key)
  }
}
