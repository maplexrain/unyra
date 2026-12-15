/**
 * Accessibility.getFullAXTree's raw AX nodes → 'the interactive elements, with refs'.
 *
 * This is the same representation browser-use-style libraries feed an LLM: never dump the whole
 * tree on the model, keep only the **interactive** nodes (button / link / textbox / generic with
 * clickable …) plus a little structure that helps it 'know where it is' (heading, image), and give
 * each a ref number — the model names a number, the host resolves it back to the real node
 * (refPoint in electron/app/webSession: scroll into view + take the center of the element's quad).
 *
 * Pure functions, zero dependencies (not even electron types): the main process uses it for
 * conversion, Node probes and unit tests use it too — this representation deserves exactly one copy.
 */

export interface AxRawNode {
  ignored?: boolean
  role?: { value?: string }
  name?: { value?: string }
  value?: { value?: unknown }
  properties?: Array<{ type?: string; value?: unknown }>
  backendDOMNodeId?: number
}

export interface AxSnapshotElement {
  /** Number (restarts at 1 per snapshot); click / type targets can be written as { ref } */
  ref: number
  /** Accessibility role: button / link / textbox / heading … */
  role: string
  /** Accessibility name (button text, link text, input label …) */
  name: string
  /** Current value of an input (text fields only) */
  value?: string
  /** Main-process internal (the DOM domain locates by it); never returned to the sandbox */
  backendNodeId?: number
}

/** Semantic interactive roles; generic is kept only when it carries a clickable attribute */
const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'option',
  'treeitem',
])

/** Not interactive, but helps the model 'know where it is' */
const CONTEXT_ROLES = new Set(['heading', 'image'])

/** Most entries listed per page: truncate beyond it (the model can scroll and snapshot again) */
export const MAX_SNAPSHOT_ELEMENTS = 200

export function axNodesToElements(
  nodes: AxRawNode[] | undefined,
): { elements: AxSnapshotElement[]; truncated: boolean } {
  const elements: AxSnapshotElement[] = []
  for (const node of nodes ?? []) {
    if (elements.length >= MAX_SNAPSHOT_ELEMENTS) return { elements, truncated: true }
    if (node.ignored) continue
    const role = node.role?.value ?? ''
    if (!role) continue
    const clickable = node.properties?.some((p) => p.type === 'clickable' && p.value === true) ?? false
    if (!INTERACTIVE_ROLES.has(role) && !(clickable && role !== 'StaticText') && !CONTEXT_ROLES.has(role)) continue
    const name = (node.name?.value ?? '').toString().trim()
    const rawValue = node.value?.value
    const value = typeof rawValue === 'string' ? rawValue.trim() : ''
    if (!name && !value) continue
    elements.push({
      ref: elements.length + 1,
      role,
      name,
      ...(value ? { value } : {}),
      ...(typeof node.backendDOMNodeId === 'number' ? { backendNodeId: node.backendDOMNodeId } : {}),
    })
  }
  return { elements, truncated: false }
}
