/**
 * 插件注册的文档组件（运行时，不落 TSX 文件）。
 *
 * 与 `componentBlock/registry` 的外部组件分开存：外部组件属于用户设计资源，
 * 会出现在「设计」面板并能编辑源码；插件组件只在插件启用期间存在，卸载就消失。
 * 文档渲染器通过 `getDocumentComponent` 在最后兜底查这里，因此插件可以直接
 * 用 `<MyCard>` 写在 ```component 围栏里。
 */
import type { ComponentAttrMeta, ComponentSlotMeta, DocumentComponentDef } from './registry'

export interface PluginDocComponentDef {
  tag: string
  name: string
  description: string
  example?: string
  category?: DocumentComponentDef['category']
  slots?: ComponentSlotMeta[]
  attrs?: ComponentAttrMeta[]
  markdown?: string[]
  math?: string[]
  component: NonNullable<DocumentComponentDef['component']>
}

const components = new Map<string, { pluginId: string; def: DocumentComponentDef }>()

function normalizeTag(raw: unknown): string {
  const tag = typeof raw === 'string' ? raw.trim() : ''
  if (!/^[A-Z][A-Za-z0-9_]*$/.test(tag)) throw new Error('组件 tag 必须以大写字母开头，只含字母/数字/下划线')
  return tag
}

/** 注册一个插件文档组件；返回取消函数。同插件重复 tag 报错。 */
export function registerPluginDocumentComponent(pluginId: string, raw: PluginDocComponentDef): () => void {
  const tag = normalizeTag(raw.tag)
  const key = tag.toLowerCase()
  if (components.has(key)) throw new Error(`文档组件 tag 重复：${tag}`)
  if (typeof raw.component !== 'function') throw new Error('文档组件必须提供 component React 组件')
  const def: DocumentComponentDef = {
    id: `plugin:${pluginId}:${tag}`,
    tag,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : tag,
    description: typeof raw.description === 'string' ? raw.description : '',
    category: raw.category ?? 'custom',
    source: 'plugin',
    ...(raw.slots ? { slots: raw.slots } : {}),
    ...(raw.attrs ? { attrs: raw.attrs } : {}),
    markdown: raw.markdown ?? [],
    math: raw.math ?? [],
    example: raw.example ?? `<${tag}>\n  <div #describe>内容</div>\n</${tag}>`,
    component: raw.component,
  }
  components.set(key, { pluginId, def })
  return () => {
    if (components.get(key)?.pluginId === pluginId) components.delete(key)
  }
}

export function getPluginDocumentComponent(idOrTag: string): DocumentComponentDef | undefined {
  const clean = idOrTag.trim().toLowerCase()
  const byTag = components.get(clean)
  if (byTag) return byTag.def
  // 文档签名 / 搜索可能拿 id（plugin:{id}:{tag}）来查，不能只认 tag。
  for (const item of components.values()) {
    if (item.def.id.toLowerCase() === clean) return item.def
  }
  return undefined
}

/** 插件卸载时清掉它注册的全部文档组件。 */
export function clearPluginDocumentComponents(pluginId: string): void {
  for (const [key, value] of components) {
    if (value.pluginId === pluginId) components.delete(key)
  }
}
