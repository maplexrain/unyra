/**
 * Format validators run after content generation (the implementation behind fileSpec.validate).
 *
 * The spec docs explain "how to write"; this layer only answers "can the finished file actually
 * open and parse":
 * - Exam / classroom reuse the existing XML parser and classroom audit, avoiding a second set
 *   of format rules;
 * - Superdoc reuses the unyra-viewer marker check and requires the file to be .sdoc.html.
 *
 * A failing check returns errors (must fix); warnings are advisory only. The caller (agent)
 * must re-validate after fixing.
 */
import { auditCourse } from '../classroom/audit'
import { parseLessonXml } from '../classroom/xml'
import { parseExamXml } from '../exam/xml'
import { isSuperdocHtml } from '../superdocFile'
import type { FileContentSpecId } from './specs'

export interface FileContentValidation {
  specId: FileContentSpecId
  ok: boolean
  errors: string[]
  warnings: string[]
  stats: Record<string, number>
  summary: string
}

function result(
  specId: FileContentSpecId,
  errors: string[],
  warnings: string[],
  stats: Record<string, number>,
): FileContentValidation {
  const ok = errors.length === 0
  const summary = ok
    ? warnings.length
      ? `格式检查通过，有 ${warnings.length} 条提醒`
      : '格式检查通过'
    : `格式检查失败：${errors.length} 个错误`
  return { specId, ok, errors, warnings, stats, summary }
}

function visibleText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:nbsp|#160|#xa0);/gi, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, '')
}

function validateSuperdoc(content: string): FileContentValidation {
  const specId: FileContentSpecId = 'superdoc'
  const errors: string[] = []
  const warnings: string[] = []
  const stats: Record<string, number> = {}
  const source = content.trim()

  if (!source) {
    errors.push('文件内容为空')
    return result(specId, errors, warnings, stats)
  }
  if (!/<!doctype\s+html/i.test(source)) warnings.push('缺少 <!doctype html>，浏览器可能按怪异模式渲染')
  if (!/<html\b/i.test(source) || !/<\/html\s*>/i.test(source)) errors.push('HTML 文档不完整：缺少 <html> 或 </html>')
  if (!/<head\b/i.test(source) || !/<\/head\s*>/i.test(source)) errors.push('HTML 文档不完整：缺少 <head> 或 </head>')
  if (!/<body\b/i.test(source) || !/<\/body\s*>/i.test(source)) errors.push('HTML 文档不完整：缺少 <body> 或 </body>')

  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(source)?.[1]?.trim() ?? ''
  if (!title) errors.push('缺少非空的 <title>')
  const body = /<body\b[^>]*>([\s\S]*)<\/body\s*>/i.exec(source)?.[1] ?? ''
  stats.chars = visibleText(body).length
  if (stats.chars === 0) errors.push('正文可见字符为 0')

  if (!isSuperdocHtml(source)) errors.push('缺少 <meta name="unyra-viewer" content="superdoc"> 标记')
  if (/\b(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(source)) {
    warnings.push('引用了外部 http(s) 资源；超级文档应离线自包含')
  }

  return result(specId, errors, warnings, stats)
}

function validateExam(content: string): FileContentValidation {
  const errors: string[] = []
  const warnings: string[] = []
  const stats: Record<string, number> = {}
  const parsed = parseExamXml(content)
  warnings.push(...parsed.warnings)
  if (!parsed.ok) {
    errors.push(parsed.error)
  } else {
    stats.questions = parsed.paper.questions.length
    if (stats.questions === 0) errors.push('没有解析到任何题目；空骨架不能算生成完成')
    if (stats.questions > 0) stats.points = parsed.paper.questions.reduce((sum, q) => sum + (q.points || 0), 0)
  }
  return result('exam', errors, warnings, stats)
}

function validateClassroom(content: string): FileContentValidation {
  const errors: string[] = []
  const warnings: string[] = []
  const stats: Record<string, number> = {}
  const parsed = parseLessonXml(content)
  warnings.push(...parsed.warnings)
  if (!parsed.ok) {
    errors.push(parsed.error)
  } else {
    const audit = auditCourse(parsed.course)
    errors.push(...audit.errors)
    warnings.push(...audit.warnings)
    Object.assign(stats, audit.stats)
  }
  return result('classroom', errors, warnings, stats)
}

/** Validate a **text content** by spec id (all three kinds are text files; there is no binary branch) */
export function validateFileContent(id: FileContentSpecId, content: string): FileContentValidation {
  switch (id) {
    case 'superdoc':
      return validateSuperdoc(content)
    case 'classroom':
      return validateClassroom(content)
    case 'exam':
      return validateExam(content)
  }
}