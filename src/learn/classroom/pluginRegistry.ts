/**
 * 插件运行时注册的课堂视图与动作。
 *
 * 课堂的预置组件/动效来自 `registry.ts` 的外部 TSX；插件没有文件系统，
 * 因此单独存一份内存注册表：
 * - `registerView`：一个可在课堂 HTML 里使用的 `<ui-*>` / `<x-*>` 组件；
 * - `registerAction`：一个能在时间轴 `visual` 动作里调用的自定义动词。
 *
 * 插件卸载时由 manager 调 `clearPluginClassroom` 清空，避免旧插件留下的 tag
 * 继续被课程引用。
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
  /** 动作默认时长（毫秒），可被 params.duration 覆盖 */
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
