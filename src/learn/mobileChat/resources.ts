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
      return chars ? t('Study document · {0} chars', chars) : t('Study document')
    }
    case 'file': {
      const ext = extOf(String((node.data as FileData).url ?? '')).toUpperCase()
      return ext ? t('Document · {0}', ext) : t('Doc')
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
      return title ? title.slice(0, 80) : t('Video')
    }
    case 'exam': {
      const data = node.data as ExamData
      const count = Array.isArray(data.questions) ? data.questions.length : 0
      return t('Exam · {0} questions', count)
    }
    case 'classroom': {
      const course = (node.data as ClassroomData).course
      const scenes = Array.isArray(course?.scenes) ? course.scenes.length : 0
      return t('Classroom · {0} scenes', scenes)
    }
    case 'directory':
      return t('Folder')
    case 'group': {
      const data = node.data as GroupData
      const count = Array.isArray(data.memberIds) ? data.memberIds.length : 0
      return t('Summary · {0} items', count)
    }
    case 'superdoc':
      return t('Interactive document')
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
      title: node.title || t('Untitled'),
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
  if (!dir) throw new Error(t('Desktop could not find this goal'))
  const url = String((node.data as FileData).url ?? '').trim().replace(/\\/g, '/')
  const match = /(?:^|\/)@?files\/(.+)$/.exec(url)
  if (!match) throw new Error(t('This file is outside the goal folder and cannot be opened on mobile yet'))
  const name = match[1]!.split('/').pop() ?? ''
  if (!name || name === '.' || name === '..' || name.includes('\u0000')) {
    throw new Error(t('Invalid file path'))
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
  if (!node) throw new Error(t('Desktop could not find this resource'))

  if (node.kind === 'doc') {
    const body = truncate(String((node.data as DocData).teaching ?? ''))
    return {
      ok: true,
      nodeId: node.id,
      title: node.title || t('Untitled'),
      format: 'markdown',
      ...body,
      desktopTime: Date.now(),
    }
  }

  if (node.kind !== 'file') throw new Error(t('This resource cannot be browsed on mobile yet'))

  const rel = fileRelPath(store, goalId, node)
  const url = String((node.data as FileData).url ?? '')
  const ext = extOf(url)
  const format = FORMAT_BY_EXT[ext]
  if (!format) throw new Error(t('This file type cannot be browsed on mobile yet'))

  const title = node.title || fileBaseName(url) || t('Untitled')
  if (format === 'docx') {
    const dataUrl = await readUserBinary(rel)
    if (!dataUrl) throw new Error(t('The file is missing or was moved'))
    const bytes = dataUrlToBytes(dataUrl)
    if (!bytes || !bytes.length) throw new Error(t('Failed to read this file'))
    if (bytes.length > MAX_DOCX_BYTES) throw new Error(t('The file is too large — open it on the desktop'))
    const markdown = await docxToMarkdown(bytes)
    const body = truncate(markdown.trim() || t('No extractable text in this document'))
    return { ok: true, nodeId: node.id, title, format, ...body, desktopTime: Date.now() }
  }

  const text = await readUserText(rel)
  if (text === null) throw new Error(t('The file is missing or was moved'))
  const body = truncate(text)
  return { ok: true, nodeId: node.id, title, format, ...body, desktopTime: Date.now() }
}