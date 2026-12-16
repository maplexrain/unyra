/**
 * DOM → browse-layer document binding.
 *
 * Any rendered DOM mounted as a browse surface is indexed the same way: accepted text
 * nodes form one canonical text stream in document order, and their containing block
 * elements become uniform `BrowseElement`s (id / kind / text / offset range). There is no
 * format-specific branch here — Markdown HTML, plain text, and PDF text/OCR layers all
 * become the same kind of browse elements.
 */
import { HOLE_SELECTOR } from '../annotation/selectors'
import type {
  BrowseBindOptions,
  BrowseDocument,
  BrowseElement,
  BrowseElementKind,
  BrowseUnit,
} from './types'

const DEFAULT_SKIP = `${HOLE_SELECTOR}, canvas, [data-browse-skip]`
const DEFAULT_BLOCK_SELECTOR =
  'p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,td,th,figcaption,caption,dt,dd,[data-browse-block]'

export interface BrowseTextRef {
  binding: BrowseBinding
  start: number
  end: number
  unitId: string
  elementId: string
}

export interface BrowseBinding {
  root: HTMLElement
  doc: BrowseDocument
  options: BrowseBindOptions
  /** Accepted text nodes in document order (same order as the canonical stream) */
  nodes: Text[]
  refs: WeakMap<Text, BrowseTextRef>
  blocks: Map<HTMLElement, BrowseElement>
}

const bindings = new WeakMap<HTMLElement, BrowseBinding>()

const ELEMENT_KINDS: ReadonlySet<string> = new Set([
  'heading',
  'paragraph',
  'list-item',
  'code',
  'quote',
  'table-cell',
  'caption',
  'text',
  'other',
])

function kindOfBlock(el: HTMLElement): { kind: BrowseElementKind; level?: number } {
  const declared = el.dataset.browseKind
  if (declared && ELEMENT_KINDS.has(declared)) {
    return { kind: declared as BrowseElementKind }
  }
  const tag = el.tagName
  if (/^H[1-6]$/.test(tag)) return { kind: 'heading', level: Number(tag.slice(1)) }
  switch (tag) {
    case 'P':
      return { kind: 'paragraph' }
    case 'LI':
      return { kind: 'list-item' }
    case 'PRE':
      return { kind: 'code' }
    case 'BLOCKQUOTE':
      return { kind: 'quote' }
    case 'TD':
    case 'TH':
      return { kind: 'table-cell' }
    case 'FIGCAPTION':
    case 'CAPTION':
      return { kind: 'caption' }
    default:
      return { kind: 'text' }
  }
}

function accepted(node: Text, skip: string): boolean {
  const parent = node.parentElement
  if (!parent || parent.closest(skip)) return false
  if (!node.data || !node.data.trim()) return false
  return true
}

function textNodesIn(contentRoot: HTMLElement, skip: string): Text[] {
  const doc = contentRoot.ownerDocument ?? document
  const walker = doc.createTreeWalker(contentRoot, 4 /* SHOW_TEXT */, {
    acceptNode: (n) => (accepted(n as Text, skip) ? 1 : 2),
  })
  const out: Text[] = []
  let n = walker.nextNode()
  while (n) {
    out.push(n as Text)
    n = walker.nextNode()
  }
  return out
}

function contentRootsOf(root: HTMLElement, options: BrowseBindOptions): HTMLElement[] {
  if (!options.contentSelector) return [root]
  const found = Array.from(root.querySelectorAll<HTMLElement>(options.contentSelector))
  return found.length ? found : [root]
}

function blockOf(text: Text, contentRoot: HTMLElement, blockSelector: string): HTMLElement {
  let cur = text.parentElement
  let topChild: HTMLElement | null = null
  while (cur && cur !== contentRoot) {
    if (cur.parentElement === contentRoot) topChild = cur
    if (cur.matches(blockSelector)) return cur
    cur = cur.parentElement
  }
  return topChild ?? contentRoot
}

function clearBindingAttrs(root: HTMLElement): void {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-browse-element-id]'))) {
    el.removeAttribute('data-browse-element-id')
    el.removeAttribute('data-browse-element-kind')
    el.removeAttribute('data-browse-start')
    el.removeAttribute('data-browse-end')
  }
  root.removeAttribute('data-browse-layer')
  root.removeAttribute('data-browse-scope')
  root.removeAttribute('data-browse-text-length')
}

/**
 * Index the rendered DOM under `root` into the uniform browse model.
 * Idempotent: rebinding clears the attributes written last time and rebuilds from scratch.
 */
