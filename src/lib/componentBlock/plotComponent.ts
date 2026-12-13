/**
 * `<Plot>` 的插槽语法 → function-plot JSON。
 *
 * 历史文档把 JSON 直接写在标签体里（`<Plot>{"data":[...]}</Plot>`），新语法改成
 * 和其他教学组件一致：标签体只写 `#插槽`，由这里在进入渲染器前转成旧 JSON。
 * 旧写法继续兼容，避免已写好的文档变砖。
 *
 * 新语法示例：
 * ```component
 * <Plot title="抛物线" height="360">
 *   <div #xAxis domain="-5,5" label="x"></div>
 *   <div #yAxis domain="-1,10" label="y"></div>
 *   <div #fn derivative="2*x" derivativeAt="1">x^2</div>
 * </Plot>
 * ```
 */

import type { ComponentNode, ComponentSlotNode } from './types'

const AXIS_NAMES = ['xAxis', 'xaxis', 'x-axis']
const Y_AXIS_NAMES = ['yAxis', 'yaxis', 'y-axis']
const SERIES_SLOT_NAMES = new Set([
  'fn',
  'function',
  'curve',
  'parametric',
  'polar',
  'points',
  'vector',
  'implicit',
])

function lowerName(name: string): string {
  return name.trim().toLowerCase()
}

/** 按插槽名取所有同名项；兼容大小写和 xAxis / x-axis 两种写法 */
function slotsOf(node: ComponentNode, names: string[]): ComponentSlotNode[] {
  const wanted = new Set(names.map(lowerName))
  const out: ComponentSlotNode[] = []
  for (const [name, items] of Object.entries(node.slots)) {
    if (wanted.has(lowerName(name))) out.push(...items)
  }
  return out
}

function firstSlot(node: ComponentNode, names: string[]): ComponentSlotNode | undefined {
  return slotsOf(node, names)[0]
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 插槽名会把自己写成 attrs[key]='true'；这种占位值不能盖掉正文 */
function attrOrContent(attrs: Record<string, string>, key: string, content: string): string {
  const value = textOf(attrs[key])
  return value && value !== 'true' ? value : content
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  const text = textOf(value)
  if (!text) return undefined
  const n = Number(text)
  return Number.isFinite(n) ? n : undefined
}

function boolOf(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  const text = textOf(value).toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(text)) return true
  if (['0', 'false', 'no', 'off'].includes(text)) return false
  return undefined
}

function numbersIn(value: unknown): number[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => (typeof item === 'number' && Number.isFinite(item) ? [item] : [])).slice(0, 2)
  }
  const text = textOf(value)
  if (!text) return []
  return (text.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [])
    .map(Number)
    .filter((n) => Number.isFinite(n))
}

/** 数值对：支持 `[1,2]`、`1,2`、`1..2`、`1 2` */
function pairOf(value: unknown): [number, number] | undefined {
  if (Array.isArray(value)) {
    const nums = numbersIn(value)
    return nums.length >= 2 ? [nums[0]!, nums[1]!] : undefined
  }
  const text = textOf(value)
  if (!text) return undefined
  try {
    const parsed = JSON.parse(text) as unknown
    if (Array.isArray(parsed)) {
      const nums = numbersIn(parsed)
      return nums.length >= 2 ? [nums[0]!, nums[1]!] : undefined
    }
  } catch {
    // 不是 JSON，继续按数字列表解析
  }
  const nums = numbersIn(text)
  return nums.length >= 2 ? [nums[0]!, nums[1]!] : undefined
}

/** 点列：支持 `[[1,1],[2,4]]`、`1,1;2,4`、`1 1 2 4` */
function pointsOf(value: unknown): [number, number][] {
  if (Array.isArray(value)) {
    const out: [number, number][] = []
    for (const item of value) {
      const pair = pairOf(item)
      if (pair) out.push(pair)
    }
    return out
  }
  const text = textOf(value)
  if (!text) return []
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text) as unknown
      if (Array.isArray(parsed)) {
        const fromJson: [number, number][] = []
        for (const item of parsed) {
          const pair = pairOf(item)
          if (pair) fromJson.push(pair)
        }
        if (fromJson.length) return fromJson
      }
    } catch {
      // 回落按数字流解析
    }
  }
  const nums = numbersIn(text)
  const out: [number, number][] = []
  for (let i = 0; i + 1 < nums.length; i += 2) out.push([nums[i]!, nums[i + 1]!])
  return out
}

