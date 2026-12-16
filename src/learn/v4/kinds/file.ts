/**
 * file (file node) — a "reference card" for a local file or web page.
 *
 * Topologically it is the most free-standing hub: upstream it can come from a document / note /
 * superdoc / exam / classroom, and downstream it can hold an outline or documents (content from
 * a web page often feeds the next layer).
 * `toAgentView` deliberately omits `whitelist` / `blacklist` (those are render-side noise filter
 * rules; exposing them to the model only becomes meaningless copying).
 */

import type { FileData, FileOcrCache, FileOcrLine, FileOcrPage, NodeKindSpec } from '../types'
import { CARD_W, CARD_H, examCardHeight } from '../canvasMetrics'
import { isRecord, trimmed } from './shared'
import { canonicalFileUrl, parseAlias, PATH_ALIASES } from '../../pathAliases'
import { examDataFrom } from './exam'
import { fileContentSpecIdOfNode, isFileContentEmpty } from '../../fileContent/specs'

const MAX_OCR_PAGES = 400
const MAX_OCR_LINES = 5000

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

/** OCR cache: validated per page, keeping only pages with text or a raw response; a cap keeps the node file from blowing up */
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

function viewerOf(raw: unknown, prev: FileData['viewer'] | undefined): FileData['viewer'] | undefined {
  if (raw === 'superdoc' || raw === 'classroom' || raw === 'exam') return raw
  if (raw === null) return undefined
  return prev
}

