/**
 * Mobile resource browser: the selected goal's topology graph flattened into a parent/child list,
 * plus per-node document bodies (Markdown / TeX / plain text / DOCX) for the mobile reader.
 *
 * The hierarchy is the graph itself — `edges` (one upstream per node) decide nesting, so the
 * mobile list mirrors the topology canvas instead of any per-kind outline that may drift.
 */
import type {
  LinkResourceContentResponse,
  LinkResourceFormat,
  LinkResourceNode,
} from '../../../shared/link'
import type { LearnStore } from '../types'
import type {
  ClassroomData,
  DocData,
  ExamData,
  FileData,
  GroupData,
  NodeRecord,
  VideoData,
  WebData,
} from '../v4/model'
import { getChildren, getNodesByGoal, getParent } from '../v4/selectors'
import { goalFilesDir } from '../v4/fileOps'
import { readUserBinary, readUserText } from '../../lib/storage'
import { t } from '../../i18n'
import { docxToMarkdown } from './docxMarkdown'

/** Mobile reader refuses bodies longer than this; the desktop still shows the whole thing. */
const MAX_BODY_CHARS = 400_000
const MAX_DOCX_BYTES = 24 * 1024 * 1024

const FORMAT_BY_EXT: Record<string, LinkResourceFormat> = {
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  tex: 'tex',
  latex: 'tex',
  txt: 'text',
  log: 'text',
  csv: 'text',
  docx: 'docx',
  html: 'html',
  htm: 'html',
}

function fileBaseName(url: string): string {
  const clean = url.split('?')[0]?.split('#')[0] ?? ''
  return clean.replace(/\\/g, '/').split('/').pop() ?? ''
}

