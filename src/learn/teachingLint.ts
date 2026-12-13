/**
 * 教学文档写入前的轻量体检。
 *
 * 只做「写得成、但渲染会坏」的静态提醒，不阻断写入：
 * - 已知结构化组件写成裸标签，没包 ```component 围栏；
 * - 公式定界符用了 \(..\) / \[..\]，或 $ 数量不成对、$$ 块没闭合。
 *
 * 这些错误在 node.create / node.update 的回执里以 warnings / diagnostics 出现。
 * 真正的合法性仍由 latexDamageError 等硬校验负责；这里宁可多提醒一句，
 * 也不要把 agent 已经写好的正文整篇打回。
 */

/** 与 componentBlock/registry 的内置 tag 保持一致；外部组件无法静态枚举，不在此列。 */
const BUILTIN_COMPONENT_TAGS = new Set([
  'Notice',
  'Compare',
  'Formula',
  'Steps',
  'Pipeline',
  'Stat',
  'Concept',
  'Breakdown',
  'Quiz',
  'Plot',
  'Chart',
  'AIQA',
  'Videos',
  'Quote',
  'Pisc',
])

interface PlainText {
  /** 去掉围栏代码块与行内代码后的正文，保留换行以便报行号 */
  text: string
}

/** 把代码块和行内代码替换成空白，避免把示例里的标签/美元符误报 */
function stripCode(teaching: string): PlainText {
  const lines = teaching.split(/\r?\n/)
  const out: string[] = []
  let fenceChar = ''
  let fenceLen = 0

  for (const line of lines) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)/)
    if (!fenceChar) {
      if (m) {
        fenceChar = m[1][0]
        fenceLen = m[1].length
        out.push('')
      } else {
        out.push(line)
      }
      continue
    }
    // 围栏内：整行抹掉；闭合标记必须同字符且不短于开启标记
    if (m && m[1][0] === fenceChar && m[1].length >= fenceLen) {
      fenceChar = ''
      fenceLen = 0
    }
    out.push('')
  }

  return { text: out.join('\n').replace(/`+[^`\n]*`+/g, (s) => ' '.repeat(s.length)) }
}

function lineOf(text: string, index: number): number {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++
  return line
}

/** 返回给 agent 看的提醒；空数组表示没发现明显格式问题 */
export function teachingWarnings(teaching: string): string[] {
  if (!teaching.trim()) return []
  const { text } = stripCode(teaching)
  const warnings: string[] = []

  // 1) 裸组件标签：只报内置组件，避免把普通 HTML / 数学尖括号当组件
  const bareTags = new Map<string, number>()
  for (const m of text.matchAll(/<([A-Z][A-Za-z0-9]*)(?=[\s/>])/g)) {
    const tag = m[1]
    if (!BUILTIN_COMPONENT_TAGS.has(tag) || bareTags.has(tag)) continue
    bareTags.set(tag, lineOf(text, m.index ?? 0))
  }
  for (const [tag, line] of bareTags) {
    warnings.push(
      `第 ${line} 行 <${tag}> 没有包在 \`\`\`component 围栏里；裸标签不会渲染成组件。` +
        '用 ```component 包住整段组件标签后再写入。',
    )
  }

  // 2) 公式定界符：\(...\) / \[...\] 不是本项目的公式语法
  const latexDelim = text.match(/\\[\[(]/)
  if (latexDelim) {
    warnings.push(
      `第 ${lineOf(text, latexDelim.index ?? 0)} 行出现 \\[ 或 \\( 公式定界符；本项目只认 $...$（行内）与 $$...$$（独立成行）。`,
    )
  }

  // 3) $ / $$ 配对：忽略转义的 \$
  let dollarCount = 0
  let doubleDollarCount = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '$') continue
    let backslashes = 0
    for (let j = i - 1; j >= 0 && text[j] === '\\'; j--) backslashes++
    if (backslashes % 2 === 1) continue
    dollarCount++
    if (text[i + 1] === '$') {
      doubleDollarCount++
      i++
    }
  }
  if (doubleDollarCount % 2 === 1) {
    warnings.push('正文里的 $$ 块没有闭合：独立公式必须成对出现。')
  }
  if (dollarCount % 2 === 1) {
    warnings.push(`正文里未转义的 $ 共 ${dollarCount} 个，数量为奇数；行内公式必须成对。`)
  }

  return [...new Set(warnings)]
}
