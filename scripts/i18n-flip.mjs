#!/usr/bin/env node
/**
 * i18n 反转：把「中文原文即键 + en 字典」翻成「英文原文即键 + zh 字典」。
 *
 * 反转前：源码写 `t('保存')`，`src/i18n/en/*` 是 `保存: 'Save'`，zh 档直接返回原文。
 * 反转后：源码写 `t('Save')`，`src/i18n/zh/*` 是 `'Save': '保存'`，en 档直接返回原文。
 *
 * 脚本做四件事：
 *   1. 读现有 en 字典，建立 zh→en 对照（顺带报告「多个中文键撞同一个英文译文」的冲突）。
 *   2. 按 Babel AST 把 `t('中文')` 的第一个实参换成对应英文（只动字面量，不动拼接）。
 *   3. 把 `src/i18n/en/*.ts` 每个分片的键值对互换，写成 `src/i18n/zh/*.ts`（注释与分节保留）。
 *   4. 同样互换 `electron/i18n-strings.ts`；测试目录里等于字典键的中文字面量一并换成英文。
 *
 * 用法：
 *   node scripts/i18n-flip.mjs                 # 只报告，不落盘
 *   node scripts/i18n-flip.mjs --apply         # 执行反转（会写文件，建议先提交）
 *   node scripts/i18n-flip.mjs --check         # 反转后自检：t() 里还有没有残留中文
 *   node scripts/i18n-flip.mjs --apply --tests # 连测试目录一起翻（--apply 默认也翻）
 *
 * 设计取舍：
 * - 只认「文件里从 i18n 模块 import 了 t」的位置，避免把同名局部函数（事件参数、模板变量）误伤。
 * - 模板串带 ${} 的不动：那种键是运行时拼出来的，反转需要人工判断，列进报告。
 * - 反查不到的键（源码写了中文但字典没译）原样保留并列出——那是待补译的真实缺口，脚本不猜、不机翻。
 * - 撞车（两个中文键译成同一个英文）保留字典里先出现的那条，其余列进报告。
 */
import { build } from 'esbuild'
import { parse as babelParse } from '@babel/parser'
import { mkdirSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC = join(ROOT, 'src')
const I18N_DIR = join(SRC, 'i18n')
const EN_DIR = join(I18N_DIR, 'en')
const ZH_DIR = join(I18N_DIR, 'zh')
const CJK = /[\u3400-\u9fff]/

const argv = new Set(process.argv.slice(2))
const APPLY = argv.has('--apply')
const CHECK = argv.has('--check')
const WITH_TESTS = argv.has('--tests') || APPLY

if (APPLY && !argv.has('--electron-sites') && !argv.has('--data-sites') && !argv.has('--dedupe-zh') && !existsSync(join(EN_DIR, 'index.ts'))) {
  console.error('src/i18n/en 已经不存在：反转执行过了，不需要再跑 --apply。用 --check 看残留。')
  process.exit(1)
}

/* ---------------------------------------------------------------- helpers */

function walk(dir, out = [], filter = /\.(ts|tsx)$/) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '.git' || name === 'dist' || name === 'dist-electron') continue
      walk(p, out, filter)
    } else if (filter.test(name)) out.push(p)
  }
  return out
}

const rel = (p) => p.replace(/\\/g, '/').slice(ROOT.length).replace(/^\//, '')

function parse(text) {
  return babelParse(text, { sourceType: 'module', plugins: ['typescript', 'jsx'] })
}

const SKIP_KEYS = new Set([
  'loc',
  'start',
  'end',
  'range',
  'extra',
  'leadingComments',
  'trailingComments',
  'innerComments',
  'comments',
  'tokens',
  'errors',
  'parent',
])

function walkNodes(node, visit) {
  visit(node)
  for (const key of Object.keys(node)) {
    if (SKIP_KEYS.has(key)) continue
    const value = node[key]
    if (!value || typeof value !== 'object') continue
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child.type === 'string') walkNodes(child, visit)
      }
    } else if (typeof value.type === 'string') {
      walkNodes(value, visit)
    }
  }
}

