/**
 * 结构化教学组件 DSL 解析器
 *
 * 解析语法示例：
 * ```component
 * <Notice type="warn">
 *   <div #title>易错陷阱 · 边界条件</div>
 *   <div #describe>当分母趋近于 0 时，不能直接代入求值</div>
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

/** 解析属性字符串，提取普通键值对与 #slot 标识 */
export function parseAttributes(attrStr: string): { attrs: Record<string, string>; slotName?: string } {
  const attrs: Record<string, string> = {}
  let slotName: string | undefined
  if (!attrStr || !attrStr.trim()) return { attrs, slotName }

  /*
   * 不能再用一条全局正则扫 `#...`：属性值里的颜色 `#a8432f` 也会命中，
   * 把真正的插槽名覆盖掉（Plot 的 `#fn color="#a8432f"` 就是这么丢的）。
   * 这里按字符顺序消费：普通 key 的等号后内容整体吃掉，引号里的 # 不再当插槽；
   * 只有位于属性边界上的 #name 才是插槽。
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

    // 等号两侧允许空白；值可为双引号 / 单引号 / 裸 token。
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
      // 没有等号：回退到名字末尾，后续 token 继续按普通属性/插槽解析。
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

/** 词法扫描所有 HTML-like 标签 */
function scanTags(source: string): ParsedTag[] {
  /*
   * AI 常把插槽写成 `<div #question">…</div>`（#slot 后多一个引号）。
   *
   * 这种写法会让下面的标签正则把引号当成属性值的开头，直到下一个引号才闭合，
   * 结果是**整段插槽标签都扫不到**：Quiz 只剩 title，question 退化成 rawText，
   * answer 直接消失。插槽名后的孤立引号没有任何合法含义，这里先抹掉再扫。
   */
  const normalized = source.replace(/<[^>]*>/g, (tag) =>
    // 只抹「属性边界上的 #slot 后紧跟引号」；颜色值 "#a8432f" 里的 # 不能被误伤
    tag.replace(/(?<![\w"'=])(#[a-zA-Z0-9_-]+)["'](?=\s|\/?>)/g, '$1 '),
  )
  const tags: ParsedTag[] = []
  // 匹配 <tag ...>, </tag>, <tag ... />
  // 属性部分安全匹配引号包裹的内容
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
  /** 开标签结束后的源文起点：闭合时切出 raw 片段，保留嵌套 HTML */
  contentStart: number
}

/** 分组插槽里可折叠成属性的子插槽（如 #left 里的 #title / #label） */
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

/** 分组插槽里的正文别名（如 #left 里的 #content / #describe） */
const BODY_SLOT_NAMES = new Set(['content', 'body', 'describe', 'description', 'desc', 'text'])

/** 从分组插槽的 raw 中移除已折叠成属性的子插槽，留下真正的正文 */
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

/** 把一帧的嵌套插槽折叠到父级 slotNode：这是 AI 常用写法的兼容层。 */
function buildSlotNode(frame: StackFrame, raw: string): ComponentSlotNode {
  const attrs = { ...frame.attrs }
  const namedChildren = Object.entries(frame.slots).filter(([, list]) =>
    list.some((node) => node.explicitSlot),
  )

  // 1) 已知字段子插槽 -> 父级属性；显式属性优先，不被嵌套写法覆盖。
  for (const [name, list] of namedChildren) {
    if (!FIELD_SLOT_NAMES.has(name) || attrs[name]) continue
    const value = list
      .map((node) => node.content.trim())
      .filter(Boolean)
      .join(' ')
    if (value) attrs[name] = value
  }

  // 2) #content / #body / #describe 作为正文；否则保留 raw HTML（ul/li/strong 等）。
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
    // AI 也常写「#title + 直接一个 ul」而不包 #content：移除 #title 标签后留正文。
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
 * 解析 component 块源文本为 ComponentNode 列表
 */
export function parseComponentBlock(source: string): ComponentNode[] {
  const cleanSource = source.trim()
  if (!cleanSource) return []

  const tags = scanTags(cleanSource)
  if (!tags.length) {
    // 纯文本兜底（无任何标签包裹时）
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
    // 收集标签前的纯文本
    if (tag.index > cursor) {
      const text = cleanSource.slice(cursor, tag.index)
      if (stack.length > 0) {
        stack[stack.length - 1]!.textParts.push(text)
      }
    }
    cursor = tag.index + tag.length

    if (tag.isClose) {
      // 闭合标签：向栈底查找同名标签
      let foundIdx = -1
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i]!.tag.toLowerCase() === tag.tagName.toLowerCase()) {
          foundIdx = i
          break
        }
      }

      if (foundIdx >= 0) {
        // 出栈至匹配帧
        while (stack.length > foundIdx) {
          const popped = stack.pop()!
          const raw = cleanSource.slice(popped.contentStart, tag.index)
          const text = popped.textParts.join('')

          if (stack.length === 0) {
            // 顶层组件完成
            roots.push({
              tag: popped.tag,
              attrs: popped.attrs,
              slots: popped.slots,
              children: popped.children,
              rawText: text.trim(),
              rawContent: raw,
            })
          } else {
            // 子插槽节点完成，挂载到父帧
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
      // 开始标签或自闭合标签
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
          // 自闭合顶层组件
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
        // 入栈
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

  // 收尾：若存在未闭合的帧，逐一出栈兜底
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
