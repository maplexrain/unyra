/**
 * Format validators run after content generation: the files.write / files.edit receipt embeds the result.
 * The spec docs explain "how to write"; this layer only answers "can the finished file actually
 * open and parse":
 * - Exam / classroom reuse the existing XML parser and classroom audit, avoiding a second set
 *   of format rules;
 * - Superdoc reuses the unyra-viewer marker check and requires the file to be .sdoc.html.
 *
 * A failing check returns errors (must fix); warnings are advisory only. If
 * `validation.ok` is false, fix the file and write it again.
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
      ? `Format check passed, ${warnings.length} warning(s)`
      : 'Format check passed'
    : `Format check failed: ${errors.length} error(s)`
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
    errors.push('File content is empty')
    return result(specId, errors, warnings, stats)
  }
  if (!/<!doctype\s+html/i.test(source)) warnings.push('Missing <!doctype html>; the browser may render in quirks mode')
  if (!/<html\b/i.test(source) || !/<\/html\s*>/i.test(source)) errors.push('Incomplete HTML document: missing <html> or </html>')
  if (!/<head\b/i.test(source) || !/<\/head\s*>/i.test(source)) errors.push('Incomplete HTML document: missing <head> or </head>')
  if (!/<body\b/i.test(source) || !/<\/body\s*>/i.test(source)) errors.push('Incomplete HTML document: missing <body> or </body>')

  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(source)?.[1]?.trim() ?? ''
  if (!title) errors.push('Missing non-empty <title>')
  const body = /<body\b[^>]*>([\s\S]*)<\/body\s*>/i.exec(source)?.[1] ?? ''
  stats.chars = visibleText(body).length
  if (stats.chars === 0) errors.push('Visible body text is 0 chars')

  if (!isSuperdocHtml(source)) errors.push('Missing <meta name="unyra-viewer" content="superdoc"> marker')
  if (/\b(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(source)) {
    warnings.push('References external http(s) resources; a superdoc should be offline self-contained')
  }

  return result(specId, errors, warnings, stats)
}

function validateExam(content: string, specId: 'exam' | 'openbook' = 'exam'): FileContentValidation {
  const errors: string[] = []
  const warnings: string[] = []
  const stats: Record<string, number> = {}
  const parsed = parseExamXml(content)
  warnings.push(...parsed.warnings)
  if (!parsed.ok) {
    errors.push(parsed.error)
  } else {
    stats.questions = parsed.paper.questions.length
    if (stats.questions === 0) errors.push('No questions parsed; an empty skeleton does not count as generated')
    if (stats.questions > 0) stats.points = parsed.paper.questions.reduce((sum, q) => sum + (q.points || 0), 0)
  }
  return result(specId, errors, warnings, stats)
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
    case 'openbook':
      return validateExam(content, 'openbook')
  }
}