/** 从 `x=cos(t); y=sin(t)` 这种正文里抽命名表达式 */
function namedExprs(content: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of content.split(/[;\n]+/)) {
    const match = part.match(/^\s*(x|y|r)\s*=\s*(.+?)\s*$/i)
    if (match) out[match[1]!.toLowerCase()] = match[2]!
  }
  return out
}

function parseDerivative(attrs: Record<string, string>): unknown {
  const raw = textOf(attrs.derivative)
  if (!raw) return undefined
  if (raw.startsWith('{')) {
    try {
      return JSON.parse(raw) as unknown
    } catch {
      // 不是合法对象就按表达式处理
    }
  }
  const x0 = numberOf(attrs.derivativeAt ?? attrs.x0)
  const obj: Record<string, unknown> = { fn: raw }
  if (x0 !== undefined) obj.x0 = x0
  return obj
}

function axisOf(node: ComponentNode, names: string[], fallbackKey: string): Record<string, unknown> | undefined {
  const slot = firstSlot(node, names)
  const attrs = slot?.attrs ?? {}
  const axis: Record<string, unknown> = {}
  const domain = pairOf(attrs.domain ?? slot?.content ?? node.attrs[fallbackKey])
  if (domain) axis.domain = domain
  const label = textOf(attrs.label)
  if (label) axis.label = label
  const type = textOf(attrs.type)
  if (type) axis.type = type
  const invert = boolOf(attrs.invert)
  if (invert !== undefined) axis.invert = invert
  const position = numberOf(attrs.position)
  if (position !== undefined) axis.position = position
  return Object.keys(axis).length ? axis : undefined
}

function commonSeriesAttrs(attrs: Record<string, string>, item: Record<string, unknown>): void {
  const color = textOf(attrs.color)
  if (color) item.color = color
  const graphType = textOf(attrs.graphType)
  if (graphType) item.graphType = graphType
  const range = pairOf(attrs.range)
  if (range) item.range = range
  const nSamples = numberOf(attrs.nSamples)
  if (nSamples !== undefined) item.nSamples = nSamples
  const closed = boolOf(attrs.closed)
  if (closed !== undefined) item.closed = closed
  const skipTip = boolOf(attrs.skipTip)
  if (skipTip !== undefined) item.skipTip = skipTip
}

function seriesOf(slot: ComponentSlotNode, fallbackType: string): Record<string, unknown> | undefined {
  const attrs = slot.attrs
  const content = textOf(slot.content)
  const type = (textOf(attrs.type) || fallbackType).toLowerCase()
  const item: Record<string, unknown> = {}

  if (type === 'fn' || type === 'function') {
    // 注意 attrs.fn 可能是 `#fn` 插槽自身留下的 "true"，正文优先。
    const fn = content || textOf(attrs.expr) || (textOf(attrs.fn) === 'true' ? '' : textOf(attrs.fn))
    if (!fn) return undefined
    item.fn = fn
    const derivative = parseDerivative(attrs)
    if (derivative !== undefined) item.derivative = derivative
  } else if (type === 'parametric') {
    const named = namedExprs(content)
    const x = attrOrContent(attrs, 'x', named.x ?? '')
    const y = attrOrContent(attrs, 'y', named.y ?? '')
    if (!x || !y) return undefined
    item.x = x
    item.y = y
    item.fnType = 'parametric'
    if (!textOf(attrs.graphType)) item.graphType = 'polyline'
  } else if (type === 'polar') {
    const named = namedExprs(content)
    const r = attrOrContent(attrs, 'r', named.r ?? content.replace(/^\s*r\s*=\s*/i, ''))
    if (!r) return undefined
    item.r = r
    item.fnType = 'polar'
    if (!textOf(attrs.graphType)) item.graphType = 'polyline'
  } else if (type === 'points') {
    const points = pointsOf(attrOrContent(attrs, 'points', content))
    if (!points.length) return undefined
    item.points = points
    item.fnType = 'points'
    if (!textOf(attrs.graphType)) item.graphType = 'scatter'
  } else if (type === 'vector') {
    const vector = pairOf(attrOrContent(attrs, 'vector', content))
    if (!vector) return undefined
    item.vector = vector
    item.fnType = 'vector'
    if (!textOf(attrs.graphType)) item.graphType = 'polyline'
    const offset = pairOf(attrs.offset)
    if (offset) item.offset = offset
  } else if (type === 'implicit') {
    const fn = content || textOf(attrs.expr) || (textOf(attrs.fn) === 'true' ? '' : textOf(attrs.fn))
    if (!fn) return undefined
    item.fn = fn
    item.fnType = 'implicit'
    if (!textOf(attrs.graphType)) item.graphType = 'interval'
  } else {
    return undefined
  }

  commonSeriesAttrs(attrs, item)
  return item
}

