/**
 * 教学文档的分片计划：把一整段 renderNote 产出的 HTML 按顶层块切成若干片，
 * 让 MarkdownView 可以先挂第一片、把其余分片在浏览器空闲时补上。
 *
 * 这不是虚拟列表：所有节点最终都会进 DOM，只是不再在页签从 display:none
 * 切回来时一次性排版上万个布局对象。分片只按顶层节点切，表格、代码块、
 * 列表这些结构不会被拆开。
 */

export interface DocChunk {
  /** 这一片的顶层节点，按原文顺序；挂载时直接搬进正文根节点 */
  nodes: Node[]
  /** 估算高度（px），用来在分片尚未挂载时撑住滚动条 */
  estimatedHeight: number
}

/** 第一片按一屏左右切：页签刚切过来时只排这一片，先把画面铺满再补后面 */
const FIRST_CHUNK_HEIGHT = 960
/** 后续分片大一点，减少空闲回调次数；单次仍然远小于整篇 */
const NEXT_CHUNK_HEIGHT = 960
/** 单片的顶层节点上限：极长段落/表格很多时，避免一片就回到解放前 */
const MAX_NODES_PER_CHUNK = 48

/** 一行正文的粗略高度（含 1.8 行高） */
const LINE_HEIGHT = 25

function textHeight(text: string): number {
  const len = text.trim().length
  if (!len) return 0
  return 24 + Math.ceil(len / 52) * LINE_HEIGHT
}

function elementHeight(el: Element): number {
  const tag = el.tagName
  const text = el.textContent ?? ''
  if (/^H[1-6]$/.test(tag)) {
    return tag === 'H1' ? 64 : tag === 'H2' ? 52 : tag === 'H3' ? 44 : 36
  }
  if (tag === 'P') return textHeight(text)
  if (tag === 'PRE') {
    const lines = Math.max(1, (el.textContent ?? '').split('\n').length)
    return 44 + lines * 22
  }
  if (tag === 'TABLE') {
    const rows = el.querySelectorAll('tr').length
    return 44 + Math.max(1, rows) * 34
  }
  if (tag === 'UL' || tag === 'OL') {
    const items = el.querySelectorAll(':scope > li').length
    return 12 + Math.max(1, items) * 28
  }
  if (tag === 'BLOCKQUOTE') return 28 + textHeight(text)
  if (tag === 'HR') return 24
  if (tag === 'IMG' || tag === 'VIDEO' || tag === 'IFRAME' || tag === 'SVG') return 320
  if (tag === 'FIGURE') return 340
  if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
    // 围栏/卡片：高度差异大，按文字量给一个保守估计，避免滚动条严重偏短
    return Math.max(60, 48 + Math.ceil(text.trim().length / 60) * LINE_HEIGHT)
  }
  return Math.max(24, textHeight(text))
}

function estimateNodeHeight(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return textHeight(node.textContent ?? '')
  if (node.nodeType !== Node.ELEMENT_NODE) return 0
  return elementHeight(node as Element)
}

/**
 * 把 HTML 切成按顶层节点分组的分片。
 *
 * 用 `<template>` 解析而不是正则切字符串：必须保证标签闭合、实体与表格结构
 * 原样保留，宁可多花一次解析，也不能把正文切坏。分片节点在挂载前一直留在
 * DocumentFragment 里，不会触发布局。
 */
export function planDocChunks(html: string, doc: Document): DocChunk[] {
  if (!html.trim()) return []
  const template = doc.createElement('template')
  template.innerHTML = html
  const nodes = Array.from(template.content.childNodes)
  if (!nodes.length) return []

  const chunks: DocChunk[] = []
  let current: Node[] = []
  let currentHeight = 0
  let target = FIRST_CHUNK_HEIGHT

  const flush = () => {
    if (!current.length) return
    chunks.push({ nodes: current, estimatedHeight: Math.max(1, Math.round(currentHeight)) })
    current = []
    currentHeight = 0
    target = NEXT_CHUNK_HEIGHT
  }

  for (const node of nodes) {
    const height = estimateNodeHeight(node)
    // 空白文本节点跟着前一片走；有内容时才允许触发换片
    if (current.length && height > 0 && (currentHeight >= target || current.length >= MAX_NODES_PER_CHUNK)) {
      flush()
    }
    current.push(node)
    currentHeight += height
  }
  flush()
  return chunks
}

export function totalEstimatedHeight(chunks: DocChunk[]): number {
  return chunks.reduce((sum, chunk) => sum + chunk.estimatedHeight, 0)
}
