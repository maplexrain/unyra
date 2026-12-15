/**
 * Body extraction for node.search: flatten each node type's business fields into plain text that
 * a regex can match.
 *
 * The search surface is fixed to "title + content + tags"; the whole data JSON is not
 * stringified directly — otherwise field names like `stem` / `teaching` would also be
 * searchable, and searching a knowledge point hits the schema instead.
 */
import type {
  ClassroomData,
  DocData,
  ExamData,
  FileData,
  NodeRecord,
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
    case 'directory': {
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
      // A group card has only its title and its own reference lines; the referenced target's body is searchable by that target node itself.
      return ''
  }
}

/** The same regex is reused across several fields: clear lastIndex first, so results do not drift when an external g flag is attached. */
function testRe(re: RegExp, text: string): boolean {
  re.lastIndex = 0
  return re.test(text)
}

/** Keep a bit of context before and after each match, so the list shows at a glance why it matched */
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
