/**
 * file（文件节点）——本地文件或网页的一张「引用卡」。
 *
 * 拓扑上它是最自由的中转：上游可以是文档 / 笔记 / 超级文档 / 试卷 / 课堂，
 * 下游可以接管大纲与文档（网页里的内容常常是下一层的资料）。
 * `toAgentView` 刻意不吐 `whitelist` / `blacklist`（那是渲染侧的噪音过滤规则，
 * 给模型看只会变成无意义的抄写）。
 */

import type { Annotation } from '../../types/node'
import type { FileData, FileOcrCache, FileOcrLine, FileOcrPage, NodeKindSpec } from '../types'
import { CARD_H } from '../canvasMetrics'
import { isRecord, trimmed } from './shared'
import { canonicalFileUrl, parseAlias, PATH_ALIASES } from '../../pathAliases'

const MAX_ANNOTATIONS = 600
const MAX_OCR_PAGES = 400
const MAX_OCR_LINES = 5000

/** 文件节点上的标注：只收结构完整的条目，坏一条不拖垮整张卡 */
function annotationsOf(raw: unknown, prev: Annotation[] | undefined): Annotation[] | undefined {
  if (raw === undefined) return prev
  if (!Array.isArray(raw)) return prev
  const out: Annotation[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.term !== 'string' || !item.term.trim()) continue
    const rects = Array.isArray(item.rects)
      ? item.rects
          .filter(
            (r): r is { left: number; top: number; width: number; height: number } =>
              isRecord(r) &&
              [r.left, r.top, r.width, r.height].every((n) => typeof n === 'number' && Number.isFinite(n)),
          )
          .slice(0, 120)
      : undefined
    const annotation = item as unknown as Annotation
    out.push({
      ...annotation,
      term: annotation.term.trim(),
      body: typeof annotation.body === 'string' ? annotation.body : '',
      ...(rects && rects.length ? { rects } : {}),
    })
    if (out.length >= MAX_ANNOTATIONS) break
  }
  return out
}

function ocrLinesOf(raw: unknown): FileOcrLine[] {
  if (!Array.isArray(raw)) return []
  const out: FileOcrLine[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.text !== 'string' || !isRecord(item.bbox)) continue
    const x = item.bbox.x
    const y = item.bbox.y
    const width = item.bbox.width
    const height = item.bbox.height
    if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) continue
    out.push({
      text: item.text,
      bbox: { x: x as number, y: y as number, width: width as number, height: height as number },
      ...(item.inkBox === true ? { inkBox: true } : {}),
    })
    if (out.length >= MAX_OCR_LINES) break
  }
  return out
}

/** OCR 缓存：按页校验，只保留有文字或原始返回的页；上限防止节点文件被撑爆 */
function ocrCacheOf(raw: unknown, prev: FileOcrCache | undefined): FileOcrCache | undefined {
  if (raw === undefined) return prev
  if (!isRecord(raw) || !isRecord(raw.pages)) return prev
  const pages: Record<string, FileOcrPage> = {}
  let n = 0
  for (const [key, pageRaw] of Object.entries(raw.pages)) {
    if (n >= MAX_OCR_PAGES) break
    const pageNum = Number.parseInt(key, 10)
    if (!Number.isInteger(pageNum) || pageNum < 1 || !isRecord(pageRaw)) continue
    const lines = ocrLinesOf(pageRaw.lines)
    const rawOcrText = typeof pageRaw.rawOcrText === 'string' ? pageRaw.rawOcrText : undefined
    if (!lines.length && !rawOcrText) continue
    pages[String(pageNum)] = {
      lines,
      isScanned: pageRaw.isScanned === true,
      ...(rawOcrText ? { rawOcrText } : {}),
      ...(typeof pageRaw.modelId === 'string' ? { modelId: pageRaw.modelId } : {}),
      createdAt: typeof pageRaw.createdAt === 'number' ? pageRaw.createdAt : Date.now(),
    }
    n++
  }
  return { version: 1, pages }
}

function strList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out = value.filter((v): v is string => typeof v === 'string' && !!v.trim()).map((v) => v.trim())
  return out.length ? out : undefined
}