function annotationOf(slot: ComponentSlotNode): Record<string, unknown> | undefined {
  const text = textOf(slot.content)
  if (!text) return undefined
  const item: Record<string, unknown> = { text }
  const x = numberOf(slot.attrs.x)
  const y = numberOf(slot.attrs.y)
  if (x !== undefined) item.x = x
  if (y !== undefined) item.y = y
  return item
}

function isPlotSlot(name: string): boolean {
  const lower = lowerName(name)
  return (
    lower === 'title' ||
    lower === 'annotation' ||
    AXIS_NAMES.some((n) => lowerName(n) === lower) ||
    Y_AXIS_NAMES.some((n) => lowerName(n) === lower) ||
    SERIES_SLOT_NAMES.has(lower)
  )
}

/**
 * 把 `<Plot>` 节点转成 function-plot 的 JSON 字符串。
 *
 * 没有新插槽时原样返回标签体（历史 JSON 写法）；有插槽时只输出识别到的配置。
 */
export function plotComponentToJson(node: ComponentNode): string {
  const hasSlots = Object.keys(node.slots).some(isPlotSlot)
  if (!hasSlots) {
    // 没有新插槽就完全保持旧路径：JSON 原样交给 plotBlock；空内容交给它报「内容为空」。
    return (node.attrs.data ?? node.attrs.source ?? node.rawContent ?? node.rawText ?? '').trim()
  }

  const out: Record<string, unknown> = {}
  const title = textOf(node.attrs.title) || textOf(firstSlot(node, ['title'])?.content)
  if (title) out.title = title
  const height = numberOf(node.attrs.height)
  if (height !== undefined) out.height = height
  const width = numberOf(node.attrs.width)
  if (width !== undefined) out.width = width
  const grid = boolOf(node.attrs.grid)
  if (grid !== undefined) out.grid = grid
  const disableZoom = boolOf(node.attrs.disableZoom)
  if (disableZoom !== undefined) out.disableZoom = disableZoom

  const xAxis = axisOf(node, AXIS_NAMES, 'xDomain')
  if (xAxis) out.xAxis = xAxis
  const yAxis = axisOf(node, Y_AXIS_NAMES, 'yDomain')
  if (yAxis) out.yAxis = yAxis

  const data: Record<string, unknown>[] = []
  for (const [name, items] of Object.entries(node.slots)) {
    const lower = lowerName(name)
    if (!SERIES_SLOT_NAMES.has(lower)) continue
    for (const item of items) {
      const fallback = lower === 'curve' ? textOf(item.attrs.type) || 'fn' : lower
      const series = seriesOf(item, fallback)
      if (series) data.push(series)
    }
  }
  if (data.length) out.data = data

  const annotations = slotsOf(node, ['annotation'])
    .map(annotationOf)
    .filter((item): item is Record<string, unknown> => Boolean(item))
  if (annotations.length) out.annotations = annotations

  return JSON.stringify(out)
}