/** 单引号字面量输出：转义反斜杠、单引号、换行与控制字符 */
function quote(s) {
  const body = s
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
  return `'${body}'`
}

/** 字面量节点的文本值（普通字符串 / 无插值模板），否则 null */
function literalText(node) {
  if (!node) return null
  if (node.type === 'StringLiteral') return node.value
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked ?? null
  return null
}

/** 文件是否从 i18n 模块导入了 t */
function importsT(ast) {
  for (const st of ast.program.body) {
    if (st.type !== 'ImportDeclaration') continue
    if (!/i18n/.test(st.source.value)) continue
    for (const spec of st.specifiers) {
      if (spec.type !== 'ImportSpecifier') continue
      const imported = spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value
      if (imported === 't') return true
    }
  }
  return false
}

/** 应用改动：(start, end, content) 覆盖区间；按位置降序写回，避免位移 */
function applyEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => b.start - a.start)
  let out = text
  for (const e of sorted) out = out.slice(0, e.start) + e.content + out.slice(e.end)
  return out
}

/* ---------------------------------------------------------------- 1. 读字典 */

async function importTs(entry) {
  const out = join(tmpdir(), `unyra-i18n-flip-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`)
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: out,
    logLevel: 'error',
  })
  return import(pathToFileURL(out).href)
}

// 反转跑过一次后 en 目录就没了：--check / --electron-sites 仍要能用，所以只有存在时才加载
const enEntry = join(EN_DIR, 'index.ts')
const hasEnDict = existsSync(enEntry)
const rendererMod = hasEnDict ? await importTs(enEntry) : { en: {} }
const enDict = rendererMod.en
const mainMod = await importTs(join(ROOT, 'electron', 'i18n-strings.ts'))
const mainDict = mainMod.default

const lookupZh = (value) =>
  Object.prototype.hasOwnProperty.call(enDict, value) ? enDict[value] : undefined

/** 统计「多个中文键撞同一个英文译文」的冲突：反转后 zh 档只能给出一条 */
function invert(dict) {
  const rev = new Map()
  const conflicts = []
  let same = 0
  for (const [zh, en] of Object.entries(dict)) {
    if (typeof en !== 'string' || !en.trim()) continue
    if (!CJK.test(zh)) continue
    if (en === zh) {
      same++
      continue
    }
    const prev = rev.get(en)
    if (prev === undefined) rev.set(en, zh)
    else if (prev !== zh) conflicts.push({ en, kept: prev, dropped: zh })
  }
  return { rev, conflicts, same }
}

const renderer = invert(enDict)
const main = invert(mainDict)

/* ---------------------------------------------------------------- 2. 源码里的 t() */

const report = {
  files: 0,
  tLiterals: 0,
  flipped: 0,
  missing: new Map(),
  templates: [],
  unwrapped: [],
  testFiles: 0,
  testFlipped: 0,
  testUnmatched: 0,
}

const srcFiles = walk(SRC).filter((f) => !f.includes(join('i18n', 'en')) && !f.includes(join('i18n', 'zh')))
const written = new Map()

for (const file of srcFiles) {
  const text = readFileSync(file, 'utf8')
  if (!CJK.test(text)) continue
  const ast = parse(text)
  report.files++

  const hasT = importsT(ast)
  const edits = []

  walkNodes(ast, (node) => {
    if (node.type !== 'CallExpression') return
    if (node.callee.type !== 'Identifier' || node.callee.name !== 't') return
    if (!hasT) return
    const arg = node.arguments[0]
    if (!arg) return
    const value = literalText(arg)
    if (value === null) {
      if (arg.type === 'TemplateLiteral' && CJK.test(text.slice(arg.start, arg.end))) {
        report.templates.push(`${rel(file)}: ${text.slice(arg.start, arg.end).replace(/\s+/g, ' ').slice(0, 80)}`)
      }
      return
    }
    if (!CJK.test(value)) return
    report.tLiterals++
    const english = lookupZh(value)
    if (english === undefined) {
      report.missing.set(value, (report.missing.get(value) ?? 0) + 1)
      return
    }
    edits.push({ start: arg.start, end: arg.end, content: quote(english) })
  })

  if (edits.length > 0) {
    report.flipped += edits.length
    written.set(file, applyEdits(text, edits))
  }

  // 未接入 t() 的中文界面字面量（组件 / lib 目录）
  const r = rel(file)
  if (/^src\/(components|lib)\//.test(r)) {
    const wrapped = []
    walkNodes(ast, (node) => {
      if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 't') {
        const arg = node.arguments[0]
        if (arg) wrapped.push([arg.start, arg.end])
      }
    })
    let count = 0
    const samples = []
    walkNodes(ast, (node) => {
      const value = literalText(node)
      if (value === null || !CJK.test(value)) return
      if (wrapped.some(([s, e]) => node.start >= s && node.start < e)) return
      count++
      if (samples.length < 3) samples.push(value.slice(0, 60))
    })
    if (count > 0) report.unwrapped.push({ file: r, count, samples })
  }
}

