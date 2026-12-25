/**
 * Default TSX templates for external components.
 *
 * When creating a component, write the template to `doc-design/<kind>--<id>.tsx` first;
 * the user/model then edits the file. The template itself is a runnable valid module that
 * hot-updates right after saving. All strings are escaped via JSON.stringify so quotes in
 * tags/names can't break the source.
 *
 * The component class is a real React component: `export default { ..., component: (props)
 * => <...> }`. The renderer compiles TSX dynamically with Sucrase into `jsx/jsxs` calls,
 * then hands them to React. Templates only generate the JSX component; they no longer emit
 * a `template` string and don't accept legacy template parameters.
 */
import type { DocumentComponentDef } from '../componentBlock/registry'
import type { ExternalModuleKind } from './types'
import { t } from '../../i18n'

const q = (value: unknown): string => JSON.stringify(value ?? '')

/** Multi-line examples are persisted as template strings to avoid a long string of `\n` escapes in the generated file */
const multiline = (value: string): string =>
  '`' + value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`'

/** The JSON block is indented one level inside the object so the generated file reads better */
const indentBlock = (value: unknown, spaces = 2): string =>
  JSON.stringify(value ?? null, null, 2).replace(/\n/g, `\n${' '.repeat(spaces)}`)

/**
 * Generate a unique seed for a new external module: timestamp + random tail, usable
 * directly as id / filename, and avoiding repeated 'new' clicks overwriting each other.
 * The prefix keeps alphanumerics and dashes only.
 */
export function externalModuleSeed(prefix = 'new'): string {
  const safePrefix = prefix.trim().replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-') || 'new'
  const stamp = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 6)
  return `${safePrefix}-${stamp}-${rand}`
}

/** Safe filename: keep only alphanumerics and _- to prevent path traversal; a prefix per class avoids name collisions */
export function externalModuleFileName(kind: ExternalModuleKind, id: string): string {
  const safe = (id || 'component')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 60) || 'component'
  const prefix =
    kind === 'doc-component'
      ? 'doc-component'
      : kind === 'classroom-component'
        ? 'classroom-component'
        : kind === 'classroom-animation'
          ? 'classroom-animation'
          : 'classroom-sound'
  return `${prefix}--${safe}.tsx`
}

function header(kind: ExternalModuleKind): string {
  return `/**
 * Unyra external component · ${kind}
 *
 * Saved under users/<uid>/doc-design/; the app loads it dynamically and hot-reloads about 2s after this file is saved.
 * Edit this file only; no app rebuild is needed. Files are .tsx, compiled dynamically as React components.
 *
 * Convention: export default { kind: '${kind}', ... }
 * If saving fails, check the error hint in Settings → Design, or the developer console.
 */`
}

/** Document layout component: generate a plain-JSX React component. */
export function docComponentTemplate(def: {
  id: string
  tag: string
  name: string
  description: string
  category?: string
  slots?: DocumentComponentDef['slots']
  attrs?: DocumentComponentDef['attrs']
  markdown?: string[]
  math?: string[]
  example?: string
}): string {
  const example =
    def.example?.trim() ||
    `<${def.tag}>\n  <div #title>${def.name}</div>\n  <div #describe>${t('Replace this with the content your component should display.')}</div>\n</${def.tag}>`
  const slots = def.slots ?? [
    { name: 'title', description: t('Component title') },
    { name: 'describe', description: t('Component body (supports inline Markdown)') },
  ]

  return `${header('doc-component')}

export default {
  kind: 'doc-component',
  id: ${q(def.id)},
  tag: ${q(def.tag)},
  name: ${q(def.name)},
  description: ${q(def.description)},
  category: ${q(def.category || 'custom')},
  slots: ${indentBlock(slots)},
  attrs: ${indentBlock(def.attrs ?? [])},
  // 只有这里列出的字段会按 Markdown 解析；其余文字保持纯文本。
  markdown: ${indentBlock(def.markdown ?? ['describe'])},
  math: ${indentBlock(def.math ?? [])},
  // example 是文档里的使用示例（DSL 字符串）；组件结构见下面的 component。
  example: ${multiline(example)},

  // React 组件：结构直接用 JSX 写，slots 是围栏内已渲染好的 HTML。
  component: ({ slots = {}, attrs = {} }) => {
    const title = slots.title ?? attrs.title ?? ${q(def.name)}
    const describe = slots.describe ?? attrs.describe ?? ''
    return (
      <div
        style={{
          margin: '20px 0',
          border: '1px solid #d9d3c6',
          borderRadius: 12,
          background: '#fffdf8',
          padding: '18px 20px',
          color: '#2e2a25',
        }}
      >
        <div style={{ font: '600 11px/1.4 ui-monospace, monospace', letterSpacing: '.16em', color: '#9c9284' }}>
          CUSTOM
        </div>
        <div style={{ marginTop: 4, fontSize: 17, fontWeight: 600 }}>{title}</div>
        <div
          style={{ marginTop: 8, fontSize: 14, lineHeight: 1.75 }}
          dangerouslySetInnerHTML={{ __html: describe }}
        />
      </div>
    )
  },
}
`
}

