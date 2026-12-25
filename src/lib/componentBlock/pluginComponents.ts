/**
 * Document components registered by plugins (runtime, no .tsx file on disk).
 *
 * Kept separate from the external components in `componentBlock/registry`: external components
 * belong to the user's design resources, appear in the 'Design' panel and can have their source
 * edited; plugin components exist only while the plugin is enabled and disappear on uninstall.
 * The document renderer falls back to looking here via `getDocumentComponent` last, so plugins
 * can write `<MyCard>` directly inside ```component fences.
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
  if (!/^[A-Z][A-Za-z0-9_]*$/.test(tag)) throw new Error('A component tag must start with an uppercase letter and contain only letters, digits, or underscores')
  return tag
}

/** Register a plugin document component; returns an unsubscribe function. Duplicate tags from the same plugin throw. */
export function registerPluginDocumentComponent(pluginId: string, raw: PluginDocComponentDef): () => void {
  const tag = normalizeTag(raw.tag)
  const key = tag.toLowerCase()
  if (components.has(key)) throw new Error(`Duplicate document component tag: ${tag}`)
  if (typeof raw.component !== 'function') throw new Error('A document component must provide a component React component')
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
    example: raw.example ?? `<${tag}>\n  <div #describe>Content</div>\n</${tag}>`,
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
  // Document signature / search may look up by id (plugin:{id}:{tag}), so the tag alone is not enough.
  for (const item of components.values()) {
    if (item.def.id.toLowerCase() === clean) return item.def
  }
  return undefined
}

/** On plugin uninstall, remove every document component it registered. */
export function clearPluginDocumentComponents(pluginId: string): void {
  for (const [key, value] of components) {
    if (value.pluginId === pluginId) components.delete(key)
  }
}
