/**
 * node.search 的正文抽取：把每种节点的业务字段拍平成可正则匹配的纯文本。
 *
 * 搜索面固定为「标题 + 内容 + tags」，不把整个 data JSON 直接 stringify——
 * 否则 `stem` / `teaching` 这类字段名也会被搜到，用户搜知识点却命中 schema。
 */
import type {
  ClassroomData,
  DocData,
  ExamData,
  FileData,
  NoteData,
  NodeRecord,
  OutlineData,
  ProjectData,
  SuperdocData,
  VideoData,
  WebData,
} from '../../learn/v4/model'

export type NodeSearchField = 'title' | 'content' | 'tags'

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
}

function join(parts: Array<string | undefined>): string {
  return parts.filter((s): s is string => typeof s === 'string' && !!s.trim()).join('\n')
}

export function searchableContent(node: NodeRecord): string {
  switch (node.kind) {
    case 'doc': {
      const data = node.data as DocData
      return join([data.description, data.teaching])
    }
    case 'outline': {
      const data = node.data as OutlineData
      return join([
        data.intro,
        data.guide,
        ...data.children.map((child) => join([child.title, child.summary])),
      ])
    }
    case 'note': {
      const data = node.data as NoteData
      return join([data.content, data.summary])
    }
    case 'superdoc': {
      const data = node.data as SuperdocData
      return stripHtml(data.html)
    }
    case 'exam': {
      const data = node.data as ExamData
      return join(
        data.questions.map((q) =>
          join([q.stem, ...(q.options ?? []).map((o) => o.text), ...(q.answer ?? []), q.rubric, q.image ? stripHtml(q.image) : '']),
        ),
      )
    }
    case 'video': {
      const data = node.data as VideoData
      return join([data.input])
    }
    case 'project': {
      const data = node.data as ProjectData
      return join([data.path])
    }
    case 'file': {
      const data = node.data as FileData
      const ocr = data.ocrCache
        ? Object.values(data.ocrCache.pages)
            .map((page) => join([page.rawOcrText, ...page.lines.map((line) => line.text)]))
            .join('\n')
        : ''
      return join([data.url, data.cachedContent, ocr])
    }
    case 'web': {
      const data = node.data as WebData
      return join([data.url, data.cachedContent])
    }
    case 'classroom': {
      const data = node.data as ClassroomData
      return data.course ? stripHtml(JSON.stringify(data.course)) : ''
    }
    case 'group':
      // 归纳卡只有标题和自己的引用行；引用目标的正文由目标节点自己可搜。
      return ''
  }
}

/** 同一只正则会在多个字段上复用：先清 lastIndex，防止外部带 g 时结果漂。 */
function testRe(re: RegExp, text: string): boolean {
  re.lastIndex = 0
  return re.test(text)
}

/** 命中段前后各留一点上下文，列表里能一眼看出为什么命中 */
export function searchSnippet(content: string, re: RegExp): string | undefined {
  const flat = content.replace(/\s+/g, ' ').trim()
  if (!flat) return undefined
  re.lastIndex = 0
  const hit = flat.match(re)
  if (!hit || hit.index === undefined) return undefined
  const start = Math.max(0, hit.index - 56)
  const end = Math.min(flat.length, hit.index + hit[0].length + 96)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

export function matchNodeFields(node: NodeRecord, re: RegExp): { fields: NodeSearchField[]; snippet?: string } {
  const fields: NodeSearchField[] = []
  if (testRe(re, node.title)) fields.push('title')
  const content = searchableContent(node)
  if (content && testRe(re, content)) fields.push('content')
  if (node.tags?.some((tag) => testRe(re, tag))) fields.push('tags')
  return { fields, ...(fields.includes('content') ? { snippet: searchSnippet(content, re) } : {}) }
}