/* ---------------------------------------------------------------- 3. 字典分片互换 */

function flipDictSource(text) {
  const ast = parse(text)
  const edits = []
  let pairs = 0
  let dropped = 0
  let dupes = 0
  const seen = new Set()
  walkNodes(ast, (node) => {
    if (node.type !== 'ObjectProperty' || node.computed) return
    const keyNode = node.key
    const key =
      keyNode.type === 'Identifier' ? keyNode.name : keyNode.type === 'StringLiteral' ? keyNode.value : null
    const value = literalText(node.value)
    if (key === null || value === null) return
    if (!CJK.test(key)) return
    if (!value.trim() || value === key) {
      dropped++
      return
    }
    // 属性自带的尾逗号一起吃掉，统一由替换文本补
    let end = node.end
    const m = /^\s*,/.exec(text.slice(end))
    if (m) end += m[0].length
    // 同一分片内「两个中文键撞同一个英文」会变成重复键（对象字面量重复键是编译错误）：只留第一条
    if (seen.has(value)) {
      dupes++
      const lineStart = text.lastIndexOf('\n', node.start) + 1
      const lineEnd = text.indexOf('\n', end)
      edits.push({ start: lineStart, end: lineEnd === -1 ? end : lineEnd + 1, content: '' })
      return
    }
    seen.add(value)
    pairs++
    edits.push({ start: node.start, end, content: `${quote(value)}: ${quote(key)},` })
  })
  if (edits.length === 0) return null
  return { text: applyEdits(text, edits), pairs, dropped, dupes }
}

// 工作树是 CRLF（Windows + autocrlf），注释结尾的换行两种都要认
const BLOCK_COMMENT_RE = /^\/\*\*[\s\S]*?\*\/\r?\n/

function retitleHeader(text, header) {
  const m = BLOCK_COMMENT_RE.exec(text)
  return m ? header + text.slice(m[0].length) : header + text
}

const zhHeader = (name) => `/**
 * 中文词典分片（${name}）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
`

const shardOut = new Map()
let dictPairs = 0
let dictDupes = 0
for (const file of hasEnDict ? walk(EN_DIR) : []) {
  const name = file.slice(dirname(file).length + 1)
  if (name === 'index.ts') continue
  const flipped = flipDictSource(readFileSync(file, 'utf8'))
  if (!flipped) continue
  dictPairs += flipped.pairs
  dictDupes += flipped.dupes
  shardOut.set(name, retitleHeader(flipped.text, zhHeader(name)))
}

/* ---------------------------------------------------------------- 4. electron 字典互换 */

const mainDictPath = join(ROOT, 'electron', 'i18n-strings.ts')
const mainFlip = flipDictSource(readFileSync(mainDictPath, 'utf8'))

/* ---------------------------------------------------------------- 5. 测试目录字面量 */