function toData(raw: unknown, prev: FileData | null): FileData {
  const src = isRecord(raw) ? raw : {}
  const rawUrl = (typeof src.url === 'string' ? src.url : (prev?.url ?? '')).trim()
  const inferredKind: FileData['fileKind'] =
    /^(https?:|file:|data:|blob:|about:)/i.test(rawUrl) || rawUrl.includes('://') ? 'web' : 'local'
  const kind: FileData['fileKind'] = src.fileKind === 'web' || src.fileKind === 'local'
    ? src.fileKind
    : (prev?.fileKind ?? inferredKind)
  const whitelist = strList(src.whitelist) ?? prev?.whitelist
  const blacklist = strList(src.blacklist) ?? prev?.blacklist
  const annotations = annotationsOf(src.annotations, prev?.annotations)
  const ocrCache = ocrCacheOf(src.ocrCache, prev?.ocrCache)
  const sourcePath =
    typeof (src.sourcePath ?? prev?.sourcePath) === 'string'
      ? ((src.sourcePath ?? prev?.sourcePath) as string).trim()
      : ''
  const url = kind === 'local' ? canonicalFileUrl(rawUrl) : rawUrl
  const manualPath = src.manualPath === true || (src.manualPath === undefined && prev?.manualPath === true)
  /**
   * pathBound 的三种来源：
   * - 显式 true/false（标题打开置 true、手动建卡初始 false）优先；
   * - 手动路径卡：只在曾经绑定过时保持 true，填完路径不会自动锁；
   * - 其它（页签 / agent / 导入生成）：有路径即绑定，空路径留给用户填。
   */
  const pathBound =
    src.pathBound === true
      ? true
      : src.pathBound === false
        ? false
        : manualPath
          ? prev?.pathBound === true
          : !!url
  return {
    fileKind: kind,
    url,
    ...(pathBound ? { pathBound: true } : {}),
    ...(manualPath ? { manualPath: true } : {}),
    ...(sourcePath ? { sourcePath } : {}),
    ...(src.titleCustomized === true || (src.titleCustomized === undefined && prev?.titleCustomized)
      ? { titleCustomized: true }
      : {}),
    ...(typeof (src.domFilter ?? prev?.domFilter) === 'string'
      ? { domFilter: (src.domFilter ?? prev?.domFilter) as string }
      : {}),
    ...(whitelist ? { whitelist } : {}),
    ...(blacklist ? { blacklist } : {}),
    ...(src.pureMode === true || (src.pureMode === undefined && prev?.pureMode) ? { pureMode: true } : {}),
    ...(typeof (src.cachedContent ?? prev?.cachedContent) === 'string'
      ? { cachedContent: (src.cachedContent ?? prev?.cachedContent) as string }
      : {}),
    ...(typeof (src.cachedAt ?? prev?.cachedAt) === 'number' ? { cachedAt: (src.cachedAt ?? prev?.cachedAt) as number } : {}),
    ...(annotations ? { annotations } : {}),
    ...(ocrCache ? { ocrCache } : {}),
  }
}

export const fileKindSpec: NodeKindSpec<'file'> = {
  kind: 'file',
  label: '文件',
  maxParents: Infinity,
  allowedChildren: ['outline', 'doc', 'note', 'superdoc', 'exam'],

  createData(input) {
    const src = isRecord(input) ? input : {}
    const data = toData(input, null)
    // 没提交 url = 空白文件卡；提交了才要求非空与协议合法
    if (src.url === undefined) return { ok: true, data }
    if (typeof src.url !== 'string' || !trimmed(data.url)) {
      return { ok: false, error: '文件节点需要 url（@files/… 或 @workspace/… 相对路径，或 http(s) 链接）' }
    }
    if (data.fileKind === 'web' && !/^(https?|file):/m.test(data.url)) {
      return { ok: false, error: '网页节点的 url 必须是 http(s) 链接' }
    }
    if (data.fileKind === 'local' && data.url.startsWith('@') && !parseAlias(data.url)) {
      return { ok: false, error: `未知的路径别名；可用 ${PATH_ALIASES.map((a) => '@' + a).join(' / ')}` }
    }
    return { ok: true, data }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'file 的 data 必须是对象' }
    const next = toData(patch.data, prev.data)
    if (patch.data.url !== undefined) {
      if (typeof patch.data.url !== 'string' || !trimmed(next.url)) {
        return { ok: false, error: 'file 的 url 不能为空' }
      }
      if (next.fileKind === 'web' && !/^(https?|file):/m.test(next.url)) {
        return { ok: false, error: '网页节点的 url 必须是 http(s) 链接' }
      }
    }
    if (patch.data.fileKind !== undefined && next.fileKind !== 'local' && next.fileKind !== 'web') {
      return { ok: false, error: "file 的 fileKind 只能是 'local' 或 'web'" }
    }
    if (next.fileKind === 'local' && next.url.startsWith('@') && !parseAlias(next.url)) {
      return { ok: false, error: `未知的路径别名；可用 ${PATH_ALIASES.map((a) => '@' + a).join(' / ')}` }
    }
    if (next.fileKind === 'web' && parseAlias(next.url)) {
      return { ok: false, error: '网页节点写网址，不要写 @files / @workspace 别名' }
    }
    const diagnostics: string[] = []
    if (next.fileKind === 'local' && /^(https?|file):/m.test(next.url)) {
      diagnostics.push('local 节点带了 http(s) 链接：读盘时会被当作网页处理')
    }
    return { ok: true, data: next, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary: '文件节点——本地文件或网页的引用卡；可挂到文档下，也可作为大纲 / 文档的上级。',
    createFields: 'title、data.fileKind（local|web）、data.url（本地用 @files/… 或 @workspace/…，网页用 http(s)）',
    updateFields: 'title、data.url、data.domFilter、data.pureMode、data.cachedContent（whitelist/blacklist 不对模型暴露）',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      fileKind: node.data.fileKind,
      url: node.data.url,
      pathBound: node.data.pathBound === true,
      domFilter: node.data.domFilter ?? null,
      pureMode: !!node.data.pureMode,
      cached: !!node.data.cachedContent,
    }
  },

  canvas: {
    width: 208,
    measureHeight() {
      return CARD_H
    },
    present(node) {
      return {
        title: node.title,
        subtitle:
          node.data.fileKind === 'local' ? node.data.url || '未绑定文件' : node.data.url || '未输入网址',
        file: { fileKind: node.data.fileKind, url: node.data.url, ...(node.data.pathBound ? { pathBound: true } : {}) },
      }
    },
  },
}

