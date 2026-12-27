/**
 * Document layout recipe component registry (Document Component Registry)
 *
 * 18 built-in: 12 publishing-grade layout recipes (the newer three — Takeaway / Example / Terms —
 * are declared in registryExtra.ts and spread in below) + 6 visual components migrated from the
 * original Markdown fences (Plot / Chart / AIQA / Videos / Quote / Pisc). Visual component bodies keep
 * the original fence source; rendering goes to componentBlock/fenceRenderers, sharing one
 * implementation with ```plot / ```mermaid entries.
 *
 * There are also external TSX components in the user dir (`users/<uid>/doc-design/*.tsx`). External
 * components are no longer stored in localStorage: register / update = create or rewrite an external
 * TSX file, the loader compiles dynamically, and it hot-updates after save. Provided:
 * 1. listDocumentComponents: concise list (for api.design.component.list)
 * 2. getDocumentComponent: full signature (for api.design.component.get / the renderer)
 * 3. register / update / delete: manage external TSX files
 */
import {
  deleteExternalModuleFile,
  externalModuleFileName,
  getExternalModule,
  listExternalModules,
  subscribeExternalModules,
  writeExternalModuleFile,
  type ExternalDocComponentDef,
} from '../externalModules'
import { docComponentTemplate, externalModuleSeed } from '../externalModules/templates'
import { getPluginDocumentComponent } from './pluginComponents'
import { EXTRA_LAYOUT_COMPONENTS } from './registryExtra'
import type { BuiltinVisualKind } from './fenceRenderers'
import { t } from '../../i18n'

export interface ComponentSlotMeta {
  name: string
  description: string
  required?: boolean
}

export interface ComponentAttrMeta {
  name: string
  description: string
  type?: string
  default?: string
}

export interface DocumentComponentDef {
  id: string
  tag: string
  name: string
  description: string
  category: 'callout' | 'layout' | 'formula' | 'timeline' | 'data' | 'quiz' | 'custom'
  source: 'builtin' | 'external' | 'plugin'
  slots?: ComponentSlotMeta[]
  attrs?: ComponentAttrMeta[]
  /**
   * Explicitly declare which fields (property names / slot names / body aliases) have text parseable
   * as Markdown. Undeclared fields are treated as plain text — underscores in titles, LaTeX in
   * formulas are not mistaken for emphasis.
   */
  markdown?: string[]
  /** Explicitly declare which fields render as math formulas (separate from Markdown; `_` in LaTeX is not treated as italic) */
  math?: string[]
  example: string
  /** External component: the React component actually rendered */
  component?: ExternalDocComponentDef['component']
  /** The TSX file holding the external component (relative to the current user dir); built-in components have none */
  file?: string
  /**
   * The original fence type corresponding to a built-in visual component (plot / mermaid / aiqa /
   * videos / quote / pisc). When present, rendering goes to fenceRenderers and the body writes the
   * original fence source directly.
   */
  builtinFence?: BuiltinVisualKind
  /** Body format description for the visual component (tells the agent what to write in the tag body) */
  payload?: string
  createdAt?: number
  updatedAt?: number
}

