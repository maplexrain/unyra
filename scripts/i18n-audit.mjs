#!/usr/bin/env node
/**
 * i18n 审计：源码里还剩哪些中文。口径——英文原文即键，中文只做 zh 译文；除品牌名外不留中文。
 *
 *   node scripts/i18n-audit.mjs                 # 只报告（默认）
 *   node scripts/i18n-audit.mjs --only=ui-prop  # 只看某一类（可给编号或类别名）
 *   node scripts/i18n-audit.mjs --limit=200     # 每类最多列多少条（默认 40）
 *   node scripts/i18n-audit.mjs --fix-hint      # 每条额外打「zh 词典里同义中文对应的英文键」，供改写参考
 *   node scripts/i18n-audit.mjs --files         # 追加「按文件」直方图
 *   node scripts/i18n-audit.mjs --prefix=src/agent/   # 只看某个路径前缀（分区作业用）
 *
 * 分类（编号稳定，便于 --only）：
 *   1 ui-text        JSX 文本节点里的中文（<div>保存</div>）
 *   2 ui-prop        JSX 属性里的中文（placeholder / title / aria-label / alt / label / tooltip…）
 *   3 ui-call        toast / confirm / notify 一类 UI 函数的字符串实参
 *   4 data-field     对象字面量里的中文显示字段（label / name / title / desc / short / empty…）
 *   5 ui-other       其余中文字面量（JSX 非白名单属性、throw / new Error、任意表达式）
 *   6 cjk-key        t('中文') —— 中文当键（品牌名除外）
 *   7 template-cjk   模板串里带 markdown / HTML 骨架的中文（会渲染成文档正文的那类）
 *   8 missing-zh     代码里 t() 用了、zh 词典却没有的键（中文档回落英文）
 *   9 orphan-zh      zh 词典里有、代码里已无引用的键（只报数量与抽样）
 *  10 electron-ui    electron/ 主进程与 preload 里其余中文（对话框 / 菜单 / 托盘 / 通知 / 报错）
 *  11 electron-missing  electron 的 t() 用了、electron/i18n-strings.ts 却没有的键
 *  12 service-ui     server/ backend/ plugins/ 回给界面的中文（RPC 错误、网页/SVG 片段、插件文案）
 *  13 prompt-cjk     提示词 / 模型指令 / 工具回执里的中文（不进界面，但同样只留英文）
 *  14 builtin-cjk    builtin/ 内置 skill 语料（md/txt）里的中文
 *  15 console-cjk    console.* 里带中文的字面量（日志与诊断，同样只留英文）
 *  16 comment-cjk    源码注释与文档字符串里的中文（本轮不翻，只统计文件数 / 行数）
 *  17 regex-cjk      正则字面量里的中文（解析/识别契约的一部分，同样只留英文）
 *
 * 判定口径：
 * - 覆盖 src/（除 src/i18n）、shared/、electron/（除 i18n 自身）、server/、backend/、plugins/、builtin/。
 * - 1–6 与 10–12 是「进界面」的：英文原文 + `t()` + zh 词典补条。
 * - 13–15 是「不进界面」的：同样改成英文原文，但不进 zh 词典。
 * - 16 只统计不列为待办（注释体积是字符串的几十倍，另开一轮）。
 * - 除第 16 类外，任何一条都不再豁免——不再有「整份文件放行」的清单。
 */
import { build } from 'esbuild'
import { parse as babelParse } from '@babel/parser'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC = join(ROOT, 'src')
const ELECTRON = join(ROOT, 'electron')
const BUILTIN = join(ROOT, 'builtin')
const CJK = /[\u3400-\u9fff]/
const PROMPT_MIN = 120

const argv = process.argv.slice(2)
const only = (argv.find((a) => a.startsWith('--only=')) ?? '').slice('--only='.length)
const limitArg = Number((argv.find((a) => a.startsWith('--limit=')) ?? '').slice('--limit='.length))
const LIMIT = Number.isFinite(limitArg) && limitArg > 0 ? limitArg : 40
const HINT = argv.includes('--fix-hint')
const BY_FILE = argv.includes('--files')
const prefix = (argv.find((a) => a.startsWith('--prefix=')) ?? '').slice('--prefix='.length)

