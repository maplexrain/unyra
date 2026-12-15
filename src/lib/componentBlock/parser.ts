/**
 * Structured teaching component DSL parser
 *
 * Example syntax parsed:
 * ```component
 * <Notice type="warn">
 *   <div #title>Common pitfall · edge case</div>
 *   <div #describe>When the denominator approaches 0, do not substitute directly</div>
 * </Notice>
 * ```
 */

import type { ComponentNode, ComponentSlotNode } from './types'

interface ParsedTag {
  isClose: boolean
  isSelfClose: boolean
  tagName: string
  attrStr: string
  index: number
  length: number
}

/** Parse the attribute string, extracting plain key-value pairs and #slot markers */
export function parseAttributes(attrStr: string): { attrs: Record<string, string>; slotName?: string } {
  const attrs: Record<string, string> = {}
  let slotName: string | undefined
  if (!attrStr || !attrStr.trim()) return { attrs, slotName }

  /*
   * A single global regex over `#...` no longer works: the color `#a8432f` in an attribute value also
   * matches and overwrites the real slot name (Plot's `#fn color="#a8432f"` was lost this way).
   * Consume in character order: the content after a plain key's `=` is eaten whole, and a # inside
   * quotes is not a slot; only a #name at an attribute boundary counts as a slot.
   */
  let i = 0
  const isNameChar = (ch: string) => /[a-zA-Z0-9_-]/.test(ch)
  while (i < attrStr.length) {
    while (i < attrStr.length && /\s/.test(attrStr[i]!)) i++
    if (i >= attrStr.length) break

    const isSlot = attrStr[i] === '#'
    if (isSlot) i++
    const nameStart = i
    while (i < attrStr.length && isNameChar(attrStr[i]!)) i++
    if (i === nameStart) {
      i++
      continue
    }
    const name = attrStr.slice(nameStart, i)
    let value = 'true'

    // Whitespace allowed around `=`; the value may be double-quoted / single-quoted / a bare token.
    const afterName = i
    while (i < attrStr.length && /\s/.test(attrStr[i]!)) i++
    if (attrStr[i] === '=') {
      i++
      while (i < attrStr.length && /\s/.test(attrStr[i]!)) i++
      const quote = attrStr[i]
      if (quote === '"' || quote === "'") {
        i++
        const valueStart = i
        while (i < attrStr.length && attrStr[i] !== quote) i++
        value = attrStr.slice(valueStart, i)
        if (i < attrStr.length) i++
      } else {
        const valueStart = i
        while (i < attrStr.length && !/\s/.test(attrStr[i]!)) i++
        value = attrStr.slice(valueStart, i) || 'true'
      }
    } else {
      // No `=`: fall back to the name end; following tokens continue parsing as plain attribute/slot.
      i = afterName
    }

    if (isSlot) {
      slotName = name
      attrs[`#${name}`] = value
      attrs[name] = value
    } else {
      attrs[name] = value
    }
  }

  return { attrs, slotName }
}