const testFiles = walk(join(ROOT, 'tests'))
const testWrites = new Map()
for (const file of testFiles) {
  const text = readFileSync(file, 'utf8')
  if (!CJK.test(text)) continue
  report.testFiles++
  if (!WITH_TESTS) continue
  const ast = parse(text)
  const edits = []
  walkNodes(ast, (node) => {
    const value = literalText(node)
    if (value === null || !CJK.test(value)) return
    const english = lookupZh(value)
    if (english === undefined) {
      report.testUnmatched++
      return
    }
    edits.push({ start: node.start, end: node.end, content: quote(english) })
  })
  if (edits.length > 0) {
    report.testFlipped += edits.length
    testWrites.set(file, applyEdits(text, edits))
  }
}

/* ---------------------------------------------------------------- 6. 主进程调用点（--electron-sites） */

/**
 * 主进程字典已被第 4 步互换过一遍，这里按「值（中文）→ 键（英文）」反查，
 * 把 electron/** 里还没翻的 t('中文') 调用点补上。分开成一个模式，
 * 是因为主进程与渲染层是两张独立的表，不能混用同一份反查表。
 */
if (argv.has('--electron-sites')) {
  const zhToEn = new Map()
  for (const [en, zhValue] of Object.entries(mainDict)) {
    if (typeof zhValue === 'string' && CJK.test(zhValue) && !zhToEn.has(zhValue)) zhToEn.set(zhValue, en)
  }
  let flipped = 0
  let missing = 0
  const samples = []
  for (const file of walk(join(ROOT, 'electron'))) {
    if (/i18n-strings\.ts$/.test(file.replace(/\\/g, '/'))) continue
    const text = readFileSync(file, 'utf8')
    if (!CJK.test(text)) continue
    const ast = parse(text)
    if (!importsT(ast)) continue
    const edits = []
    walkNodes(ast, (node) => {
      if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 't') return
      const value = literalText(node.arguments[0])
      if (value === null || !CJK.test(value)) return
      const en = zhToEn.get(value)
      if (en === undefined) {
        missing++
        if (samples.length < 20) samples.push(`${rel(file)}: ${value.slice(0, 50)}`)
        return
      }
      edits.push({ start: node.arguments[0].start, end: node.arguments[0].end, content: quote(en) })
    })
    if (edits.length > 0) {
      flipped += edits.length
      if (APPLY) writeFileSync(file, applyEdits(text, edits))
    }
  }
  console.log(`[electron] 主进程 t('中文') 调用点：可翻 ${flipped} 处，字典查不到 ${missing} 处`)
  for (const s of samples) console.log(`  ${s}`)
  process.exit(0)
}

/* ---------------------------------------------------------------- 6c. 去重（--dedupe-zh） */

/**
 * 反转时「多个中文键撞同一个英文」会去重，但只在同一个分片内部去重；跨分片会出现同一英文键
 * 携带两份不同中文（如 'Start' 既是「启动」又是「开考」），谁生效取决于聚合入口的 spread 顺序。
 * 这一步按 zh/index.ts 的 import 顺序保留第一次出现的条目，删掉后面的重复键，并列出被删掉的
 * 中文——语义确实不同的（考卷的「开考」）应当改用独立英文键（'Start exam'），而不是共用一个。
 *
 *   node scripts/i18n-flip.mjs --dedupe-zh --apply
 */
