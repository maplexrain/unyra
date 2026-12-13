/**
 * 内容生成之后的格式校验器（fileSpec.validate 的实现）。
 *
 * 说明库里讲「怎么写」，这里只回答「写完是否真的能打开、能解析」：
 * - 文本类只做不依赖渲染器的结构检查；
 * - 试卷 / 课堂直接复用已有的 XML 解析器与课堂审计，避免第二套格式口径；
 * - 超级文档复用 unyra-viewer 标记判断，普通 HTML 则要求不能带这个标记。
 *
 * 校验失败返回 errors（必须修），warnings 只提示；调用方（agent）修完要再验一次。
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

function validateHtml(specId: 'html' | 'superdoc', content: string): FileContentValidation {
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

  if (specId === 'superdoc') {
    if (!isSuperdocHtml(source)) errors.push('缺少 <meta name="unyra-viewer" content="superdoc"> 标记')
    if (/\b(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(source)) {
      warnings.push('引用了外部 http(s) 资源；超级文档应离线自包含')
    }
  } else if (isSuperdocHtml(source)) {
    errors.push('普通 HTML 不得带 unyra-viewer=superdoc 标记；需要交互文档请改用超级文档类型')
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

function validateMarkdown(content: string): FileContentValidation {
  const errors: string[] = []
  const warnings: string[] = []
  const source = content.trim()
  if (!source) errors.push('文件内容为空')
  const fences = source.split(/\r?\n/).filter((line) => /^\s*```/.test(line)).length
  if (fences % 2 !== 0) errors.push('代码围栏 ``` 没有成对闭合')
  if (/\t/.test(source)) warnings.push('正文含制表符；Markdown 渲染可能按代码块处理')
  return result('markdown', errors, warnings, { chars: source.length })
}

function validateTxt(content: string): FileContentValidation {
  const source = content.trim()
  const errors = source ? [] : ['文件内容为空']
  const warnings = /<\/?[a-z][^>]*>/i.test(source) ? ['纯文本里出现了 HTML 标签'] : []
  return result('txt', errors, warnings, { chars: source.length })
}

function validateTex(content: string): FileContentValidation {
  const errors: string[] = []
  const warnings: string[] = []
  const source = content.trim()
  if (!source) errors.push('文件内容为空')
  const beginDoc = (source.match(/\\begin\s*\{document\}/g) ?? []).length
  const endDoc = (source.match(/\\end\s*\{document\}/g) ?? []).length
  if (beginDoc !== 1 || endDoc !== 1) errors.push('完整 TeX 文档必须恰好有一组 \\begin{document} / \\end{document}')
  const begins = (source.match(/\\begin\s*\{[^}]+\}/g) ?? []).length
  const ends = (source.match(/\\end\s*\{[^}]+\}/g) ?? []).length
  if (begins !== ends) errors.push(`TeX 环境不成对：${begins} 个 begin / ${ends} 个 end`)
  if (/^#\s/m.test(source)) warnings.push('TeX 里出现了 Markdown 标题 #')
  return result('tex', errors, warnings, { chars: source.length })
}

/**
 * 按说明 id 校验一份**文本内容**。
 *
 * Word 是二进制，不在这个函数里解包；fileSpec.validate 会按文件大小检查。
 */
export function validateFileContent(id: FileContentSpecId, content: string): FileContentValidation {
  switch (id) {
    case 'markdown':
      return validateMarkdown(content)
    case 'txt':
      return validateTxt(content)
    case 'tex':
      return validateTex(content)
    case 'html':
    case 'superdoc':
      return validateHtml(id, content)
    case 'classroom':
      return validateClassroom(content)
    case 'exam':
      return validateExam(content)
    case 'word':
      return result('word', ['Word 是二进制 DOCX，不能按文本校验；请用 fileSpec.validate({ id: "word", url }) 检查文件体量'], [], {})
  }
}