/** 12 built-in publishing-grade layout recipe components (9 here + 3 from registryExtra.ts) */
export const BUILTIN_DOC_COMPONENTS: DocumentComponentDef[] = [
  {
    id: 'notice',
    tag: 'Notice',
    name: 'Eyebrow callout',
    description: 'Key conclusion / pitfall warning / thinking anchor (warn|seal|ok|sky semantic colors)',
    category: 'callout',
    source: 'builtin',
    markdown: ['title', 'describe'],
    attrs: [
      { name: 'type', description: 'Color tone: warn (pitfall warning) | seal (emphasis/core) | ok (correct/theorem) | sky (note/thinking)', default: 'seal' },
      { name: 'title', description: 'Top eyebrow title (can also be passed via the #title slot)' },
    ],
    slots: [
      { name: 'title', description: 'Eyebrow title to the right of the status dot' },
      { name: 'describe', description: 'Card body copy (supports inline Markdown and LaTeX formulas)' },
    ],
    example: `<Notice type="warn">
  <div #title>Common pitfall · boundary condition</div>
  <div #describe>When the denominator approaches 0, do not substitute directly; cancel the zero factor by factoring first.</div>
</Notice>`,
  },
  {
    id: 'compare',
    tag: 'Compare',
    name: 'Two-column concept contrast',
    description: 'Side-by-side grid contrasting common intuitions with rigorous definitions',
    category: 'layout',
    source: 'builtin',
    markdown: ['left', 'right', 'content'],
    slots: [
      { name: 'left', description: 'Left column card (attrs: title, badge, type; may nest #title / #content)' },
      { name: 'right', description: 'Right column card (attrs: title, badge, type; may nest #title / #content)' },
    ],
    example: `<Compare>
  <div #left title="Common misconception" badge="Common error" type="warn">A point where the derivative equals 0 is not necessarily an extremum.</div>
  <div #right title="Rigorous definition" badge="Correct view" type="ok">A stationary point is only a candidate extremum; check whether the sign changes on either side.</div>
</Compare>`,
  },
  {
    id: 'formula',
    tag: 'Formula',
    name: 'Theorem / core formula anatomy',
    description: 'Large centered formula on top with multi-column breakdown of each term below',
    category: 'formula',
    source: 'builtin',
    markdown: ['item'],
    math: ['expr'],
    attrs: [
      { name: 'title', description: 'Formula or theorem name' },
      { name: 'expr', description: 'Core mathematical expression' },
    ],
    slots: [
      { name: 'title', description: 'Formula name' },
      { name: 'expr', description: 'Core expression' },
      { name: 'item', description: 'Breakdown item (attr name = term name, tone = emphasis color)' },
    ],
    example: `<Formula title="Bayes' theorem" expr="P(A|B) = [ P(B|A) · P(A) ] / P(B)">
  <div #item name="P(A|B) posterior probability" tone="seal">The revised probability of event A after seeing the new evidence B.</div>
  <div #item name="P(B|A) likelihood">The probability of observing B assuming A holds.</div>
  <div #item name="P(A) prior probability">The historical initial judgment of A before seeing the new evidence.</div>
</Formula>`,
  },
  {
    id: 'steps',
    tag: 'Steps',
    name: 'Guided step rail',
    description: 'Vertical derivations, solution SOPs, or evolution stages with numbered circles on a rail',
    category: 'timeline',
    source: 'builtin',
    markdown: ['step'],
    slots: [
      { name: 'step', description: 'Step item (attr title = step title, num = sequence number)' },
    ],
    example: `<Steps>
  <div #step title="Define the system boundary and the studied object">Isolate the object in question and list all sources of force.</div>
  <div #step title="Set up an orthogonal coordinate system and decompose">Place the x-axis along the acceleration direction and project the forces.</div>
  <div #step title="Solve with equilibrium equations or Newton's second law">Write ΣFx = ma and ΣFy = 0 and solve.</div>
</Steps>`,
  },
  {
    id: 'pipeline',
    tag: 'Pipeline',
    name: 'Horizontal mechanism chain',
    description: 'Horizontal mechanism flow or state-machine sequence with arrows between cards',
    category: 'timeline',
    source: 'builtin',
    markdown: ['stage'],
    slots: [
      { name: 'stage', description: 'Stage card (attr label = stage label, title = title, tone = status color)' },
    ],
    example: `<Pipeline>
  <div #stage label="STAGE 01" title="Source input">Character stream read into memory</div>
  <div #stage label="STAGE 02" title="Lexing and parsing" tone="seal">Build the abstract syntax tree (AST)</div>
  <div #stage label="STAGE 03" title="Target code generation" tone="ok">Emit the machine instruction sequence</div>
</Pipeline>`,
  },
  {
    id: 'stat',
    tag: 'Stat',
    name: 'Key metrics / parameter board',
    description: 'Category label on top, large tabular-nums value in the middle, one-line reading at the bottom',
    category: 'data',
    source: 'builtin',
    markdown: ['item'],
    slots: [
      { name: 'item', description: 'Metric card (attr label = category name, value = number, tone = emphasis color)' },
    ],
    example: `<Stat>
  <div #item label="Time complexity (average)" value="O(n log n)" tone="seal">Optimal balance point of divide-and-conquer recursion</div>
  <div #item label="Worst-case degradation" value="O(n²)" tone="warn">The pivot turns out to be an extreme element each time</div>
  <div #item label="In-place space overhead" value="O(log n)" tone="ok">Only the recursion stack depth</div>
</Stat>`,
  },
  {
    id: 'concept',
    tag: 'Concept',
    name: 'Dictionary term card',
    description: 'Term + English equivalent + field tag + one-line essence',
    category: 'callout',
    source: 'builtin',
    markdown: ['describe'],
    slots: [
      { name: 'term', description: 'Concept term name' },
      { name: 'en', description: 'English equivalent or original foreign term' },
      { name: 'tag', description: 'Subject or field badge' },
      { name: 'describe', description: 'Essential definition and core characteristics' },
    ],
    example: `<Concept>
  <div #term>Entropy growth law</div>
  <div #en>Law of Increasing Entropy · ΔS ≥ 0</div>
  <div #tag>Second law of thermodynamics</div>
  <div #describe>In an isolated system, heat always flows spontaneously from hot to cold; the microscopic disorder of the system never decreases spontaneously.</div>
</Concept>`,
  },
  {
    id: 'breakdown',
    tag: 'Breakdown',
    name: 'Segmented composition bar',
    description: 'Share breakdown, time allocation, or memory layout (colored bar with legend below)',
    category: 'data',
    source: 'builtin',
    markdown: [],
    attrs: [
      { name: 'title', description: 'Composition bar title' },
      { name: 'total', description: 'Total label text, e.g. "Total 100%"' },
    ],
    slots: [
      { name: 'item', description: 'Composition item (attr label = category name, value = percentage, tone = color)' },
    ],
    example: `<Breakdown title="Training GPU memory breakdown" total="Total 100%">
  <div #item label="Optimizer state" value="55%" tone="seal"></div>
  <div #item label="Activation cache" value="25%" tone="ok"></div>
  <div #item label="Model weights" value="20%" tone="warn"></div>
</Breakdown>`,
  },
  {
    id: 'quiz',
    tag: 'Quiz',
    name: 'In-class quiz / self-check card',
    description: 'Question on top with expandable reasoning and answer below',
    category: 'quiz',
    source: 'builtin',
    markdown: ['question', 'answer'],
    slots: [
      { name: 'title', description: 'Quiz title (defaults to "Quick check · Concept self-test")' },
      { name: 'question', description: 'Question body' },
      { name: 'answer', description: 'Answer and reasoning revealed on expand' },
    ],
    example: `<Quiz>
  <div #title>Quick check · Concept self-test</div>
  <div #question>If the pendulum bob mass doubles, how does its natural period $T$ change?</div>
  <div #answer>It stays unchanged. The period $T = 2\\pi\\sqrt{L/g}$ depends only on the pendulum length and gravity, not on the bob mass.</div>
</Quiz>`,
  },
  /* ---------- The newer layout components (signatures in registryExtra.ts) ---------- */
  ...EXTRA_LAYOUT_COMPONENTS,
  /* ---------- 6 built-in visual components migrated from the original Markdown fences ---------- */
  {
    id: 'plot',
    tag: 'Plot',
    name: 'Function plot',
    description:
      'Vector plots for functions, parametric curves, polar curves, scatter, vectors, and implicit curves. Body declares axes, curves, and labels with #slots; legacy JSON bodies remain compatible. Use * for multiplication, sqrt(x) for roots; do not wrap expressions in $. Available functions: sin / cos / tan / asin / acos / atan / exp / log / ln / log10 / sqrt / nthRoot / abs / floor / ceil / round / sign / min / max; constants pi, e.',
    category: 'data',
    source: 'builtin',
    builtinFence: 'plot',
    payload:
      'The body holds only #slots: optional #title, #xAxis, #yAxis, multiple #fn / #parametric / #polar / #points / #vector / #implicit, and multiple #annotation. ' +
      'Curve slot bodies hold the expression (parametric curves may also use x/y attrs); do not wrap in a ```plot fence and do not write a whole JSON block. ' +
      'Expressions use function syntax like sin(x), cos(x), sqrt(x); do not write LaTeX (no \\sin, \\frac).',
    attrs: [
      { name: 'title', description: 'Optional; plot title (can also be passed via the #title slot)' },
      { name: 'height', description: 'Optional; plot height in px' },
      { name: 'width', description: 'Optional; plot width in px' },
      { name: 'grid', description: 'Optional; true/false whether to show the grid' },
      { name: 'disableZoom', description: 'Optional; true/false whether to disable zoom' },
      { name: 'xDomain', description: 'Optional; without #xAxis, write the x-axis range directly, e.g. "-5,5"' },
      { name: 'yDomain', description: 'Optional; without #yAxis, write the y-axis range directly, e.g. "-1,10"' },
    ],
    slots: [
      { name: 'title', description: 'Plot title; body holds the title text' },
      { name: 'xAxis', description: 'x axis; attrs: domain="[min,max]" label="x" type="linear|log" invert position' },
      { name: 'yAxis', description: 'y axis; attrs: domain="[min,max]" label="y" type="linear|log" invert position' },
      {
        name: 'fn',
        description:
          'Function curve; body holds the expression (e.g. x^2). attrs: color, range="[a,b]", nSamples, derivative="2*x", derivativeAt="1", graphType',
      },
      {
        name: 'parametric',
        description:
          'Parametric curve; attrs: x="cos(t)" y="sin(t)" (body may also write x=…; y=…), range="[a,b]", color, graphType',
      },
      { name: 'polar', description: 'Polar curve; body holds the r expression, or attrs.r="1+cos(theta)"; attrs: range, color, graphType' },
      { name: 'points', description: 'Scatter; attrs.points="1,1;2,4;3,9" (or body holds the point list), color, graphType' },
      { name: 'vector', description: 'Vector; attrs.vector="1,2" offset="0,0", color, graphType' },
      { name: 'implicit', description: 'Implicit function; body holds the equation (e.g. x^2+y^2=1), or attrs.expr; attrs: color, graphType' },
      { name: 'curve', description: 'Generic curve slot: use attrs.type to pick fn/parametric/polar/points/vector/implicit' },
      { name: 'annotation', description: 'Text annotation on the plot; attrs.x, attrs.y, body holds the annotation text' },
    ],
    example: `<Plot title="Sine curve and tangent" height="360">
  <div #xAxis domain="-6.28,6.28" label="x"></div>
  <div #yAxis domain="-2,2" label="y"></div>
  <div #fn derivative="cos(x)" derivativeAt="0">sin(x)</div>
  <div #annotation x="1.57" y="1">Peak (pi/2, 1)</div>
</Plot>`,
  },
  {
    id: 'chart',
    tag: 'Chart',
    name: 'Chart',
    description: 'Mermaid vector diagrams: flowchart / sequenceDiagram / stateDiagram-v2 / classDiagram / erDiagram / gantt / pie.',
    category: 'data',
    source: 'builtin',
    builtinFence: 'mermaid',
    payload: 'Write the Mermaid source directly in the body; do not wrap in a ```mermaid fence. One diagram: ≤8 nodes; a vertical TD flow has at most 6 stages.',
    example: `<Chart>
flowchart LR
  A[Input] --> B[Process]
  B --> C[Output]
</Chart>`,
  },
  {
    id: 'aiqa',
    tag: 'AIQA',
    name: 'AI Q&A assessment',
    description: 'Inline AI assessment card: fixed opening question plus examiner system prompt; learners follow up in the card.',
    category: 'quiz',
    source: 'builtin',
    builtinFence: 'aiqa',
    payload: 'Write two lines in the body: `- system: examiner role, assessment goal, and guidance strategy`, `- question: the fixed opening question on the first line of the card`.',
    example: `<AIQA>
- system: You are an experienced computer architecture instructor. Assess virtual address translation, TLB hit rate, and page faults in turn; stay within core memory management concepts.
- question: Briefly describe the translation from a virtual address to a physical address.
</AIQA>`,
  },
  {
    id: 'videos',
    tag: 'Videos',
    name: 'Video episode chain',
    description: "Embed a video node's episode range in the document; click an entry to jump to that video chapter.",
    category: 'data',
    source: 'builtin',
    builtinFence: 'videos',
    payload: 'The body holds two lines: the first is the video node UUID ({{uuid}} template allowed); the second is the episode range (e.g. 1-20, 23, 29-30 or all).',
    example: `<Videos>
{{videoNodeUUID}}
1-20, 23, 29-30
</Videos>`,
  },
  {
    id: 'quote',
    tag: 'Quote',
    name: 'Source quote',
    description: 'Quote a line range from a local file with line/column highlighting or notes; prose and quote directives can mix.',
    category: 'callout',
    source: 'builtin',
    builtinFence: 'quote',
    payload:
      'The body holds explanatory prose and quote directives: `@file.path(line range){ mark(r1:c1, r2:c2) / comment(r, note) }`; ' +
      'non-@ lines render as ordinary prose; line numbers are 1-based closed intervals.',
    example: `<Quote>
The key in this code is the state update order:
@E:/demo/index.html(10-34){
  mark(15:5, 16:7)
  comment(22, Read-then-write overwrites the old value)
}
</Quote>`,
  },
  {
    id: 'pisc',
    tag: 'Pisc',
    name: 'Parameterized interactive simulation',
    description: 'Parameterized simulation running restricted JS on a canvas; great for tweaking parameters in physics, algorithms, and math.',
    category: 'data',
    source: 'builtin',
    builtinFence: 'pisc',
    payload:
      'Write JS directly in the body; the function body may use only the injected `card` (640x360 Canvas). window/document/network/local storage are forbidden; ' +
      'no emoji. Use card.addEventListener to listen for pointer/click; return a cleanup function or card.onDestroy.',
    attrs: [
      { name: 'title', description: 'Optional title shown at the top of the card' },
    ],
    example: `<Pisc title="Simple harmonic motion">
const ctx = card.getContext('2d')
let t = 0
function frame() {
  ctx.clearRect(0, 0, card.width, card.height)
  ctx.beginPath()
  ctx.arc(card.width / 2, card.height / 2, 60 + 40 * Math.sin(t), 0, Math.PI * 2)
  ctx.fillStyle = card.isDark ? '#e8e3da' : '#2f2a24'
  ctx.fill()
  t += 0.02
  requestAnimationFrame(frame)
}
frame()
</Pisc>`,
  },
]