if (argv.has('--dedupe-zh')) {
  const indexPath = join(ZH_DIR, 'index.ts')
  const indexText = readFileSync(indexPath, 'utf8')
  const shards = [...indexText.matchAll(/from '\.\/([^']+)'/g)].map((m) => m[1])
  const owner = new Map()
  const dropped = []
  for (const shard of shards) {
    const file = join(ZH_DIR, `${shard}.ts`)
    const text = readFileSync(file, 'utf8')
    const ast = parse(text)
    const edits = []
    for (const node of ast.program.body) {
      const decl =
        node.type === 'ExportDefaultDeclaration'
          ? node.declaration
          : node.type === 'VariableDeclaration'
            ? node.declarations?.[0]?.init
            : null
      const obj = decl && decl.type === 'ObjectExpression' ? decl : null
      if (!obj) continue
      for (const prop of obj.properties) {
        if (prop.type !== 'ObjectProperty') continue
        const key = literalText(prop.key)
        if (key === null) continue
        const value = literalText(prop.value)
        if (!owner.has(key)) {
          owner.set(key, { shard, value })
          continue
        }
        const first = owner.get(key)
        dropped.push(`${key}  ${first.shard}=${first.value}  ⊃  ${shard}=${value}`)
        // 整行删除（属性独占一行时连换行一起删），否则只删属性与尾逗号
        const lineStart = text.lastIndexOf('\n', prop.start) + 1
        const lineEnd = text.indexOf('\n', prop.end)
        const ownLine = text.slice(lineStart, prop.start).trim() === ''
        const onlyProp = text.slice(prop.end, lineEnd < 0 ? text.length : lineEnd).replace(/,\s*$/, '').trim() === ''
        edits.push(
          ownLine && onlyProp && lineEnd >= 0
            ? { start: lineStart, end: lineEnd + 1, content: '' }
            : { start: prop.start, end: text[prop.end] === ',' ? prop.end + 1 : prop.end, content: '' },
        )
      }
    }
    if (edits.length > 0) {
      if (APPLY) writeFileSync(file, applyEdits(text, edits))
    }
  }
  console.log(`[dedupe-zh] 保留唯一键 ${owner.size} 个，重复条目 ${dropped.length} 条`)
  for (const item of dropped) console.log(`  - ${item}`)
  process.exit(0)
}

/* ---------------------------------------------------------------- 6b. 数据表（--data-sites） */

/**
 * 有些「数据」其实是给人看的显示文案：内置 agent 名、策略类别与选项、工作流的展示名与参数说明
 * ——它们以中文常量存在，显示时再经 t() 翻成英文。反转之后英文是原文，这些常量必须先是英文。
 *
 * 这一步拿中文词典反过来查（值 → 键），把指定数据文件里「整串正好是某条中文译文」的字面量
 * 换回英文键。只在唯一命中时替换：同一个中文值对应多个英文键时跳过并列出来，交人工判断。
 *
 *   node scripts/i18n-flip.mjs --data-sites --apply
 */
if (argv.has('--data-sites')) {
  const zhMod = await importTs(join(ZH_DIR, 'index.ts'))
  const zhDict = zhMod.zh
  const zhToEn = new Map()
  const ambiguous = new Set()
  for (const [en, zhValue] of Object.entries(zhDict)) {
    if (typeof zhValue !== 'string' || !CJK.test(zhValue)) continue
    if (zhToEn.has(zhValue) && zhToEn.get(zhValue) !== en) ambiguous.add(zhValue)
    else zhToEn.set(zhValue, en)
  }
  for (const key of ambiguous) zhToEn.delete(key)

  const targets = [
    'src/agent/workflow/display.ts',
    'src/agent/persona.ts',
    'src/agent/docFormat.ts',
    'src/agent/strategy.ts',
  ].map((relPath) => join(ROOT, relPath))

  let flipped = 0
  const unmatched = []
  for (const file of targets) {
    const text = readFileSync(file, 'utf8')
    const ast = parse(text)
    const edits = []
    walkNodes(ast, (node) => {
      const value = literalText(node)
      if (value === null || !CJK.test(value)) return
      // 只处理「整串就是一个显示文案」的字面量；长段落（提示词 / 描述句里夹中文）不动
      const en = zhToEn.get(value)
      if (en === undefined) {
        if (value.length <= 24) unmatched.push(`${rel(file)}: ${value}`)
        return
      }
      edits.push({ start: node.start, end: node.end, content: quote(en) })
    })
    if (edits.length > 0) {
      flipped += edits.length
      if (APPLY) writeFileSync(file, applyEdits(text, edits))
    }
  }
  console.log(`[data-sites] 显示文案字面量：可换成英文 ${flipped} 处（${ambiguous.size} 个中文值有多个英文候选，已跳过）`)
  for (const item of unmatched.slice(0, 40)) console.log(`  未匹配  ${item}`)
  if (unmatched.length > 40) console.log(`  …还有 ${unmatched.length - 40}`)
  process.exit(0)
}

/* ---------------------------------------------------------------- 7. 自检 */

