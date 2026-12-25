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
  if (!/^(ui-|x-)[a-z0-9-]+$/.test(tag)) throw new Error('A classroom component tag must start with ui- or x- and contain only lowercase letters, digits, and hyphens')
  return tag
}

function normalizeVerb(raw: unknown): string {
  const verb = typeof raw === 'string' ? raw.trim() : ''
  if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(verb)) throw new Error('A classroom action verb must start with a letter and contain only letters, digits, and underscores')
  return verb
}

export function registerPluginClassroomView(pluginId: string, raw: PluginClassroomViewDef): () => void {
  const tag = normalizeTag(raw.tag)
  if (views.has(tag.toLowerCase())) throw new Error(`Duplicate classroom component tag: ${tag}`)
  if (typeof raw.component !== 'function') throw new Error('A classroom component must provide a component React component')
  const def: ClassroomComponentDef = {
    tag,
    name: raw.name?.trim() || tag,
    description: raw.description ?? '',
    category: raw.category ?? 'custom',
    source: 'plugin',
    ...(raw.defaultProps ? { defaultProps: raw.defaultProps } : {}),
    example: raw.example ?? `<${tag}>\n  <div>Content</div>\n</${tag}>`,
    component: raw.component,
  }
  views.set(tag.toLowerCase(), { pluginId, def })
  return () => {
    if (views.get(tag.toLowerCase())?.pluginId === pluginId) views.delete(tag.toLowerCase())
  }
}

export function registerPluginClassroomAction(pluginId: string, raw: PluginClassroomActionDef): () => void {
  const verb = normalizeVerb(raw.verb)
  if (actions.has(verb.toLowerCase())) throw new Error(`Duplicate classroom action verb: ${verb}`)
  if (typeof raw.run !== 'function') throw new Error('A classroom action must provide a run(target, params) function')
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
