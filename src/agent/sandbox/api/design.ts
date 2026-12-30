/**
 * execute sandbox: design.* api implementation
 *
 * Manages document layout recipe components:
 * - design.component.list: query registered components (only id, tag, name, and a short
 *   description are exposed to save tokens)
 * - design.component.get: query a component's detailed signature (tag, slots, attributes, and
 *   example)
 * - design.component.register: register a new layout recipe component
 * - design.component.update: update an externally registered layout recipe component
 * - design.component.delete: delete an externally registered layout recipe component
 *
 * Tolerant alias: also supports design.componet.* (compatible with the misspelling)
 */

import {
  listDocumentComponents,
  getDocumentComponent,
  registerDocumentComponent,
  updateDocumentComponent,
  deleteDocumentComponent,
  type DocumentComponentDef,
  type UpdateDocumentComponentPatch,
} from '../../../lib/componentBlock/registry'
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { ApiModuleContext } from '../core/contract'
import type { SandboxCall, SandboxOptions } from '../types'

/** Component examples must be copy-pastable into a doc body: wrap bare tags in a ```component fence once. */
export function componentExampleForDoc(example: unknown): unknown {
  if (typeof example !== 'string') return example
  const trimmed = example.trim()
  if (!trimmed || /```component\b/.test(trimmed)) return example
  return '```component\n' + trimmed + '\n```'
}

export function installDesignModule(ctx: ApiModuleContext): void {
  const { api, log } = ctx
  // 1. Query the registered component list: only id, tag, name, description exposed
  const handleList = (args: unknown[]) => {
    const o = asRecord(args[0])
    const query = typeof o.query === 'string' ? o.query : undefined
    const source = o.source === 'builtin' || o.source === 'external' ? o.source : undefined
    const all = listDocumentComponents({ query, source })

    /*
     * The selection list only offers components that are "actually selectable": unnamed external
     * items left by new templates still carry placeholder names; mixing them in only makes the
     * model think there is a usable new component.
     */
    const usable = all.filter((c) => {
      const name = c.name.trim()
      return !(c.source === 'external' && (!name || name.startsWith('Untitled')))
    })

    // Strict size control: keep component id, tag, name, a short description, and only the
  // compact slot/attr names (no long prose) so callers can pick the right component before get().
    const components = usable.map((c) => {
      const slots = c.slots?.length ? c.slots.map((s) => (s.required ? s.name + '!' : s.name)) : undefined
      const attrs = c.attrs?.length
        ? c.attrs.map((a) => `${a.name}${a.type ? ':' + a.type : ''}${a.default !== undefined ? '=' + a.default : ''}`)
        : undefined
      return {
        id: c.id,
        tag: c.tag,
        name: c.name,
        description: c.description,
        source: c.source,
        file: c.file,
        ...(slots ? { slots } : {}),
        ...(attrs ? { attrs } : {}),
      }
    })

    return {
      ok: true,
      components,
      ...(usable.length < all.length ? { hiddenPlaceholders: all.length - usable.length } : {}),
    }
  }

  wrapApi(api, 'design.component.list', handleList, log)

  // 2. Query component full signatures (slots, attrs, example); accepts one target or an array of targets
  const handleGet = (args: unknown[]) => {
    const first = args[0]
    const targetOf = (raw: unknown): string =>
      typeof raw === 'string' ? raw : asText(asRecord(raw).id || asRecord(raw).tag || asRecord(raw).name)
    // The component is a runtime function and cannot be serialized across the Worker/IPC boundary; for external components the caller is just told the file location.
    const componentDoc = (component: DocumentComponentDef): Record<string, unknown> => {
      const doc = { ...component } as Record<string, unknown>
      delete doc.component
      if (doc.example !== undefined) doc.example = componentExampleForDoc(doc.example)
      return doc
    }

    if (Array.isArray(first)) {
      const targets = first.map(targetOf).map((t) => t.trim()).filter(Boolean)
      if (!targets.length) return { ok: false, error: 'Missing component id or tag arguments' }
      const components: Record<string, unknown>[] = []
      const missing: string[] = []
      for (const target of targets) {
        const component = getDocumentComponent(target)
        if (!component) {
          missing.push(target)
          continue
        }
        components.push(componentDoc(component))
      }
      return {
        ok: missing.length === 0,
        components,
        ...(missing.length ? { missing } : {}),
      }
    }

    const target = targetOf(first).trim()
    if (!target) {
      return { ok: false, error: 'Missing component id or tag argument' }
    }

    const component = getDocumentComponent(target)
    if (!component) {
      return { ok: false, error: `Component not found: ${target}` }
    }
    return { ok: true, component: componentDoc(component) }
  }

  wrapApi(api, 'design.component.get', handleGet, log)

  // 3. Register a new recipe component
  const handleRegister = (args: unknown[]) => {
    const o = asRecord(args[0])
    const tag = asText(o.tag)
    const name = asText(o.name)
    const description = asText(o.description)
    const example = typeof o.example === 'string' ? o.example : undefined
    const category = typeof o.category === 'string' ? (o.category as DocumentComponentDef['category']) : undefined
    const id = typeof o.id === 'string' ? asText(o.id) : undefined

    const slots = Array.isArray(o.slots) ? (o.slots as DocumentComponentDef['slots']) : undefined
    const attrs = Array.isArray(o.attrs) ? (o.attrs as DocumentComponentDef['attrs']) : undefined
    const markdown = Array.isArray(o.markdown) ? o.markdown.map(String) : undefined
    const math = Array.isArray(o.math) ? o.math.map(String) : undefined
    const source = typeof o.source === 'string' ? o.source : undefined

    return registerDocumentComponent({
      id,
      tag,
      name,
      description,
      category,
      example,
      slots,
      attrs,
      markdown,
      math,
      source,
    })
  }

  wrapApi(api, 'design.component.register', handleRegister, log)

  // 4. Update an externally registered recipe component
  const handleUpdate = (args: unknown[]) => {
    const o = asRecord(args[0])
    const id = asText(o.id)
    if (!id) {
      return { ok: false, error: 'Missing component id' }
    }

    const patch: UpdateDocumentComponentPatch = {}
    if (typeof o.name === 'string') patch.name = asText(o.name)
    if (typeof o.tag === 'string') patch.tag = asText(o.tag)
    if (typeof o.description === 'string') patch.description = asText(o.description)
    if (typeof o.example === 'string') patch.example = o.example
    if (typeof o.source === 'string') patch.source = o.source
    if (typeof o.category === 'string') patch.category = o.category as DocumentComponentDef['category']
    if (Array.isArray(o.slots)) patch.slots = o.slots as DocumentComponentDef['slots']
    if (Array.isArray(o.attrs)) patch.attrs = o.attrs as DocumentComponentDef['attrs']
    if (Array.isArray(o.markdown)) patch.markdown = o.markdown.map(String)
    if (Array.isArray(o.math)) patch.math = o.math.map(String)

    return updateDocumentComponent(id, patch)
  }

  wrapApi(api, 'design.component.update', handleUpdate, log)

  // 5. Delete an externally registered recipe component
  const handleDelete = (args: unknown[]) => {
    const first = args[0]
    let id = ''
    if (typeof first === 'string') {
      id = first
    } else {
      const o = asRecord(first)
      id = asText(o.id)
    }

    if (!id) {
      return { ok: false, error: 'Missing component id' }
    }

    return deleteDocumentComponent(id)
  }

  wrapApi(api, 'design.component.delete', handleDelete, log)

  // Tolerant alias: also supports api.design.componet.* (compatible with the misspelling)
  const designObj = api.design as Record<string, unknown> | undefined
  if (designObj && designObj.component) {
    designObj.componet = designObj.component
  }
}

/** Compatibility wrapper for existing callers/tests. */
export function installDesign(api: Record<string, unknown>, _opts: SandboxOptions, log: SandboxCall[]): void {
  installDesignModule({
    api,
    log,
    runtime: {} as ApiModuleContext['runtime'],
    service: () => undefined,
    requireService: () => {
      throw new Error('No services in design compatibility context')
    },
    provide: () => {},
    wrap: (name, fn) => wrapApi(api, name, fn, log),
  })
}