/* ---------- External TSX components: dynamically loaded from doc-design/ ---------- */

type Listener = () => void

function notify(): void {
  for (const fn of listeners) {
    try {
      fn()
    } catch {}
  }
}

const listeners = new Set<Listener>()
subscribeExternalModules(notify)

/** Subscribe to recipe component change events (built-in do not change; fired after external file save / delete) */
export function onDocumentComponentsChange(cb: Listener): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

function toDocumentComponent(record: {
  id: string
  file: string
  loadedAt: number
  def: Record<string, unknown>
}): DocumentComponentDef {
  const raw = record.def as unknown as ExternalDocComponentDef
  const category = raw.category as DocumentComponentDef['category'] | undefined
  return {
    id: record.id,
    tag: String(raw.tag ?? record.id),
    name: String(raw.name ?? raw.tag ?? record.id),
    description: String(raw.description ?? t('Externally registered component')),
    category: category && ['callout', 'layout', 'formula', 'timeline', 'data', 'quiz', 'custom'].includes(category)
      ? category
      : 'custom',
    source: 'external',
    slots: (raw.slots ?? []) as ComponentSlotMeta[],
    attrs: (raw.attrs ?? []) as ComponentAttrMeta[],
    ...(Array.isArray(raw.markdown) ? { markdown: raw.markdown.map(String) } : { markdown: ['describe'] }),
    ...(Array.isArray(raw.math) ? { math: raw.math.map(String) } : {}),
    example: String(raw.example ?? `<${String(raw.tag ?? record.id)}>\n  <div #describe>${t('External component content')}</div>\n</${String(raw.tag ?? record.id)}>`),
    component: typeof raw.component === 'function' ? raw.component : undefined,
    file: record.file,
    createdAt: record.loadedAt,
    updatedAt: record.loadedAt,
  }
}

