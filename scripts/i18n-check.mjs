#!/usr/bin/env node
/**
 * i18n reconciliation: whether dictionary and code line up, and which UI copy still misses t().
 *
 *   node scripts/i18n-check.mjs
 *
 * 英文是源码原文，中文是译文：字典在 src/i18n/zh，键是英文原文、值是中文。
 *
 * Four output sections:
 *   [conflict]   the same English key translated differently across dictionary shards (later
 *                overwrites earlier on merge; needs human adjudication)
 *   [orphan]     keys in the dictionary but not found in code (mostly a mistyped key, or code
 *                changed later without syncing the dictionary)
 *   [unwrapped]  Chinese string literals still in the UI directories (components / lib /
 *                electron) — the list of copy that never entered the dictionary and therefore
 *                still shows Chinese in every language; a line already wrapped in t( does not
 *                count (that is the t() argument itself)
 *   [review]     Chinese leftovers in src/learn, src/ai, src/agent, src/user — these directories
 *                hold many prompts sent to the model (not translated); only file counts are listed
 *                for manual review.
 *
 * Chinese inside comments is ignored. The script is heuristic: neither string nor comment
 * stripping is a full lexer. It is a checklist tool for wiring, not a gate — results need review.
 * Dictionary entries are one per line.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC = join(ROOT, 'src')
const CJK = /[\u4e00-\u9fff]/

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

const norm = (p) => p.replace(/\\/g, '/')
const relToRoot = (f) => norm(f).slice(norm(ROOT).length)

/** Crude comment stripping: whole block comments removed, line comments skip protocol forms like https://. Good enough for reconciliation. */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1')
}

/* ---------- 1. Read the dictionary (one entry per line: 'English key': '中文值',) ---------- */

const dictDir = join(SRC, 'i18n', 'zh')
const byKey = new Map() // English key -> Map(shard file -> Chinese value)
const conflicts = new Set()

const LINE_RE = /^(?:'((?:\\.|[^'])*)'|"((?:\\.|[^"])*)"|([^:'"][^:]*?))\s*:\s*('((?:\\.|[^'])*)'|"((?:\\.|[^"])*)")\s*,?\s*$/

for (const f of walk(dictDir)) {
  const rel = relToRoot(f).replace('src/i18n/zh/', '')
  for (const raw of readFileSync(f, 'utf8').split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('//') || line.startsWith('/*') || line.startsWith('*')) continue
    const m = LINE_RE.exec(line)
    if (!m) continue
    const key = (m[1] ?? m[2] ?? m[3])?.trim()
    const value = m[5] ?? m[6] ?? ''
    // 键是英文原文；只收「值里真的有中文」的条目，跳过未翻译或纯英文值
    if (!key || CJK.test(key) || !CJK.test(value)) continue
    let perFile = byKey.get(key)
    if (!perFile) byKey.set(key, (perFile = new Map()))
    const prev = perFile.get(rel)
    if (prev !== undefined && prev !== value) conflicts.add(key)
    perFile.set(rel, value)
  }
}

/* ---------- 2. Scan source ---------- */

const srcFiles = walk(SRC).filter((f) => !norm(f).includes('/src/i18n/') && !/\.test\./.test(f))
// The electron dictionary files are not counted as corpus: otherwise their own keys would always be "found", and the reconciliation would miss them.
const electronFiles = walk(join(ROOT, 'electron')).filter((f) => !/\/electron\/i18n(-strings)?\.ts$/.test(norm(f)))

const corpus = srcFiles.map((f) => readFileSync(f, 'utf8')).join('\n')
const corpusElectron = electronFiles.map((f) => readFileSync(f, 'utf8')).join('\n')

/**
 * Keys composed at runtime: the code only holds a template (e.g. Tutor persona · Concise), so the
 * expanded string is never searchable. They are not mistyped and are exempt from reconciliation;
 * register new keys of this kind here.
 */
const RUNTIME_COMPOSED = new Set()

const orphans = [...byKey.keys()].filter(
  (k) => !RUNTIME_COMPOSED.has(k) && !corpus.includes(k) && !corpusElectron.includes(k),
)

/** Find Chinese quoted strings in a file that are not wrapped in t(; return count and samples. */
function unwrappedIn(text) {
  const clean = stripComments(text)
  const samples = []
  let count = 0
  const re = /(['"`])((?:\\.|(?!\1).)*?[\u4e00-\u9fff](?:\\.|(?!\1).)*?)\1/g
  let m
  while ((m = re.exec(clean)) !== null) {
    const lineStart = clean.lastIndexOf('\n', m.index) + 1
    const lineEnd = clean.indexOf('\n', m.index)
    const line = clean.slice(lineStart, lineEnd === -1 ? undefined : lineEnd)
    // The t(…) argument itself and import statements are not counted; templates with ${} count (usually parameterized) but get no samples.
    if (/\bt\(/.test(line) || /^\s*import\b/.test(line)) continue
    count++
    if (samples.length < 3 && !m[0].includes('${')) samples.push(m[0].slice(0, 90))
  }
  return { count, samples }
}

const unwrapped = []
const review = []
for (const f of [...srcFiles, ...electronFiles]) {
  const text = readFileSync(f, 'utf8')
  if (!CJK.test(stripComments(text))) continue
  const res = unwrappedIn(text)
  if (res.count === 0) continue
  const rel = relToRoot(f)
  if (/^src\/(components|lib|electron)\//.test(rel)) unwrapped.push({ file: rel, ...res })
  else if (/^src\/(learn|ai|agent|user|run)\//.test(rel)) review.push({ file: rel, count: res.count })
}

unwrapped.sort((a, b) => b.count - a.count)
review.sort((a, b) => b.count - a.count)

/* ---------- 3. Report ---------- */

const p = (s) => process.stdout.write(s + '\n')

p('== i18n 对账（英文原文即键 / 中文为译文）==')
p(`字典键总数: ${byKey.size}`)

if (conflicts.size) {
  p(`\n[conflict] ${conflicts.size} 个键在多个分片里译法不一致:`)
  for (const k of [...conflicts].slice(0, 40)) {
    p(`  ${k}`)
    for (const [file, v] of byKey.get(k)) p(`    ${file}: ${v}`)
  }
} else p('\n[conflict] 无')

if (orphans.length) {
  p(`\n[orphan] ${orphans.length} 个键在代码里找不到（键抄错或代码已改）:`)
  for (const k of orphans.slice(0, 60)) p(`  ${k}`)
  if (orphans.length > 60) p(`  …还有 ${orphans.length - 60} 个`)
} else p('\n[orphan] 无')

p(`\n[unwrapped] 界面目录里中文没走 t() 的文件 ${unwrapped.length} 个:`)
for (const u of unwrapped.slice(0, 60)) {
  p(`  ${u.count}\t${u.file}`)
  for (const s of u.samples) p(`        ${s}`)
}
if (unwrapped.length > 60) p(`  …还有 ${unwrapped.length - 60} 个文件`)

p(`\n[review] 逻辑目录残留（多为发给模型的提示词，人工过目）${review.length} 个文件:`)
for (const r of review.slice(0, 40)) p(`  ${r.count}\t${r.file}`)
if (review.length > 40) p(`  …还有 ${review.length - 40} 个`)