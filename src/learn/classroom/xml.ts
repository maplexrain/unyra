/**
 * XML storage format (`.lesson.xml`) for the classroom, plus its parser / serializer.
 *
 * Why not JSON: the classroom body is "one HTML scene + a time-ordered action sequence"; in
 * JSON the HTML is escaped onto one line, and hand-editing a scene means hunting through a
 * screen of backslashes. XML keeps the stage in CDATA, one action per tag line:
 *
 * ```xml
 * <lesson version="1" id="course_…" title="Limit definition">
 *   <scene id="s1" title="Opening" sfx="whoosh">
 *     <board><![CDATA[<div id="stage">…</div>]]></board>
 *     <actions>
 *       <speak>Today let's look at a counterintuitive limit</speak>
 *       <visual verb="appear" target="stage"/>
 *       <wait duration="600"/>
 *     </actions>
 *   </scene>
 * </lesson>
 * ```
 *
 * Conventions:
 * - Root tag `lesson` (`unyra-lesson` / `classroom` also accepted, for hand-writing);
 * - Each `<scene>` requires `id` / `title`, `sfx` optional;
 * - Stage is the CDATA / text inside `<board>` (aliases `<html>` / `<stage>`);
 * - Actions allow only `speak` / `visual` / `wait` / legacy `checkpoint`;
 * - Common `visual` parameters are written as attributes
 *   (verb/target/duration/x/y/scale/color/...),
 *   arbitrary text parameters go in `<param name="text"><![CDATA[…]]></param>`;
 * - The parser only does XML → `LessonCourse`; business validation stays with
 *   `auditCourse`.
 */

import type {
  CheckpointAction,
  LessonAction,
  LessonCourse,
  LessonScene,
  VisualParams,
  VisualVerb,
} from './types'

export const LESSON_XML_VERSION = 1
export const LESSON_XML_EXT = '.lesson.xml'
export const LESSON_XML_ROOT = 'lesson'

export interface LessonXmlParseOk {
  ok: true
  course: LessonCourse
  warnings: string[]
}

export interface LessonXmlParseError {
  ok: false
  error: string
  warnings: string[]
}

export type LessonXmlParseResult = LessonXmlParseOk | LessonXmlParseError

const NUMERIC_PARAMS = new Set(['duration', 'x', 'y', 'scale', 'end', 'start'])
const STRING_PARAMS = new Set(['color', 'text', 'animation', 'prefix', 'suffix', 'sfx'])

interface XmlNode {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  /** Plain text + CDATA; the classroom only reads text of board / speak / param, node child order need not be preserved */
  text: string
}

function decodeXmlEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, code: string) => {
    const k = code.toLowerCase()
    if (k === 'lt') return '<'
    if (k === 'gt') return '>'
    if (k === 'amp') return '&'
    if (k === 'quot') return '"'
    if (k === 'apos') return "'"
    if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16) || 0)
    if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10) || 0)
    return m
  })
}

function childrenNamed(parent: XmlNode, names: string[]): XmlNode[] {
  const wanted = new Set(names.map((n) => n.toLowerCase()))
  return parent.children.filter((el) => wanted.has(el.name))
}

function firstChildNamed(parent: XmlNode, names: string[]): XmlNode | null {
  return childrenNamed(parent, names)[0] ?? null
}

function attr(el: XmlNode, name: string): string {
  return (el.attrs[name] ?? el.attrs[name.toLowerCase()] ?? '').trim()
}

function childText(parent: XmlNode, names: string[]): string {
  const child = firstChildNamed(parent, names)
  return child ? child.text : ''
}

function parseBool(raw: string, fallback: boolean): boolean {
  if (raw === 'true' || raw === '1') return true
  if (raw === 'false' || raw === '0') return false
  return fallback
}

function parseNumber(raw: string): number | undefined {
  if (!raw.trim()) return undefined
  const n = Number(raw)
  return Number.isFinite(n) ? n : undefined
}