function externalDocumentComponents(): DocumentComponentDef[] {
  return listExternalModules('doc-component').map(toDocumentComponent)
}

/** Query every registered document component (built-in + external TSX) */
export type ListedDocumentComponent = Omit<DocumentComponentDef, 'source'> & {
  source: 'builtin' | 'external'
}

export function listDocumentComponents(opts: {
  source?: 'builtin' | 'external'
  query?: string
} = {}): ListedDocumentComponent[] {
  const custom = externalDocumentComponents()
  let all: DocumentComponentDef[] = []

  if (opts.source === 'builtin') {
    all = [...BUILTIN_DOC_COMPONENTS]
  } else if (opts.source === 'external') {
    all = [...custom]
  } else {
    all = [...BUILTIN_DOC_COMPONENTS, ...custom]
  }

  if (opts.query?.trim()) {
    const q = opts.query.trim().toLowerCase()
    return all.filter(
      (c) =>
        c.id.toLowerCase().includes(q) ||
        c.tag.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q),
    ) as ListedDocumentComponent[]
  }

  return all as ListedDocumentComponent[]
}

/** Tag mapping for legacy spellings / semantic aliases (used to look up signatures and Markdown declarations) */
const DOC_TAG_ALIASES: Record<string, string> = {
  callout: 'notice',
  alert: 'notice',
  tip: 'notice',
  duel: 'compare',
  diff: 'compare',
  split: 'compare',
  anatomy: 'formula',
  theorem: 'formula',
  timeline: 'steps',
  procedure: 'steps',
  sop: 'steps',
  chain: 'pipeline',
  flow: 'pipeline',
  dashboard: 'stat',
  metrics: 'stat',
  indicator: 'stat',
  term: 'concept',
  segments: 'breakdown',
  progress: 'breakdown',
  check: 'quiz',
  question: 'quiz',
  takeaways: 'takeaway',
  keypoints: 'takeaway',
  recap: 'takeaway',
  worked: 'example',
  exercise: 'example',
  glossary: 'terms',
  vocab: 'terms',
}