function extOf(url: string): string {
  const base = fileBaseName(url)
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

function subtitleOf(node: NodeRecord): string {
  switch (node.kind) {
    case 'doc': {
      const data = node.data as DocData
      const chars = String(data.teaching ?? '').replace(/\s+/g, '').length
      return chars ? t('教学文档 · {0} 字', chars) : t('教学文档')
    }
    case 'file': {
      const ext = extOf(String((node.data as FileData).url ?? '')).toUpperCase()
      return ext ? t('文档 · {0}', ext) : t('文档')
    }
    case 'web': {
      const url = String((node.data as WebData).url ?? '')
      try {
        return new URL(url).host || url
      } catch {
        return url
      }
    }
    case 'video': {
      const title = String((node.data as VideoData).input ?? '').trim()
      return title ? title.slice(0, 80) : t('视频')
    }
    case 'exam': {
      const data = node.data as ExamData
      const count = Array.isArray(data.questions) ? data.questions.length : 0
      return t('试卷 · {0} 题', count)
    }
    case 'classroom': {
      const course = (node.data as ClassroomData).course
      const scenes = Array.isArray(course?.scenes) ? course.scenes.length : 0
      return t('课堂 · {0} 幕', scenes)
    }
    case 'directory':
      return t('目录')
    case 'group': {
      const data = node.data as GroupData
      const count = Array.isArray(data.memberIds) ? data.memberIds.length : 0
      return t('归纳 · {0} 项', count)
    }
    case 'superdoc':
      return t('交互文档')
    default:
      return ''
  }
}

/** Rows for every node of the goal; the mobile client nests them by `parentId`. */
export function listMobileResources(store: LearnStore, goalId: string): LinkResourceNode[] {
  const rows: LinkResourceNode[] = []
  for (const node of getNodesByGoal(store, goalId)) {
    const parent = getParent(store, node.id)
    const children = getChildren(store, node.id)
    const row: LinkResourceNode = {
      id: node.id,
      parentId: parent ? parent.id : null,
      kind: node.kind,
      title: node.title || t('未命名'),
      updatedAt: Number(node.updatedAt ?? node.createdAt ?? 0),
      childCount: children.length,
    }
    if (node.kind === 'file') {
      const data = node.data as FileData
      const url = String(data.url ?? '')
      const ext = extOf(url)
      if (ext) row.ext = ext
      const format = FORMAT_BY_EXT[ext]
      if (format) row.format = format
      if (data.fileKind === 'web') row.url = url
    }
    if (node.kind === 'doc') row.format = 'markdown'
    if (node.kind === 'web') {
      const url = String((node.data as WebData).url ?? '')
      if (url) row.url = url
    }
    const subtitle = subtitleOf(node)
    if (subtitle) row.subtitle = subtitle
    rows.push(row)
  }
  rows.sort((a, b) => b.updatedAt - a.updatedAt)
  return rows
}

function truncate(text: string): { text: string; truncated?: boolean } {
  if (text.length <= MAX_BODY_CHARS) return { text }
  return { text: text.slice(0, MAX_BODY_CHARS), truncated: true }
}

function dataUrlToBytes(dataUrl: string): Uint8Array | null {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return null
  if (!/;base64$/i.test(dataUrl.slice(0, comma))) return null
  const binary = atob(dataUrl.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function fileRelPath(store: LearnStore, goalId: string, node: NodeRecord): string {
  const dir = goalFilesDir(store, goalId)
  if (!dir) throw new Error(t('电脑端找不到这个目标'))
  const url = String((node.data as FileData).url ?? '').trim().replace(/\\/g, '/')
  const match = /(?:^|\/)@?files\/(.+)$/.exec(url)
  if (!match) throw new Error(t('这个文件不在目标文件目录里，暂时无法在移动端打开'))
  const name = match[1]!.split('/').pop() ?? ''
  if (!name || name === '.' || name === '..' || name.includes('\u0000')) {
    throw new Error(t('文件路径无效'))
  }
  return `${dir}/${name}`
}

/**
 * Reads one node's body for the mobile reader.
 *
 * - `doc` → its teaching Markdown;
 * - `file` → Markdown / TeX / plain text read as UTF-8, DOCX flattened to Markdown.
 */
export async function readMobileResource(
  store: LearnStore,
  goalId: string,
  nodeId: string,
): Promise<LinkResourceContentResponse> {
  const node = getNodesByGoal(store, goalId).find((item) => item.id === nodeId)
  if (!node) throw new Error(t('电脑端找不到这个资源'))

  if (node.kind === 'doc') {
    const body = truncate(String((node.data as DocData).teaching ?? ''))
    return {
      ok: true,
      nodeId: node.id,
      title: node.title || t('未命名'),
      format: 'markdown',
      ...body,
      desktopTime: Date.now(),
    }
  }

  if (node.kind !== 'file') throw new Error(t('这个资源暂时不支持在移动端浏览'))

  const rel = fileRelPath(store, goalId, node)
  const url = String((node.data as FileData).url ?? '')
  const ext = extOf(url)
  const format = FORMAT_BY_EXT[ext]
  if (!format) throw new Error(t('这个文件类型暂时不支持在移动端浏览'))

  const title = node.title || fileBaseName(url) || t('未命名')
  if (format === 'docx') {
    const dataUrl = await readUserBinary(rel)
    if (!dataUrl) throw new Error(t('文件不存在或已被移动'))
    const bytes = dataUrlToBytes(dataUrl)
    if (!bytes || !bytes.length) throw new Error(t('这个文件读取失败'))
    if (bytes.length > MAX_DOCX_BYTES) throw new Error(t('文件太大，请在电脑端打开'))
    const markdown = await docxToMarkdown(bytes)
    const body = truncate(markdown.trim() || t('这个文档没有可提取的正文'))
    return { ok: true, nodeId: node.id, title, format, ...body, desktopTime: Date.now() }
  }

  const text = await readUserText(rel)
  if (text === null) throw new Error(t('文件不存在或已被移动'))
  const body = truncate(text)
  return { ok: true, nodeId: node.id, title, format, ...body, desktopTime: Date.now() }
}