export function bindBrowse(root: HTMLElement, options: BrowseBindOptions = {}): BrowseBinding {
  clearBindingAttrs(root)
  const scope = options.scope ?? options.kind ?? 'browse'
  const skip = `${DEFAULT_SKIP}${options.skipSelector ? `, ${options.skipSelector}` : ''}`
  const blockSelector = `${DEFAULT_BLOCK_SELECTOR}${options.blockSelector ? `, ${options.blockSelector}` : ''}`
  const contentRoots = contentRootsOf(root, options)

  const binding: BrowseBinding = {
    root,
    doc: { scope, text: '', units: [], elements: [] },
    options,
    nodes: [],
    refs: new WeakMap(),
    blocks: new Map(),
  }
  const units: BrowseUnit[] = []
  const elements: BrowseElement[] = []
  let text = ''

  contentRoots.forEach((contentRoot, index) => {
    const unitId =
      contentRoots.length === 1 && options.unitId
        ? options.unitId
        : contentRoot.dataset.browseUnitId || `${scope}:u${index}`
    const unitKind = contentRoot.dataset.browseKind || options.kind || 'content'
    const unitStart = text.length
    const unitElements: BrowseElement[] = []

    let currentBlock: HTMLElement | null = null
    let currentElement: BrowseElement | null = null

    for (const node of textNodesIn(contentRoot, skip)) {
      const start = text.length
      text += node.data
      const end = text.length

      const block = blockOf(node, contentRoot, blockSelector)
      if (block !== currentBlock) {
        currentBlock = block
        let element = binding.blocks.get(block)
        if (!element) {
          const info = kindOfBlock(block)
          element = {
            id: `${unitId}:e${unitElements.length}`,
            unitId,
            kind: info.kind,
            ...(info.level ? { level: info.level } : {}),
            text: '',
            start,
            end,
          }
          binding.blocks.set(block, element)
          unitElements.push(element)
          elements.push(element)
        }
        currentElement = element
      }

      const ref: BrowseTextRef = {
        binding,
        start,
        end,
        unitId,
        elementId: currentElement!.id,
      }
      binding.nodes.push(node)
      binding.refs.set(node, ref)
      currentElement!.text += node.data
      currentElement!.end = end
    }

    units.push({
      id: unitId,
      kind: unitKind,
      text: text.slice(unitStart),
      start: unitStart,
      end: text.length,
      elements: unitElements,
    })
    contentRoot.setAttribute('data-browse-content-root', unitId)
  })

  for (const [block, element] of binding.blocks) {
    block.setAttribute('data-browse-element-id', element.id)
    block.setAttribute('data-browse-element-kind', element.kind)
    block.setAttribute('data-browse-start', String(element.start))
    block.setAttribute('data-browse-end', String(element.end))
  }

  root.setAttribute('data-browse-layer', '1')
  root.setAttribute('data-browse-scope', scope)
  root.setAttribute('data-browse-text-length', String(text.length))

  binding.doc = { scope, text, units, elements }
  bindings.set(root, binding)
  return binding
}

export function browseBindingOf(root: HTMLElement): BrowseBinding | undefined {
  return bindings.get(root)
}

/** Rebind a root with its last options (used after annotation spans split text nodes) */
export function rebindBrowse(root: HTMLElement): BrowseBinding | null {
  const prev = bindings.get(root)
  if (!prev) return null
  return bindBrowse(root, prev.options)
}

/** Nearest browse layer root containing `node`, limited to `scope` */
export function nearestBrowseRoot(scope: HTMLElement, node: Node | null): HTMLElement | null {
  const el = node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null
  const up = el?.closest<HTMLElement>('[data-browse-layer]')
  if (up && (scope === up || scope.contains(up))) return up
  return scope.querySelector<HTMLElement>('[data-browse-layer]')
}

export interface BrowseTextPoint {
  node: Text
  ref: BrowseTextRef
  offset: number
}

/**
 * Resolve a DOM boundary point (container + offset) to an accepted text node and its
 * canonical offset. Element endpoints fall back to the first/last bindable text node.
 */
export function browsePointAt(
  binding: BrowseBinding,
  container: Node,
  offset: number,
  forward: boolean,
): BrowseTextPoint | null {
  if (container.nodeType === 3) {
    const node = container as Text
    const ref = binding.refs.get(node)
    if (!ref || ref.binding !== binding) return null
    return { node, ref, offset: Math.max(0, Math.min(node.data.length, offset)) }
  }
  if (container.nodeType !== 1) return null
  const nodes = binding.nodes
  if (!nodes.length) return null
  const doc = container.ownerDocument ?? document
  try {
    const probe = doc.createRange()
    probe.setStart(container, Math.max(0, Math.min(container.childNodes.length, offset)))
    if (forward) {
      for (const node of nodes) {
        if (probe.comparePoint(node, 0) >= 0) {
          const ref = binding.refs.get(node)
          if (ref) return { node, ref, offset: 0 }
        }
      }
      const last = nodes[nodes.length - 1]!
      const ref = binding.refs.get(last)
      return ref ? { node: last, ref, offset: 0 } : null
    }
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i]!
      if (probe.comparePoint(node, node.data.length) <= 0) {
        const ref = binding.refs.get(node)
        if (ref) return { node, ref, offset: node.data.length }
      }
    }
    const first = nodes[0]!
    const ref = binding.refs.get(first)
    return ref ? { node: first, ref, offset: first.data.length } : null
  } catch {
    return null
  }
}

/** Find the element containing a canonical offset (inclusive end falls back to the previous element) */
export function browseElementAt(binding: BrowseBinding, offset: number): BrowseElement | null {
  const els = binding.doc.elements
  if (!els.length) return null
  for (const el of els) {
    if (offset < el.end) return el
  }
  return els[els.length - 1] ?? null
}