/** Look up a specific component (by id or tag, case-insensitive); legacy tag aliases supported */
export function getDocumentComponent(idOrTag: string): DocumentComponentDef | undefined {
  if (!idOrTag) return undefined
  const target = idOrTag.trim().toLowerCase()
  const all = listDocumentComponents()
  return (
    all.find((c) => c.id.toLowerCase() === target || c.tag.toLowerCase() === target) ??
    all.find((c) => c.id === DOC_TAG_ALIASES[target]) ??
    getPluginDocumentComponent(idOrTag)
  )
}

export interface RegisterDocumentComponentInput {
  id?: string
  tag: string
  name: string
  description: string
  category?: DocumentComponentDef['category']
  slots?: ComponentSlotMeta[]
  attrs?: ComponentAttrMeta[]
  markdown?: string[]
  math?: string[]
  example?: string
  /** Provide the full TSX source directly (external components take the file as source; if given, the template generated from other fields above is ignored) */
  source?: string
}

/** Register / overwrite an external document component: write doc-design/<kind>--<id>.tsx, then hot-update */
export async function registerDocumentComponent(
  def: RegisterDocumentComponentInput,
): Promise<{ ok: boolean; component?: DocumentComponentDef; file?: string; error?: string }> {
  const tag = def.tag.trim()
  if (!tag) return { ok: false, error: t('Component tag must not be empty') }
  const id = (def.id?.trim() || tag.toLowerCase()).replace(/[^a-zA-Z0-9_-]/g, '_')

  if (BUILTIN_DOC_COMPONENTS.some((b) => b.id === id || b.tag.toLowerCase() === tag.toLowerCase())) {
    return { ok: false, error: t('Cannot overwrite built-in component: {0}', id) }
  }

  const existing = getDocumentComponent(id)
  const merged = {
    id,
    tag,
    name: def.name.trim() || tag,
    description: def.description.trim() || t('Externally registered component'),
    category: def.category || 'custom',
    slots: def.slots ?? existing?.slots,
    attrs: def.attrs || existing?.attrs || [],
    markdown: def.markdown ?? existing?.markdown,
    math: def.math ?? existing?.math,
    example: def.example?.trim() || existing?.example,
  }

  const source = def.source ?? docComponentTemplate(merged)
  const fileName = externalModuleFileName('doc-component', id)
  const written = await writeExternalModuleFile(fileName, source)
  if (!written.ok) return { ok: false, error: written.error, file: written.file }

  const record = listExternalModules('doc-component').find((r) => r.id === id)
  const component = record ? toDocumentComponent(record) : undefined
  return { ok: true, component, file: written.file }
}