/** `<visual>` attributes and `<param>` child tags all go into the same params; numbers convert to number per contract */
function paramsOf(el: XmlNode, warnings: string[], where: string): VisualParams | undefined {
  const out: VisualParams = {}
  let touched = false
  for (const [name, raw] of Object.entries(el.attrs)) {
    if (name === 'verb' || name === 'target' || name === 'blocking') continue
    if (NUMERIC_PARAMS.has(name)) {
      const n = parseNumber(raw)
      if (n === undefined) warnings.push(`${where} parameter "${name}" is not a number; ignored`)
      else {
        ;(out as Record<string, unknown>)[name] = n
        touched = true
      }
    } else if (STRING_PARAMS.has(name)) {
      ;(out as Record<string, unknown>)[name] = raw
      touched = true
    } else {
      warnings.push(`${where} has unknown parameter "${name}"; ignored`)
    }
  }
  for (const child of childrenNamed(el, ['param'])) {
    const name = attr(child, 'name')
    if (!name) {
      warnings.push(`${where} has a <param> without a name; ignored`)
      continue
    }
    const raw = child.text
    if (NUMERIC_PARAMS.has(name)) {
      const n = parseNumber(raw)
      if (n === undefined) {
        warnings.push(`${where} <param name="${name}"> is not a number; ignored`)
        continue
      }
      ;(out as Record<string, unknown>)[name] = n
    } else if (STRING_PARAMS.has(name)) {
      ;(out as Record<string, unknown>)[name] = raw
    } else {
      warnings.push(`${where} has unknown parameter "${name}"; ignored`)
      continue
    }
    touched = true
  }
  return touched ? out : undefined
}