/** Lexically scan all HTML-like tags */
function scanTags(source: string): ParsedTag[] {
  /*
   * The AI often writes a slot as `<div #question">…</div>` (an extra quote after #slot).
   *
   * Such a form makes the tag regex below treat the quote as the start of an attribute value, closing
   * only at the next quote, so **the whole slot tag is missed**: Quiz keeps only title, question
   * degrades to rawText, answer disappears outright. An orphan quote after the slot name has no legal
   * meaning; strip it before scanning.
   */
  const normalized = source.replace(/<[^>]*>/g, (tag) =>
    // Strip only a quote right after a boundary #slot; the # in a color value "#a8432f" must not be hit
    tag.replace(/(?<![\w"'=])(#[a-zA-Z0-9_-]+)["'](?=\s|\/?>)/g, '$1 '),
  )
  const tags: ParsedTag[] = []
  // Match <tag ...>, </tag>, <tag ... />
  // Attribute part safely matches quoted content
  const tagRegex =
    /<(\/)?([a-zA-Z0-9_-]+)((?:\s+(?:[^>"']|"[^"]*"|'[^']*')*?)?)\s*(\/)?>/g

  let match: RegExpExecArray | null
  while ((match = tagRegex.exec(normalized)) !== null) {
    tags.push({
      isClose: Boolean(match[1]),
      isSelfClose: Boolean(match[4]),
      tagName: match[2]!,
      attrStr: match[3] ?? '',
      index: match.index,
      length: match[0].length,
    })
  }
  return tags
}

interface StackFrame {
  tag: string
  slotName?: string
  attrs: Record<string, string>
  slots: Record<string, ComponentSlotNode[]>
  children: ComponentSlotNode[]
  textParts: string[]
  /** Source start after the open tag: on close, cut out the raw fragment, preserving nested HTML */
  contentStart: number
}

/** Child slots collapsible into attributes within a grouped slot (e.g. #title / #label inside #left) */
const FIELD_SLOT_NAMES = new Set([
  'title',
  'badge',
  'label',
  'value',
  'name',
  'tone',
  'type',
  'num',
  'ratio',
])

/** Body alias within a grouped slot (e.g. #content / #describe inside #left) */
const BODY_SLOT_NAMES = new Set(['content', 'body', 'describe', 'description', 'desc', 'text'])

/** Remove child slots already collapsed into attributes from the grouped slot's raw, leaving the real body */
function stripNamedFields(raw: string, names: string[]): string {
  let out = raw
  for (const name of names) {
    const re = new RegExp(
      `<([a-zA-Z0-9_-]+)\\s+[^>]*#${name}\\b[^>]*>[\\s\\S]*?<\\/\\1>`,
      'gi',
    )
    out = out.replace(re, '')
  }
  return out.trim()
}

/** Fold a frame's nested slots up to the parent slotNode: compatibility layer for a common AI writing style. */
function buildSlotNode(frame: StackFrame, raw: string): ComponentSlotNode {
  const attrs = { ...frame.attrs }
  const namedChildren = Object.entries(frame.slots).filter(([, list]) =>
    list.some((node) => node.explicitSlot),
  )

  // 1) Known-field child slots → parent attribute; explicit attributes take precedence and are not overridden by the nested form.
  for (const [name, list] of namedChildren) {
    if (!FIELD_SLOT_NAMES.has(name) || attrs[name]) continue
    const value = list
      .map((node) => node.content.trim())
      .filter(Boolean)
      .join(' ')
    if (value) attrs[name] = value
  }

  // 2) #content / #body / #describe as body; otherwise keep raw HTML (ul/li/strong, etc.).
  const bodyNodes = namedChildren
    .filter(([name]) => BODY_SLOT_NAMES.has(name))
    .flatMap(([, list]) => list)
  const directText = frame.textParts.join('').trim()
  const bodyText = bodyNodes
    .map((node) => node.content.trim())
    .filter(Boolean)
    .join('\n')
  let content = ''
  if (bodyText) {
    content = [directText, bodyText].filter(Boolean).join('\n')
  } else if (namedChildren.length > 0) {
    // The AI also often writes '#title + a bare ul' without wrapping #content: leave the body after removing the #title tag.
    content = stripNamedFields(
      raw,
      namedChildren.map(([name]) => name),
    )
  } else {
    content = raw.trim()
  }

  return {
    tag: frame.tag,
    slotName: frame.slotName || frame.tag.toLowerCase(),
    attrs,
    content,
    explicitSlot: Boolean(frame.slotName),
  }
}

/**
 * Parse a component block source text into a ComponentNode list
 */
export function parseComponentBlock(source: string): ComponentNode[] {
  const cleanSource = source.trim()
  if (!cleanSource) return []

  const tags = scanTags(cleanSource)
  if (!tags.length) {
    // Plain-text fallback (when no tag wraps it)
    return [
      {
        tag: 'Notice',
        attrs: {},
        slots: {
          describe: [
            {
              tag: 'div',
              slotName: 'describe',
              attrs: {},
              content: cleanSource,
            },
          ],
        },
        children: [],
        rawText: cleanSource,
        rawContent: cleanSource,
      },
    ]
  }

  const roots: ComponentNode[] = []
  const stack: StackFrame[] = []
  let cursor = 0

  for (const tag of tags) {
    // Collect plain text before tags
    if (tag.index > cursor) {
      const text = cleanSource.slice(cursor, tag.index)
      if (stack.length > 0) {
        stack[stack.length - 1]!.textParts.push(text)
      }
    }
    cursor = tag.index + tag.length

    if (tag.isClose) {
      // Close tag: look up the same-named tag toward the stack bottom
      let foundIdx = -1
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i]!.tag.toLowerCase() === tag.tagName.toLowerCase()) {
          foundIdx = i
          break
        }
      }

      if (foundIdx >= 0) {
        // Pop to the matching frame
        while (stack.length > foundIdx) {
          const popped = stack.pop()!
          const raw = cleanSource.slice(popped.contentStart, tag.index)
          const text = popped.textParts.join('')

          if (stack.length === 0) {
            // Top-level component complete
            roots.push({
              tag: popped.tag,
              attrs: popped.attrs,
              slots: popped.slots,
              children: popped.children,
              rawText: text.trim(),
              rawContent: raw,
            })
          } else {
            // Child slot node complete, attach to the parent frame
            const parent = stack[stack.length - 1]!
            const slotName = popped.slotName || (popped.attrs['#'] ? 'default' : popped.tag.toLowerCase())
            const slotNode = buildSlotNode(popped, raw)
            if (!parent.slots[slotName]) {
              parent.slots[slotName] = []
            }
            parent.slots[slotName].push(slotNode)
            parent.children.push(slotNode)
          }
        }
      }
    } else {
      // Open tag or self-closing tag
      const { attrs, slotName } = parseAttributes(tag.attrStr)

      if (tag.isSelfClose) {
        if (stack.length > 0) {
          const parent = stack[stack.length - 1]!
          const sName = slotName || tag.tagName.toLowerCase()
          const slotNode: ComponentSlotNode = {
            tag: tag.tagName,
            slotName: sName,
            attrs,
            content: '',
            explicitSlot: Boolean(slotName),
          }
          if (!parent.slots[sName]) parent.slots[sName] = []
          parent.slots[sName].push(slotNode)
          parent.children.push(slotNode)
        } else {
          // Self-closing top-level component
          roots.push({
            tag: tag.tagName,
            attrs,
            slots: {},
            children: [],
            rawText: '',
            rawContent: '',
          })
        }
      } else {
        // Push onto the stack
        stack.push({
          tag: tag.tagName,
          slotName,
          attrs,
          slots: {},
          children: [],
          textParts: [],
          contentStart: tag.index + tag.length,
        })
      }
    }
  }

  // Wrap up: pop any unclosed frames one by one as fallback
  while (stack.length > 0) {
    const popped = stack.pop()!
    const text = popped.textParts.join('')
    if (stack.length === 0) {
      roots.push({
        tag: popped.tag,
        attrs: popped.attrs,
        slots: popped.slots,
        children: popped.children,
        rawText: text.trim(),
        rawContent: cleanSource.slice(popped.contentStart),
      })
    } else {
      const parent = stack[stack.length - 1]!
      const slotName = popped.slotName || 'default'
      const slotNode = buildSlotNode(popped, cleanSource.slice(popped.contentStart))
      if (!parent.slots[slotName]) parent.slots[slotName] = []
      parent.slots[slotName].push(slotNode)
      parent.children.push(slotNode)
    }
  }

  return roots
}