export interface UpdateDocumentComponentPatch extends Partial<Omit<DocumentComponentDef, 'id' | 'source' | 'createdAt' | 'file' | 'component'>> {
  /** Replace the external TSX source directly; omitted regenerates the template from metadata (custom components are lost) */
  source?: string
}

/** Update an external document component. The TSX file is the source: a custom component must pass source. */
export async function updateDocumentComponent(
  id: string,
  patch: UpdateDocumentComponentPatch,
): Promise<{ ok: boolean; component?: DocumentComponentDef; file?: string; error?: string }> {
  if (!id) return { ok: false, error: t('Missing component id') }
  if (BUILTIN_DOC_COMPONENTS.some((b) => b.id === id)) {
    return { ok: false, error: t('Built-in components cannot be modified directly') }
  }

  const current = getDocumentComponent(id)
  if (!current || current.source !== 'external') {
    return { ok: false, error: t('External component not found: {0}', id) }
  }
  if (!patch.source && current.component) {
    return { ok: false, error: t('This component uses a React component; pass source (TSX source) directly when updating') }
  }

  const merged = {
    id: current.id,
    tag: patch.tag ?? current.tag,
    name: patch.name ?? current.name,
    description: patch.description ?? current.description,
    category: patch.category ?? current.category,
    slots: patch.slots ?? current.slots ?? [],
    attrs: patch.attrs ?? current.attrs ?? [],
    markdown: patch.markdown ?? current.markdown,
    math: patch.math ?? current.math,
    example: patch.example ?? current.example,
  }
  const source = patch.source ?? docComponentTemplate(merged)
  const fileName = externalModuleFileName('doc-component', current.id)
  const written = await writeExternalModuleFile(fileName, source)
  if (!written.ok) return { ok: false, error: written.error, file: written.file }

  const record = listExternalModules('doc-component').find((r) => r.id === current.id)
  return { ok: true, component: record ? toDocumentComponent(record) : undefined, file: written.file }
}