/** Classroom component: generate a React component receiving content / attrs / props. */
export function classroomComponentTemplate(def: {
  tag: string
  name: string
  description: string
  category?: string
  defaultProps?: Record<string, string>
  example?: string
}): string {
  const example =
    def.example?.trim() ||
    `<${def.tag} title="${def.name}">${t('Replace this with the classroom content to display.')}</${def.tag}>`
  const defaultProps = def.defaultProps ?? { title: def.name }

  return `${header('classroom-component')}

export default {
  kind: 'classroom-component',
  tag: ${q(def.tag)},
  name: ${q(def.name)},
  description: ${q(def.description)},
  category: ${q(def.category || 'visual')},
  defaultProps: ${indentBlock(defaultProps)},
  // example 是课堂 DSL 的使用示例；组件结构见下面的 component。
  example: ${multiline(example)},

  // React 组件：结构直接用 JSX 写；content 是标签内的 HTML。
  component: ({ content = '', props = {}, attrs = {} }) => {
    const merged = { ...${JSON.stringify(defaultProps)}, ...props, ...attrs }
    return (
      <div
        style={{
          border: '1px solid #37506a',
          borderRadius: 16,
          background: 'rgba(24,35,49,.78)',
          padding: '20px 24px',
          color: '#e2e8f0',
        }}
      >
        <div style={{ fontSize: 12, letterSpacing: '.08em', color: '#8fb8d8' }}>CUSTOM CLASSROOM</div>
        <h3 style={{ margin: '6px 0 8px', fontSize: 22 }}>{merged.title ?? ${q(def.name)}}</h3>
        <div style={{ fontSize: 15, lineHeight: 1.7 }} dangerouslySetInnerHTML={{ __html: content }} />
      </div>
    )
  },
}
`
}

/** Classroom animation: keyframes handed straight to Anime.js */
export function classroomAnimationTemplate(def: {
  verb: string
  name: string
  description: string
  keyframes?: Record<string, unknown> | Array<Record<string, unknown>>
  duration?: number
  easing?: string
  recommendedSfx?: string
  example?: string
}): string {
  const keyframes = def.keyframes ?? { scale: [0.85, 1], opacity: [0, 1] }
  return `${header('classroom-animation')}

export default {
  kind: 'classroom-animation',
  verb: ${q(def.verb)},
  name: ${q(def.name)},
  description: ${q(def.description)},
  duration: ${Number(def.duration) || 600},
  easing: ${q(def.easing || 'easeOutCubic')},
  recommendedSfx: ${q(def.recommendedSfx || '')},
  example: ${multiline(def.example || `<div class="${def.verb}">${t('Click "Play" to preview this animation')}</div>`)},
  // 直接写 Anime.js 的 keyframes：数值数组 = 起止关键帧
  keyframes: ${indentBlock(keyframes)},
}
`
}

/** Classroom sound: inside play(v, kit) it synthesizes via kit.tone / kit.noise, avoiding any dependency on internal app implementation */
export function classroomSoundTemplate(def: {
  name: string
  label: string
  description: string
  category?: string
  mood?: string
  use?: string
  defaultDuration?: number
  recommended?: boolean
}): string {
  return `${header('classroom-sound')}

export default {
  kind: 'classroom-sound',
  name: ${q(def.name)},
  label: ${q(def.label)},
  description: ${q(def.description)},
  category: ${q(def.category || 'feedback')},
  mood: ${q(def.mood || t('Clean'))},
  use: ${q(def.use || t('Button click / correct feedback'))},
  recommended: ${def.recommended ? 'true' : 'false'},
  defaultDuration: ${Number(def.defaultDuration) || 420},

  /**
   * v is the engine-given voice parameters (ctx / dry / wet / t / vol / dur / onStop).
   * kit.tone({ f, d, peak, type, at, f2, wet }) and kit.noise({ filter, f, d, peak, at, f2,
   * wet }) are already bound to the current voice part and can be called directly; you can
   * also operate v.ctx directly to write arbitrary WebAudio.
   */
  play(v, kit) {
    kit.tone({ f: 660, d: 0.18, peak: 0.12, type: 'sine', f2: 880 })
    kit.tone({ f: 990, d: 0.12, peak: 0.08, type: 'triangle', at: 0.16 })
  },
}
`
}