if (CHECK) {
  const left = []
  for (const file of walk(SRC)) {
    if (file.includes(join('i18n', 'zh'))) continue
    const text = readFileSync(file, 'utf8')
    if (!CJK.test(text)) continue
    const ast = parse(text)
    if (!importsT(ast)) continue
    walkNodes(ast, (node) => {
      if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 't') return
      const value = literalText(node.arguments[0])
      if (value !== null && CJK.test(value)) left.push(`${rel(file)}: t(${quote(value)})`)
    })
  }
  console.log(`[check] t() 里仍有中文的调用点：${left.length}`)
  for (const item of left.slice(0, 40)) console.log(`  ${item}`)
  if (left.length > 40) console.log(`  …还有 ${left.length - 40}`)
  process.exit(left.length === 0 ? 0 : 1)
}

/* ---------------------------------------------------------------- 7. 落盘 + 报告 */

if (APPLY) {
  for (const [file, text] of written) writeFileSync(file, text)
  for (const [file, text] of testWrites) writeFileSync(file, text)
  mkdirSync(ZH_DIR, { recursive: true })
  for (const [name, text] of shardOut) writeFileSync(join(ZH_DIR, name), text)
  if (mainFlip) writeFileSync(mainDictPath, mainFlip.text)
}

const p = (s) => console.log(s)
p(`== i18n 反转${APPLY ? '（已写盘）' : '（演练，未写盘）'} ==`)
p(`对照表：渲染层 ${renderer.rev.size} 条 / 主进程 ${main.rev.size} 条`)
p(`源码：${report.files} 个含中文文件，${report.tLiterals} 个 t('中文') 调用点，可翻 ${report.flipped} 个`)
p(`字典分片：${shardOut.size} 个可写分片、${dictPairs} 条键值对、去重 ${dictDupes} 条${APPLY ? '（已写盘）' : ''}`)
if (report.missing.size) {
  const total = [...report.missing.values()].reduce((a, b) => a + b, 0)
  p(`\n[missing] ${report.missing.size} 个中文键没有译文（${total} 处，反转后仍显示中文）：`)
  const sorted = [...report.missing.entries()].sort((a, b) => b[1] - a[1])
  for (const [key, n] of sorted.slice(0, 60)) p(`  ${n}×  ${key.slice(0, 80)}`)
  if (sorted.length > 60) p(`  …还有 ${sorted.length - 60} 个`)
}
if (renderer.conflicts.length) {
  p(`\n[conflict] ${renderer.conflicts.length} 个英文译文对应多个中文键（保留先出现的）：`)
  for (const c of renderer.conflicts.slice(0, 30)) p(`  ${c.en}  ←  ${c.kept}  /  ${c.dropped}`)
  if (renderer.conflicts.length > 30) p(`  …还有 ${renderer.conflicts.length - 30}`)
}
if (report.templates.length) {
  p(`\n[template] ${report.templates.length} 个带 \${} 的 t() 模板串需要人工反转：`)
  for (const item of report.templates.slice(0, 30)) p(`  ${item}`)
  if (report.templates.length > 30) p(`  …还有 ${report.templates.length - 30}`)
}
if (report.unwrapped.length) {
  const total = report.unwrapped.reduce((a, b) => a + b.count, 0)
  p(`\n[unwrapped] ${report.unwrapped.length} 个界面文件有 ${total} 处中文没走 t()（反转后仍是中文）：`)
  const sorted = [...report.unwrapped].sort((a, b) => b.count - a.count)
  for (const u of sorted.slice(0, 40)) p(`  ${u.count}\t${u.file}  ${u.samples.join(' | ')}`)
  if (sorted.length > 40) p(`  …还有 ${sorted.length - 40} 个文件`)
}
p(
  `\n测试目录：${report.testFiles} 个含中文文件，翻写字面量 ${report.testFlipped} 处，查不到的中文字面量 ${report.testUnmatched} 处`,
)
if (APPLY) {
  rmSync(EN_DIR, { recursive: true, force: true })
  p(`\n已删除 ${rel(EN_DIR)}（英文即原文，不再需要英文词典）。下一步：改 t() 语义、默认语言与 aiLocale 基线。`)
}