/** Delete an external document component: remove the corresponding TSX file under doc-design/ */
export async function deleteDocumentComponent(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!id) return { ok: false, error: t('Missing component id') }
  if (BUILTIN_DOC_COMPONENTS.some((b) => b.id === id)) {
    return { ok: false, error: t('Built-in components cannot be deleted') }
  }
  const record = getExternalModule('doc-component', id)
  if (!record) return { ok: false, error: t('External component not found: {0}', id) }
  return deleteExternalModuleFile(record.fileName)
}

/**
 * Create a new external component TSX file with a full template.
 *
 * The settings panel's 'New' no longer opens a form: here a unique id / tag is generated and a
 * runnable TSX template is written; the caller opens it in the in-app file tab to edit after getting
 * the file. The loader hot-updates after the file is saved.
 */
export async function createDocumentComponentFile(): Promise<{
  ok: boolean
  component?: DocumentComponentDef
  file?: string
  error?: string
}> {
  const seed = externalModuleSeed('custom')
  const suffix = seed.replace(/^custom-/, '').replace(/-/g, '').toUpperCase()
  return registerDocumentComponent({
    id: seed,
    tag: `Custom${suffix}`,
    name: t('Untitled document component'),
    description: t('Edit tag / name / description / component directly in this TSX file; hot-reloads on save.'),
  })
}