/* ---------------------------------------------------------------- helpers */

function walk(dir, out = [], filter = /\.(ts|tsx)$/) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) {
      if (['node_modules', '.git', 'dist', 'dist-electron'].includes(name)) continue
      walk(p, out, filter)
    } else if (filter.test(name)) out.push(p)
  }
  return out
}

const rel = (p) => p.replace(/\\/g, '/').slice(ROOT.length).replace(/^\//, '')

function parse(text) {
  return babelParse(text, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: true })
}

const SKIP_KEYS = new Set([
  'loc', 'start', 'end', 'range', 'extra', 'leadingComments', 'trailingComments',
  'innerComments', 'comments', 'tokens', 'errors', 'parent',
])

function walkNodes(node, visit, ancestors = []) {
  visit(node, ancestors[ancestors.length - 1] ?? null, ancestors)
  for (const key of Object.keys(node)) {
    if (SKIP_KEYS.has(key)) continue
    const value = node[key]
    if (!value || typeof value !== 'object') continue
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child.type === 'string') walkNodes(child, visit, [...ancestors, node])
    } else if (typeof value.type === 'string') {
      walkNodes(value, visit, [...ancestors, node])
    }
  }
}

function literalText(node) {
  if (!node) return null
  if (node.type === 'StringLiteral') return node.value
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked ?? null
  return null
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length

const inConsole = (ancestors) =>
  ancestors.some(
    (a) =>
      a.type === 'CallExpression' &&
      a.callee.type === 'MemberExpression' &&
      a.callee.object.type === 'Identifier' &&
      a.callee.object.name === 'console',
  )

const COMMENT_LINE = /^\s*(\/\/|\/\*|\*|\*\/|<!--|-->|#\s)/

/** 拆出一段模板串里「代码行」与「注释行」——注入脚本 / 文档模板里的中文注释按注释处理 */
function splitTemplate(raw) {
  const code = []
  const comments = []
  for (const line of raw.split('\n')) (COMMENT_LINE.test(line) ? comments : code).push(line)
  return { code: code.join('\n'), comments: comments.join('\n') }
}

/** 非字符串字面量里的中文：正则字面量、带 ${} 插值的模板串（literalText 对它们返回 null） */
function extraCjk(node, file) {
  if (node.type === 'RegExpLiteral') {
    return CJK.test(node.pattern) ? { value: `/${node.pattern}/`, kind: 'regex' } : null
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length > 0) {
    const raw = node.quasis.map((x) => x.value.cooked ?? '').join(' … ')
    const { code, comments } = splitTemplate(raw)
    if (!CJK.test(code) && CJK.test(comments)) {
      // 模板串里的中文只出现在注释行：计入第 16 类（注释），不算待处理
      commentFiles.add(rel(file))
      commentBlocks++
      commentLines += (comments.match(/^.*[\u3400-\u9fff].*$/gm) ?? []).length || 1
      return null
    }
    return CJK.test(code) ? { value: raw, kind: 'template' } : null
  }
  return null
}

async function importTs(entry) {
  const out = join(tmpdir(), `unyra-i18n-audit-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`)
  await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' })
  return import(pathToFileURL(out).href)
}

/* ---------------------------------------------------------------- 词典 */

const zhMod = await importTs(join(SRC, 'i18n', 'zh', 'index.ts'))
const zhDict = zhMod.zh
const mainMod = await importTs(join(ELECTRON, 'i18n-strings.ts'))
const mainDict = mainMod.default

/** 中文值 → 英文键（唯一命中才给建议） */
function reverseIndex(dict) {
  const zhToEn = new Map()
  const ambiguous = new Set()
  for (const [en, zhValue] of Object.entries(dict)) {
    if (typeof zhValue !== 'string' || !CJK.test(zhValue)) continue
    if (zhToEn.has(zhValue) && zhToEn.get(zhValue) !== en) ambiguous.add(zhValue)
    else zhToEn.set(zhValue, en)
  }
  for (const k of ambiguous) zhToEn.delete(k)
  return zhToEn
}

const zhToEn = reverseIndex(zhDict)
const mainZhToEn = reverseIndex(mainDict)
const hintOf = (text) => zhToEn.get(text) ?? (mainZhToEn.get(text) ? `${mainZhToEn.get(text)} (main)` : undefined)

/* ---------------------------------------------------------------- 口径 */

const UI_PROPS = new Set([
  'placeholder', 'title', 'aria-label', 'aria-description', 'aria-placeholder', 'alt', 'label',
  'tooltip', 'hint', 'confirm', 'confirmText', 'emptyText', 'empty', 'description', 'summary',
  'message', 'desc', 'caption', 'subtitle', 'name', 'value', 'defaultValue', 'suggestedName',
])

const UI_CALLS = new Set([
  'toast', 'onToast', 'showToast', 'pushToast', 'notify', 'notification', 'confirm', 'alert',
  'prompt', 'setToast', 'onError', 'flash', 'warnUser', 'reportError', 'setError', 'onNotify',
  'sendNotification', 'dialog', 'showDialog', 'showMessage',
])

const DISPLAY_FIELDS = new Set([
  'label', 'name', 'title', 'desc', 'description', 'short', 'summary', 'subtitle', 'caption',
  'placeholder', 'hint', 'tooltip', 'empty', 'emptyText', 'message', 'error', 'suggestedName',
  'displayName', 'text', 'unit', 'badge', 'tag', 'note', 'sample', 'example', 'defaultTitle',
])

/** 提示词 / 模型指令 / 工具回执所在的文件（不进界面，但只留英文） */
const PROMPT_PATH = /(?:^|\/)(?:prompts?|skills?|instructions?|system|rubric|rubrics|guides?|playbook|dispatch|brief)(?:\/|\.|-)/i

const buckets = new Map()
const push = (cat, item) => {
  if (!buckets.has(cat)) buckets.set(cat, [])
  buckets.get(cat).push(item)
}

const record = (cat, file, line, ctx, text) => {
  const r = rel(file)
  if (prefix && !r.startsWith(prefix)) return
  push(cat, { file: r, line, ctx, text: text.replace(/\s+/g, ' ').trim().slice(0, 110) })
}

/** 注释统计（第 16 类，只报数） */
const commentFiles = new Set()
let commentBlocks = 0
let commentLines = 0
const countComments = (file, ast) => {
  for (const c of ast.comments ?? []) {
    if (!CJK.test(c.value)) continue
    commentFiles.add(rel(file))
    commentBlocks++
    commentLines += (c.value.match(/^.*[\u3400-\u9fff].*$/gm) ?? []).length || 1
  }
}

/* ---------------------------------------------------------------- 1–6 / 13 / 15：渲染层 + shared */

const rendererFiles = [...walk(SRC).filter((f) => !rel(f).startsWith('src/i18n/')), ...walk(join(ROOT, 'shared'))]
const usedKeys = new Set()

for (const file of rendererFiles) {
  const text = readFileSync(file, 'utf8')
  if (!CJK.test(text)) continue
  let ast
  try {
    ast = parse(text)
  } catch {
    continue
  }
  const r = rel(file)
  const isPromptPath = PROMPT_PATH.test(r)
  countComments(file, ast)

  // t() 的第一个实参（英文键）登记下来，用于第 8 类
  const tArgRanges = []
  walkNodes(ast, (node) => {
    if (node.type !== 'CallExpression') return
    if (node.callee.type !== 'Identifier' || node.callee.name !== 't') return
    const arg = node.arguments[0]
    const value = literalText(arg)
    if (value === null) return
    tArgRanges.push([arg.start, arg.end])
    usedKeys.add(value)
    if (CJK.test(value)) record('cjk-key', file, lineOf(text, arg.start), 't()', value)
  })
  const inT = (node) => tArgRanges.some(([s, e]) => node.start >= s && node.start < e)

  // JSX 文本节点
  walkNodes(ast, (node, parent) => {
    if (node.type !== 'JSXText') return
    const value = node.value.replace(/\s+/g, ' ').trim()
    if (!value || !CJK.test(value)) return
    if (isPromptPath) return record('prompt-cjk', file, lineOf(text, node.start), 'jsx-text', value)
    record('ui-text', file, lineOf(text, node.start), (parent && parent.type) || 'jsx', value)
  })

  walkNodes(ast, (node, parent, ancestors) => {
    const extra = extraCjk(node, file)
    if (extra) {
      if (inConsole(ancestors)) return record('console-cjk', file, lineOf(text, node.start), 'console', extra.value)
      if (isPromptPath || (extra.kind === 'template' && extra.value.length >= PROMPT_MIN)) {
        return record('prompt-cjk', file, lineOf(text, node.start), 'prompt', extra.value)
      }
      return record(extra.kind === 'regex' ? 'regex-cjk' : 'template-cjk', file, lineOf(text, node.start), extra.kind, extra.value)
    }
    const value = literalText(node)
    if (value === null || !CJK.test(value)) return
    if (inT(node)) return
    if (inConsole(ancestors)) return record('console-cjk', file, lineOf(text, node.start), 'console', value)
    const long = value.length >= PROMPT_MIN && value.includes('\n')
    if (isPromptPath || long) return record('prompt-cjk', file, lineOf(text, node.start), 'prompt', value)

    const line = lineOf(text, node.start)
    const p = parent

    // 模板串（带 ${}）里出现 markdown / HTML 骨架：会被渲染成文档正文的那类
    if (node.type === 'TemplateLiteral' && node.expressions.length > 0) {
      const raw = text.slice(node.start, node.end)
      if (CJK.test(raw) && /(^|\n)\s*(#{1,6}\s|<\w+|\||[-*+]\s|\d+\.\s|\*\*)/.test(raw)) {
        record('template-cjk', file, line, 'template', raw)
        return
      }
    }

    if (p && p.type === 'JSXAttribute') {
      const name = p.name.type === 'JSXIdentifier' ? p.name.name : p.name.name?.name ?? '?'
      if (UI_PROPS.has(name)) return record('ui-prop', file, line, name, value)
      return record('ui-other', file, line, `jsx:${name}`, value)
    }
    if (p && p.type === 'CallExpression') {
      const callee = p.callee.type === 'Identifier' ? p.callee.name : p.callee.type === 'MemberExpression' && p.callee.property.type === 'Identifier' ? p.callee.property.name : ''
      if (UI_CALLS.has(callee)) return record('ui-call', file, line, callee || 'call', value)
      return record('ui-other', file, line, `${callee || 'call'}()`, value)
    }
    if (p && p.type === 'ObjectProperty' && !p.computed) {
      const key = p.key.type === 'Identifier' ? p.key.name : p.key.type === 'StringLiteral' ? p.key.value : ''
      if (DISPLAY_FIELDS.has(key)) return record('data-field', file, line, key, value)
      return record('ui-other', file, line, `obj:${key || '?'}`, value)
    }
    if (p && p.type === 'JSXExpressionContainer') return record('ui-text', file, line, 'jsx-expr', value)
    if (p && p.type === 'NewExpression') return record('ui-other', file, line, 'new Error', value)
    if (p && p.type === 'ThrowStatement') return record('ui-other', file, line, 'throw', value)
    record('ui-other', file, line, (p && p.type) || 'expr', value)
  })
}

/* ---------------------------------------------------------------- 8 / 9：缺条与孤立 */

const missingZh = []
for (const key of usedKeys) {
  if (CJK.test(key)) continue
  if (!Object.prototype.hasOwnProperty.call(zhDict, key)) missingZh.push(key)
}
const corpus = rendererFiles.map((f) => readFileSync(f, 'utf8')).join('\n') +
  walk(ELECTRON).filter((f) => !/i18n(-strings)?\.ts$/.test(f.replace(/\\/g, '/'))).map((f) => readFileSync(f, 'utf8')).join('\n')
const orphanZh = Object.keys(zhDict).filter((k) => !corpus.includes(k))

/* ---------------------------------------------------------------- 10 / 11 / 13 / 15：主进程 */

const electronFiles = walk(ELECTRON).filter((f) => !/i18n(-strings)?\.ts$/.test(f.replace(/\\/g, '/')))
const mainUsed = new Set()
for (const file of electronFiles) {
  const text = readFileSync(file, 'utf8')
  if (!CJK.test(text)) continue
  let ast
  try {
    ast = parse(text)
  } catch {
    continue
  }
  const r = rel(file)
  countComments(file, ast)
  const tArgRanges = []
  walkNodes(ast, (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 't') return
    const arg = node.arguments[0]
    const value = literalText(arg)
    if (value === null) return
    tArgRanges.push([arg.start, arg.end])
    mainUsed.add(value)
    if (CJK.test(value)) record('cjk-key', file, lineOf(text, arg.start), 'main t()', value)
  })
  const inT = (node) => tArgRanges.some(([s, e]) => node.start >= s && node.start < e)

  walkNodes(ast, (node, parent, ancestors) => {
    const extra = extraCjk(node, file)
    if (extra) {
      if (inConsole(ancestors)) return record('console-cjk', file, lineOf(text, node.start), 'console', extra.value)
      if (PROMPT_PATH.test(r) || (extra.kind === 'template' && extra.value.length >= PROMPT_MIN)) {
        return record('prompt-cjk', file, lineOf(text, node.start), 'prompt', extra.value)
      }
      return record(extra.kind === 'regex' ? 'regex-cjk' : 'template-cjk', file, lineOf(text, node.start), extra.kind, extra.value)
    }
    const value = literalText(node)
    if (value === null || !CJK.test(value)) return
    if (inT(node)) return
    if (inConsole(ancestors)) return record('console-cjk', file, lineOf(text, node.start), 'console', value)
    const long = value.length >= PROMPT_MIN && value.includes('\n')
    if (PROMPT_PATH.test(r) || long) return record('prompt-cjk', file, lineOf(text, node.start), 'prompt', value)

    const line = lineOf(text, node.start)
    const p = parent
    if (p && p.type === 'ObjectProperty') {
      const key = p.key.type === 'Identifier' ? p.key.name : p.key.type === 'StringLiteral' ? p.key.value : ''
      return record(DISPLAY_FIELDS.has(key) ? 'data-field' : 'electron-ui', file, line, `obj:${key || '?'}`, value)
    }
    if (p && p.type === 'CallExpression') {
      const callee = p.callee.type === 'Identifier' ? p.callee.name : p.callee.type === 'MemberExpression' && p.callee.property.type === 'Identifier' ? p.callee.property.name : ''
      return record('electron-ui', file, line, `${callee || 'call'}()`, value)
    }
    record('electron-ui', file, line, (p && p.type) || 'expr', value)
  })
}

const missingMain = [...mainUsed].filter(
  (k) => !CJK.test(k) && !Object.prototype.hasOwnProperty.call(mainDict, k),
)

/* ---------------------------------------------------------------- 12 / 13 / 15：服务端 / 后端 / 插件 */

const serviceFiles = [
  ...['server', 'backend'].flatMap((d) => walk(join(ROOT, d))),
  ...walk(join(ROOT, 'plugins'), [], /\.(js|mjs|ts)$/),
].filter((f) => !/i18n/.test(f.replace(/\\/g, '/')))
for (const file of serviceFiles) {
  const text = readFileSync(file, 'utf8')
  if (!CJK.test(text)) continue
  let ast
  try {
    ast = parse(text)
  } catch {
    continue
  }
  const r = rel(file)
  countComments(file, ast)
  walkNodes(ast, (node, parent, ancestors) => {
    const extra = extraCjk(node, file)
    if (extra) {
      if (inConsole(ancestors)) return record('console-cjk', file, lineOf(text, node.start), 'console', extra.value)
      if (PROMPT_PATH.test(r) || (extra.kind === 'template' && extra.value.length >= PROMPT_MIN)) {
        return record('prompt-cjk', file, lineOf(text, node.start), 'prompt', extra.value)
      }
      return record(extra.kind === 'regex' ? 'regex-cjk' : 'service-ui', file, lineOf(text, node.start), extra.kind, extra.value)
    }
    const value = literalText(node)
    if (value === null || !CJK.test(value)) return
    if (inConsole(ancestors)) return record('console-cjk', file, lineOf(text, node.start), 'console', value)
    const long = value.length >= PROMPT_MIN && value.includes('\n')
    if (PROMPT_PATH.test(r) || long) return record('prompt-cjk', file, lineOf(text, node.start), 'prompt', value)
    const line = lineOf(text, node.start)
    const p = parent
    let ctx = (p && p.type) || 'expr'
    if (p && p.type === 'ObjectProperty') {
      ctx = `obj:${p.key.type === 'Identifier' ? p.key.name : p.key.value ?? '?'}`
    } else if (p && p.type === 'CallExpression') {
      ctx = `${
        p.callee.type === 'Identifier'
          ? p.callee.name
          : p.callee.type === 'MemberExpression' && p.callee.property.type === 'Identifier'
            ? p.callee.property.name
            : 'call'
      }()`
    } else if (node.type === 'JSXText') {
      ctx = 'jsx'
    }
    record('service-ui', file, line, ctx, value)
  })
}

/* ---------------------------------------------------------------- 14：内置 skill 语料 */

let builtinFiles = 0
let builtinHits = 0
const builtinList = []
for (const file of walk(BUILTIN, [], /\.(md|txt)$/)) {
  const text = readFileSync(file, 'utf8')
  if (!CJK.test(text)) continue
  builtinFiles++
  const n = (text.match(/[\u3400-\u9fff]/g) ?? []).length
  builtinHits += n
  builtinList.push({ file: rel(file), line: 1, ctx: `${n} 个中文字符`, text: '' })
}

/* ---------------------------------------------------------------- 报告 */

const ORDER = [
  ['ui-text', '1 JSX 文本节点里的中文'],
  ['ui-prop', '2 JSX 属性里的中文（placeholder/title/aria-label…）'],
  ['ui-call', '3 toast/confirm 等 UI 函数实参里的中文'],
  ['data-field', '4 对象字面量显示字段里的中文'],
  ['ui-other', '5 其余中文字面量（throw / 报错 / 任意表达式）'],
  ['cjk-key', "6 t('中文')：仍在用中文当键"],
  ['template-cjk', '7 模板串里的中文文档骨架（markdown/HTML）'],
  ['missing-zh', '8 t() 用了但 zh 缺条（中文档回落英文）'],
  ['electron-ui', '10 electron/ 里其余用户可见中文'],
  ['electron-missing', '11 electron t() 缺条'],
  ['service-ui', '12 server/backend/plugins 回给界面的中文'],
  ['prompt-cjk', '13 提示词 / 模型指令 / 工具回执里的中文'],
  ['builtin-cjk', '14 builtin/ 内置 skill 语料里的中文'],
  ['console-cjk', '15 console.* 日志与诊断里的中文'],
  ['regex-cjk', '17 正则字面量里的中文（解析/识别契约）'],
  ['orphan-zh', '9 zh 词典里有、代码已无引用的孤立键'],
]

const p = (s) => console.log(s)
p('== i18n 审计（英文原文即键 / 中文为译文 / 除品牌名外不留中文）==')
p(`字典：渲染层 zh ${Object.keys(zhDict).length} 键 / 主进程 ${Object.keys(mainDict).length} 键`)
p(`扫描：renderer ${rendererFiles.length} 文件、electron ${electronFiles.length} 文件、builtin ${builtinFiles} 个含中文 md`)
p('')

const counts = {}
for (const [cat] of ORDER) counts[cat] = (buckets.get(cat) ?? []).length
counts['missing-zh'] = missingZh.length
counts['electron-missing'] = missingMain.length
counts['builtin-cjk'] = builtinFiles
counts['orphan-zh'] = orphanZh.length

p('分类计数')
for (const [cat, title] of ORDER) {
  const n = counts[cat]
  const flag = cat === 'orphan-zh' ? '（只报数量与抽样）' : ''
  p(`  ${String(n).padStart(5)}  ${title}${flag}`)
}
p('')

if (BY_FILE) {
  const flow = new Map()
  for (const [cat] of ORDER) {
    if (cat === 'missing-zh' || cat === 'electron-missing' || cat === 'orphan-zh') continue
    for (const it of buckets.get(cat) ?? []) flow.set(it.file, (flow.get(it.file) ?? 0) + 1)
  }
  p('按文件（1–7、10–15 合计，倒序）：')
  for (const [f, n] of [...flow.entries()].sort((a, b) => b[1] - a[1])) p(`  ${String(n).padStart(4)}  ${f}`)
  p('')
}

for (const [cat, title] of ORDER) {
  if (only && only !== cat && !title.startsWith(only)) continue
  if (cat === 'missing-zh') {
    p(`[${cat}] ${title}：${missingZh.length}`)
    for (const k of missingZh.slice(0, LIMIT)) p(`   ?  ${k.slice(0, 100)}`)
    if (missingZh.length > LIMIT) p(`   …还有 ${missingZh.length - LIMIT}`)
    p('')
    continue
  }
  if (cat === 'electron-missing') {
    p(`[${cat}] ${title}：${missingMain.length}`)
    for (const k of missingMain.slice(0, LIMIT)) p(`   ?  ${k.slice(0, 100)}`)
    if (missingMain.length > LIMIT) p(`   …还有 ${missingMain.length - LIMIT}`)
    p('')
    continue
  }
  if (cat === 'orphan-zh') {
    p(`[${cat}] ${title}：${orphanZh.length}`)
    for (const k of orphanZh.slice(0, Math.min(LIMIT, 20))) p(`   •  ${k.slice(0, 100)}`)
    p('')
    continue
  }
  if (cat === 'builtin-cjk') {
    p(`[${cat}] ${title}：${builtinFiles} 个文件 / 约 ${builtinHits} 个中文字符`)
    for (const it of builtinList.slice(0, LIMIT)) p(`   ${it.file}  ${it.ctx}`)
    p('')
    continue
  }
  const items = buckets.get(cat) ?? []
  if (items.length === 0) continue
  p(`[${cat}] ${title}：${items.length}`)
  const byFile = new Map()
  for (const it of items) byFile.set(it.file, (byFile.get(it.file) ?? 0) + 1)
  const top = [...byFile.entries()].sort((a, b) => b[1] - a[1])
  p(`   文件 ${byFile.size} 个，最多：${top.slice(0, 8).map(([f, n]) => `${f}(${n})`).join(' ')}`)
  for (const it of items.slice(0, LIMIT)) {
    const hint = HINT ? (hintOf(it.text) ?? '') : ''
    p(`   ${it.file}:${it.line}  [${it.ctx}]  ${it.text}${hint ? `   → ${hint}` : ''}`)
  }
  if (items.length > LIMIT) p(`   …还有 ${items.length - LIMIT} 条（--limit 调大）`)
  p('')
}

p('[16] 注释与文档字符串（本轮不翻，只统计）：')
p(`   含中文注释：${commentFiles.size} 个文件 / ${commentBlocks} 处 / 约 ${commentLines} 行`)
p('')
p(`合计需处理（1–8、10–15、17）：${['ui-text', 'ui-prop', 'ui-call', 'data-field', 'ui-other', 'cjk-key', 'template-cjk', 'electron-ui', 'service-ui', 'prompt-cjk', 'builtin-cjk', 'console-cjk', 'regex-cjk']
  .reduce((a, c) => a + (buckets.get(c) ?? []).length, 0) + missingZh.length + missingMain.length} 处`)