function parseAction(el: XmlNode, warnings: string[], where: string): LessonAction | null {
  const tag = el.name
  if (tag === 'speak') {
    const text = el.text.trim()
    const subtitle = attr(el, 'subtitle')
    const blockingRaw = attr(el, 'blocking')
    return {
      type: 'speak',
      text,
      ...(subtitle ? { subtitle } : {}),
      ...(blockingRaw ? { blocking: parseBool(blockingRaw, true) } : {}),
    }
  }
  if (tag === 'visual') {
    const verb = attr(el, 'verb')
    const target = attr(el, 'target').replace(/^#/, '')
    if (!verb) warnings.push(`${where} <visual> is missing verb; skipped`)
    if (!target) warnings.push(`${where} <visual> is missing target; skipped`)
    if (!verb || !target) return null
    const params = paramsOf(el, warnings, where)
    const blockingRaw = attr(el, 'blocking')
    return {
      type: 'visual',
      verb: verb as VisualVerb,
      target,
      ...(params ? { params } : {}),
      ...(blockingRaw ? { blocking: parseBool(blockingRaw, false) } : {}),
    }
  }
  if (tag === 'wait') {
    const raw = attr(el, 'duration')
    const duration = parseNumber(raw)
    if (duration === undefined) {
      warnings.push(`${where} <wait> duration is not a number; skipped`)
      return null
    }
    return { type: 'wait', duration, blocking: true }
  }
  if (tag === 'checkpoint') {
    const title = attr(el, 'title')
    const sfx = attr(el, 'sfx')
    return {
      type: 'checkpoint',
      ...(title ? { title } : {}),
      ...(sfx ? { sfx } : {}),
      blocking: true,
    }
  }
  warnings.push(`${where} has unknown action <${tag}>; ignored`)
  return null
}

/**
 * A deliberately small XML reader: the classroom format only uses tags / attributes /
 * text / CDATA, but it must run in the Electron renderer, the test Node env, and the agent
 * sandbox, so it does not depend on DOMParser. Unclosed tags, multiple root elements, and
 * text outside the root all raise an explicit error.
 */
function parseXmlTree(text: string): { root: XmlNode | null; error?: string } {
  const stack: XmlNode[] = []
  let root: XmlNode | null = null
  let i = 0

  const pushText = (raw: string) => {
    if (!stack.length) {
      if (raw.trim()) throw new Error('Text before the root element')
      return
    }
    stack[stack.length - 1].text += decodeXmlEntities(raw)
  }

  const findTagEnd = (start: number): number => {
    let quote: string | null = null
    for (let j = start; j < text.length; j++) {
      const ch = text[j]
      if (quote) {
        if (ch === quote) quote = null
        continue
      }
      if (ch === '"' || ch === "'") quote = ch
      else if (ch === '>') return j
    }
    return -1
  }

  try {
    while (i < text.length) {
      if (text[i] !== '<') {
        const next = text.indexOf('<', i)
        const end = next < 0 ? text.length : next
        pushText(text.slice(i, end))
        i = end
        continue
      }
      if (text.startsWith('<![CDATA[', i)) {
        const end = text.indexOf(']]>', i + 9)
        if (end < 0) return { root, error: 'Unclosed CDATA' }
        if (!stack.length) return { root, error: 'CDATA before the root element' }
        stack[stack.length - 1].text += text.slice(i + 9, end)
        i = end + 3
        continue
      }
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i + 4)
        if (end < 0) return { root, error: 'Unclosed comment' }
        i = end + 3
        continue
      }
      if (text.startsWith('<?', i)) {
        const end = text.indexOf('?>', i + 2)
        if (end < 0) return { root, error: 'Unclosed processing instruction' }
        i = end + 2
        continue
      }
      if (text.startsWith('<!', i)) {
        const end = text.indexOf('>', i + 2)
        if (end < 0) return { root, error: 'Unclosed declaration' }
        i = end + 1
        continue
      }

      const tagEnd = findTagEnd(i + 1)
      if (tagEnd < 0) return { root, error: 'Unclosed tag' }
      const rawTag = text.slice(i, tagEnd + 1)
      i = tagEnd + 1

      const isClose = rawTag.startsWith('</')
      const body = rawTag.slice(isClose ? 2 : 1, -1).trim()
      const nameMatch = /^([A-Za-z_][\w:.-]*)/.exec(body)
      if (!nameMatch) return { root, error: `Unrecognized tag: ${rawTag.slice(0, 40)}` }
      const name = nameMatch[1].toLowerCase()
      const rest = body.slice(nameMatch[0].length)
      const selfClosing = /\/\s*$/.test(body)

      if (isClose) {
        if (!stack.length) return { root, error: `Stray closing tag </${name}>` }
        const open = stack.pop()!
        if (open.name !== name) {
          return { root, error: `Mismatched tag: <${open.name}> closed by </${name}>` }
        }
        continue
      }

      const attrs: Record<string, string> = {}
      const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
      let m: RegExpExecArray | null
      while ((m = attrRe.exec(rest))) {
        attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '')
      }

      const node: XmlNode = { name, attrs, children: [], text: '' }
      if (stack.length) stack[stack.length - 1].children.push(node)
      else if (!root) root = node
      else return { root, error: 'XML may have only one root element' }

      if (!selfClosing) stack.push(node)
    }

    if (stack.length) return { root, error: `Tag <${stack[stack.length - 1].name}> is unclosed` }
    if (!root) return { root: null, error: 'XML has no root element' }
    return { root }
  } catch (err) {
    return { root, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Parse a classroom XML. Only structural conversion; it does not judge the verb whitelist
 * / target existence / data-hidden deadlock — those are `auditCourse`'s job.
 */
export function parseLessonXml(raw: string): LessonXmlParseResult {
  const warnings: string[] = []
  const text = raw.replace(/^\uFEFF/, '').trim()
  if (!text) return { ok: false, error: 'The classroom XML is empty', warnings }

  const parsedTree = parseXmlTree(text)
  if (parsedTree.error || !parsedTree.root) {
    return {
      ok: false,
      error: `XML parse error: ${parsedTree.error ?? 'Unparseable'}`,
      warnings,
    }
  }
  const root = parsedTree.root
  if (root.name !== 'lesson' && root.name !== 'unyra-lesson' && root.name !== 'classroom') {
    return {
      ok: false,
      error: `The root tag must be <lesson> (got <${root.name || 'empty'}>)`,
      warnings,
    }
  }
  const version = attr(root, 'version')
  if (version && version !== String(LESSON_XML_VERSION)) {
    warnings.push(`Classroom XML version is ${version}; the current parser only recognizes version="${LESSON_XML_VERSION}", reading in compatibility mode`)
  }

  const sceneParent = childrenNamed(root, ['scene']).length ? root : firstChildNamed(root, ['scenes'])
  const sceneEls = sceneParent ? childrenNamed(sceneParent, ['scene']) : []
  if (!sceneParent) warnings.push('No <scene> found')
  if (sceneEls.length === 0) warnings.push('The classroom has no scenes yet')

  const scenes: LessonScene[] = []
  const seenIds = new Set<string>()
  sceneEls.forEach((sceneEl, index) => {
    let id = attr(sceneEl, 'id')
    if (!id) {
      id = `scene_${index + 1}`
      warnings.push(`Scene ${index + 1} has no id; using ${id} temporarily`)
    }
    if (seenIds.has(id)) {
      const next = `${id}_${index + 1}`
      warnings.push(`Scene id "${id}" is duplicated; renamed to "${next}"`)
      id = next
    }
    seenIds.add(id)

    const title = attr(sceneEl, 'title') || childText(sceneEl, ['title']) || `Scene ${index + 1}`
    const sfx = attr(sceneEl, 'sfx')
    const board = firstChildNamed(sceneEl, ['board', 'html', 'stage'])
    const html = board ? board.text : ''
    if (!board) warnings.push(`Scene "${title}" has no <board> stage`)
    else if (!html.trim()) warnings.push(`Scene "${title}" <board> is empty`)

    const actionsParent = firstChildNamed(sceneEl, ['actions']) ?? sceneEl
    const actionEls = actionsParent.children.filter((el) =>
      ['speak', 'visual', 'wait', 'checkpoint'].includes(el.name),
    )
    const actions: LessonAction[] = []
    actionEls.forEach((actionEl, ai) => {
      const action = parseAction(actionEl, warnings, `Scene "${title}" action ${ai + 1}`)
      if (action) actions.push(action)
    })

    scenes.push({
      id,
      title,
      html,
      ...(sfx ? { sfx } : {}),
      actions,
    })
  })

  const courseId = attr(root, 'id') || childText(root, ['id']) || `course_${Date.now()}`
  const title = attr(root, 'title') || childText(root, ['title']) || 'Classroom'
  const description = attr(root, 'description') || childText(root, ['description'])

  return {
    ok: true,
    course: {
      courseId,
      title,
      ...(description ? { description } : {}),
      scenes,
    },
    warnings,
  }
}

/* ---------- Serialization ---------- */

function escapeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeXmlAttr(value: string): string {
  return escapeXmlText(value).replace(/"/g, '&quot;').replace(/\r?\n/g, '&#10;')
}

function cdata(value: string): string {
  return `<![CDATA[${value.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`
}

function attrText(name: string, value: string | number | undefined): string {
  if (value === undefined || value === '') return ''
  return ` ${name}="${escapeXmlAttr(String(value))}"`
}

function serializeParams(params: VisualParams | undefined): { attrs: string; children: string } {
  if (!params) return { attrs: '', children: '' }
  let attrs = ''
  let children = ''
  const entries = Object.entries(params as Record<string, unknown>)
  for (const [key, value] of entries) {
    if (value === undefined || value === null || value === '') continue
    if (NUMERIC_PARAMS.has(key) && typeof value === 'number') attrs += attrText(key, value)
  }
  for (const [key, value] of entries) {
    if (value === undefined || value === null || value === '') continue
    if (NUMERIC_PARAMS.has(key)) continue
    if (key === 'text') continue
    attrs += attrText(key, String(value))
  }
  if (typeof params.text === 'string' && params.text !== '') {
    children += `\n          <param name="text">${cdata(params.text)}</param>`
  }
  return { attrs, children }
}

function serializeAction(action: LessonAction, indent: string): string {
  if (action.type === 'speak') {
    const blocking =
      action.blocking === false
        ? ' blocking="false"'
        : action.blocking === true
          ? ' blocking="true"'
          : ''
    const subtitle = action.subtitle ? ` subtitle="${escapeXmlAttr(action.subtitle)}"` : ''
    return `${indent}<speak${subtitle}${blocking}>${cdata(action.text)}</speak>`
  }
  if (action.type === 'visual') {
    const blocking = action.blocking === true ? ' blocking="true"' : ''
    const params = serializeParams(action.params)
    const open = `${indent}<visual verb="${escapeXmlAttr(action.verb)}" target="${escapeXmlAttr(action.target)}"${blocking}${params.attrs}`
    if (!params.children) return `${open}/>`
    return `${open}>${params.children}\n${indent}</visual>`
  }
  if (action.type === 'wait') {
    return `${indent}<wait duration="${action.duration}"/>`
  }
  const checkpoint = action as CheckpointAction
  return `${indent}<checkpoint${attrText('title', checkpoint.title)}${attrText('sfx', checkpoint.sfx)}/>`
}

/** Serialize to stable, hand-editable XML; the same course always yields the same text */
export function serializeLessonXml(course: LessonCourse): string {
  const lines: string[] = []
  lines.push('<?xml version="1.0" encoding="UTF-8"?>')
  lines.push(
    `<lesson version="${LESSON_XML_VERSION}" id="${escapeXmlAttr(course.courseId)}" title="${escapeXmlAttr(course.title)}"${attrText('description', course.description)}>`,
  )
  for (const scene of course.scenes) {
    lines.push(`  <scene id="${escapeXmlAttr(scene.id)}" title="${escapeXmlAttr(scene.title)}"${attrText('sfx', scene.sfx)}>`)
    lines.push(`    <board>${cdata(scene.html)}</board>`)
    if (scene.actions.length) {
      lines.push('    <actions>')
      for (const action of scene.actions) lines.push(serializeAction(action, '      '))
      lines.push('    </actions>')
    }
    lines.push('  </scene>')
  }
  lines.push('</lesson>')
  return lines.join('\n') + '\n'
}

/** Legal XML shell for an empty classroom: fallback for "new classroom file" and empty-course migration */
export function emptyLessonXml(title = 'Classroom'): string {
  return serializeLessonXml({
    courseId: `course_${Date.now()}`,
    title,
    description: '',
    scenes: [],
  })
}