function viewerMetaOf(
  raw: unknown,
  prev: FileData['viewerMeta'] | undefined,
): FileData['viewerMeta'] | undefined {
  if (raw === null) return undefined
  if (!isRecord(raw)) return prev
  const chars = typeof raw.chars === 'number' && Number.isFinite(raw.chars) ? Math.max(0, Math.floor(raw.chars)) : prev?.chars
  const scenes = typeof raw.scenes === 'number' && Number.isFinite(raw.scenes) ? Math.max(0, Math.floor(raw.scenes)) : prev?.scenes
  const questions =
    typeof raw.questions === 'number' && Number.isFinite(raw.questions)
      ? Math.max(0, Math.floor(raw.questions))
      : prev?.questions
  const attempts =
    typeof raw.attempts === 'number' && Number.isFinite(raw.attempts)
      ? Math.max(0, Math.floor(raw.attempts))
      : prev?.attempts
  const examKind =
    raw.examKind === 'quiz' || raw.examKind === 'test' || raw.examKind === 'exam'
      ? raw.examKind
      : prev?.examKind
  const level =
    raw.level === 'easy' || raw.level === 'medium' || raw.level === 'hard' || raw.level === 'extreme'
      ? raw.level
      : prev?.level
  const minutes =
    typeof raw.minutes === 'number' && Number.isFinite(raw.minutes)
      ? Math.max(0, Math.floor(raw.minutes))
      : prev?.minutes
  if (
    chars === undefined &&
    scenes === undefined &&
    questions === undefined &&
    attempts === undefined &&
    examKind === undefined &&
    level === undefined &&
    minutes === undefined
  ) {
    return undefined
  }
  return {
    ...(chars !== undefined ? { chars } : {}),
    ...(scenes !== undefined ? { scenes } : {}),
    ...(questions !== undefined ? { questions } : {}),
    ...(attempts !== undefined ? { attempts } : {}),
    ...(examKind !== undefined ? { examKind } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(minutes !== undefined ? { minutes } : {}),
  }
}

function examOf(raw: unknown, prev: FileData['exam'] | undefined): FileData['exam'] | undefined {
  if (raw === null) return undefined
  if (raw === undefined) return prev
  if (!isRecord(raw)) return prev
  const parsed = examDataFrom(raw)
  if (!parsed) return prev
  /*
   * A paper update does not overwrite past attempts: attempts are written only by the exam engine;
   * on paper refill we conservatively keep prev. On create (prev empty) and migration the original
   * attempts are kept.
   */
  return { ...parsed, attempts: [] }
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
  const rawIds = Array.isArray(src.annotationIds) ? src.annotationIds : prev?.annotationIds
  const annotationIds = Array.isArray(rawIds)
    ? rawIds.filter((id): id is string => typeof id === 'string' && !!id)
    : []
  const ocrCache = ocrCacheOf(src.ocrCache, prev?.ocrCache)
  const viewer = kind === 'local' ? viewerOf(src.viewer, prev?.viewer) : undefined
  const viewerMeta = viewer ? viewerMetaOf(src.viewerMeta, prev?.viewerMeta) : undefined
  const exam = viewer === 'exam' ? examOf(src.exam, prev?.exam) : undefined
  const sourcePath =
    typeof (src.sourcePath ?? prev?.sourcePath) === 'string'
      ? ((src.sourcePath ?? prev?.sourcePath) as string).trim()
      : ''
  const contentEmpty =
    src.contentEmpty === true
      ? true
      : src.contentEmpty === false
        ? false
        : prev?.contentEmpty
  const url = kind === 'local' ? canonicalFileUrl(rawUrl) : rawUrl
  /**
   * Ownership and document-tree placement of the answer-record node. The answer record is **not**
   * an exam paper: it is a plain HTML file node that only carries `attemptOf` to say "which exam
   * paper and which attempt I am" (see v4/attemptNodes).
   */
  const attemptOf = typeof (src.attemptOf ?? prev?.attemptOf) === 'string' ? ((src.attemptOf ?? prev?.attemptOf) as string) : ''
  const attemptId = typeof (src.attemptId ?? prev?.attemptId) === 'string' ? ((src.attemptId ?? prev?.attemptId) as string) : ''
  const attemptDoc = isRecord(src.attemptDoc)
    ? (src.attemptDoc as unknown as FileData['attemptDoc'])
    : prev?.attemptDoc
  const manualPath = src.manualPath === true || (src.manualPath === undefined && prev?.manualPath === true)
  /**
   * The three sources of pathBound:
   * - explicit true/false (true when opened by title, false initially for a manually created card)
   *   takes priority;
   * - manual path card: stays true only once it has ever been bound; filling in the path does not
   *   lock it automatically;
   * - other cases (tab / agent / imported generation): bound if a path is present, an empty path
   *   is left for the user to fill.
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
    ...(viewer ? { viewer } : {}),
    ...(viewerMeta ? { viewerMeta } : {}),
    ...(exam ? { exam } : {}),
    ...(attemptOf && attemptId ? { attemptOf, attemptId } : {}),
    ...(attemptOf && attemptDoc ? { attemptDoc } : {}),
    ...(pathBound ? { pathBound: true } : {}),
    ...(manualPath ? { manualPath: true } : {}),
    ...(sourcePath ? { sourcePath } : {}),
    ...(contentEmpty !== undefined ? { contentEmpty } : {}),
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
    ...(annotationIds.length ? { annotationIds } : {}),
    ...(ocrCache ? { ocrCache } : {}),
  }
}

export const fileKindSpec: NodeKindSpec<'file'> = {
  kind: 'file',
  label: '文件',

  createData(input) {
    const src = isRecord(input) ? input : {}
    const data = toData(input, null)
    // No submitted url = blank file card; non-empty and a valid protocol are required only once one is submitted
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
    if (src.viewer !== undefined && src.viewer !== null && src.viewer !== 'superdoc' && src.viewer !== 'classroom' && src.viewer !== 'exam') {
      return { ok: false, error: "file 的 viewer 只能是 'superdoc' / 'classroom' / 'exam'，普通文件不要写" }
    }
    if (data.viewer && data.fileKind !== 'local') {
      return { ok: false, error: '超级文档 / 课堂 / 试卷查看器只适用于本地文件，网页文件不能带 viewer' }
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
    if (patch.data.viewer !== undefined && patch.data.viewer !== null && patch.data.viewer !== 'superdoc' && patch.data.viewer !== 'classroom' && patch.data.viewer !== 'exam') {
      return { ok: false, error: "file 的 viewer 只能是 'superdoc' / 'classroom' / 'exam'，普通文件不要写" }
    }
    if (next.viewer && next.fileKind !== 'local') {
      return { ok: false, error: '超级文档 / 课堂 / 试卷查看器只适用于本地文件，网页文件不能带 viewer' }
    }
    const diagnostics: string[] = []
    if (next.fileKind === 'local' && /^(https?|file):/m.test(next.url)) {
      diagnostics.push('local 节点带了 http(s) 链接：读盘时会被当作网页处理')
    }
    return { ok: true, data: next, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary: '文件节点——本地文件或网页的引用卡；可挂到文档下，也可作为大纲 / 文档的上级。files 里的 .html 可标记为 superdoc 查看器，.lesson.xml 用 classroom 查看器，.exam.xml 用 exam 查看器（出卷走 api.exam.create）。给空文件生成内容前先 api.fileSpec.get(类型id) 查写法，写回同一个文件，不新建节点。',
    createFields: 'title、data.fileKind（local|web）、data.url（本地用 @files/… 或 @workspace/…，网页用 http(s)）、data.viewer（可选 superdoc|classroom|exam）',
    updateFields: 'title、data.url、data.viewer、data.viewerMeta、data.contentEmpty（仅普通文件空壳）、data.domFilter、data.pureMode、data.cachedContent（whitelist/blacklist 不对模型暴露）；data.exam 是画布从 .exam.xml 同步的只读缓存，agent 不要写',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      fileKind: node.data.fileKind,
      url: node.data.url,
      viewer: node.data.viewer ?? null,
      viewerMeta: node.data.viewerMeta ?? null,
      contentEmpty: node.data.contentEmpty ?? false,
      ...(node.data.exam
        ? {
            examKind: node.data.exam.examKind,
            level: node.data.exam.level,
            minutes: node.data.exam.minutes,
            questions: node.data.exam.questions,
            attempts: node.data.viewerMeta?.attempts ?? 0,
          }
        : {}),
      pathBound: node.data.pathBound === true,
      domFilter: node.data.domFilter ?? null,
      pureMode: !!node.data.pureMode,
      cached: !!node.data.cachedContent,
    }
  },

  canvas: {
    width: CARD_W,
    measureHeight(node) {
      if (node.data.viewer === 'exam' || /\.exam\.xml$/i.test(node.data.url)) {
        return examCardHeight(node.data.exam?.attempts.length ?? node.data.viewerMeta?.attempts ?? 0)
      }
      return CARD_H
    },
    present(node) {
      const examFile =
        node.data.viewer === 'exam' || /\.exam\.xml$/i.test(node.data.url)
      if (examFile) {
        /*
         * data.exam is the cache, viewerMeta.questions is the summary the agent updates first after
         * writing the file. The two may briefly disagree: when the cache lags at 0 questions and the
         * summary says 18, the card must not be pushed back to "no questions yet" — take the larger
         * value to preserve "start exam", and examFileSync recalibrates from the XML on open.
         */
        const count = Math.max(
          node.data.exam?.questions.length ?? 0,
          node.data.viewerMeta?.questions ?? 0,
        )
        const attempts = node.data.viewerMeta?.attempts ?? 0
        return {
          title: node.title,
          subtitle: count ? `${count} 题${attempts ? ` · 作答 ${attempts} 次` : ''}` : '还没有题',
          ...(count ? {} : { blank: true }),
          file: {
            fileKind: node.data.fileKind,
            url: node.data.url,
            ...(node.data.pathBound ? { pathBound: true } : {}),
            viewer: 'exam' as const,
            spec: 'exam',
            ...(count ? {} : { empty: true }),
          },
        }
      }
      const viewerLabel =
        node.data.viewer === 'superdoc' ? '超级文档' : node.data.viewer === 'classroom' ? '课堂' : ''
      const spec = fileContentSpecIdOfNode(node)
      return {
        title: node.title,
        subtitle: viewerLabel
          ? `${viewerLabel} · ${node.data.url || '未绑定文件'}`
          : node.data.fileKind === 'local'
            ? node.data.url || '未绑定文件'
            : node.data.url || '未输入网址',
        file: {
          fileKind: node.data.fileKind,
          url: node.data.url,
          ...(node.data.pathBound ? { pathBound: true } : {}),
          ...(node.data.viewer ? { viewer: node.data.viewer } : {}),
          ...(spec ? { spec } : {}),
          ...(isFileContentEmpty(node) ? { empty: true } : {}),
        },
      }
    },
  },
}

