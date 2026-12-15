/**
 * `tabular` family → HTML tables.
 *
 * A LaTeX table's skeleton has only three parts: column spec (`{lcr}` / `p{3cm}`), row separator
 * `\\`, column separator `&`. Horizontal rules (`\hline`, the three booktabs rules) are not drawn;
 * they act as a 'header ends here' signal: the first data row directly under a rule is the header.
 *
 * Cell content goes through inline conversion (inline.ts), so formulas, bold and links inside cells
 * still work; unrecognized constructs (layout commands beyond `\multicolumn`) follow the inline
 * fallback rules.
 */
import type { Ctx } from './context'
import { renderInline } from './inline'
import {
  findEnvEnd,
  readCommandName,
  readGroup,
  readOptionalGroup,
  skipWhitespace,
} from './scanner'

/** Block-level table rule: record 'a horizontal rule is here' when hit, and strip it from cell text */
const RULE_COMMANDS = new Set(['hline', 'toprule', 'midrule', 'bottomrule', 'cline', 'cmidrule', 'hdashline', 'Xhline', 'addlinespace'])

function parseColumnSpec(spec: string): ('left' | 'center' | 'right')[] {
  const cols: ('left' | 'center' | 'right')[] = []
  let i = 0
  while (i < spec.length) {
    const c = spec[i]
    if (c === 'l') {
      cols.push('left')
      i++
    } else if (c === 'c') {
      cols.push('center')
      i++
    } else if (c === 'r') {
      cols.push('right')
      i++
    } else if (c === 'p' || c === 'm' || c === 'b') {
      cols.push('left')
      const group = readGroup(spec, skipWhitespace(spec, i + 1))
      i = group ? group.end : i + 1
    } else if (c === '@' || c === '!' || c === '>') {
      const group = readGroup(spec, skipWhitespace(spec, i + 1))
      i = group ? group.end : i + 1
    } else if (c === '*') {
      // `*{3}{c}`: repeat the following column spec; skipped here only, not expanded (expansion does not affect column alignment)
      const times = readGroup(spec, skipWhitespace(spec, i + 1))
      const inner = times ? readGroup(spec, skipWhitespace(spec, times.end)) : null
      i = inner ? inner.end : i + 1
    } else {
      i++
    }
  }
  return cols
}

function splitRows(src: string): { cells: string[]; ruleBefore: boolean }[] {
  const rows: { text: string; ruleBefore: boolean }[] = []
  let buf = ''
  let pendingRule = false
  let i = 0
  const flush = () => {
    rows.push({ text: buf, ruleBefore: pendingRule })
    buf = ''
    pendingRule = false
  }
  while (i < src.length) {
    if (src.startsWith('\\begin{', i)) {
      const nameGroup = readGroup(src, i + 6)
      const name = nameGroup?.value.trim()
      if (nameGroup && name) {
        const endAt = findEnvEnd(src, name, nameGroup.end)
        if (endAt !== -1) {
          const end = endAt + ('\\end{' + name + '}').length
          buf += src.slice(i, end)
          i = end
          continue
        }
      }
    }
    if (src[i] === '\\') {
      const cmd = readCommandName(src, i)
      if (cmd) {
        if (cmd.name === '\\') {
          flush()
          const opt = readOptionalGroup(src, cmd.end)
          i = opt ? opt.end : cmd.end
          continue
        }
        if (RULE_COMMANDS.has(cmd.name)) {
          pendingRule = true
          let j = cmd.end
          const opt = readOptionalGroup(src, skipWhitespace(src, j))
          if (opt) j = opt.end
          const group = readGroup(src, skipWhitespace(src, j))
          if (group) j = group.end
          i = j
          continue
        }
        buf += src.slice(i, cmd.end)
        i = cmd.end
        continue
      }
    }
    buf += src[i]
    i++
  }
  if (buf.trim() || rows.length === 0) flush()
  return rows
    .filter((row) => row.text.trim())
    .map((row) => ({ cells: splitCells(row.text), ruleBefore: row.ruleBefore }))
}

function splitCells(row: string): string[] {
  const cells: string[] = []
  let buf = ''
  let depth = 0
  let i = 0
  while (i < row.length) {
    const c = row[i]
    if (c === '\\') {
      const cmd = readCommandName(row, i)
      if (cmd) {
        buf += row.slice(i, cmd.end)
        i = cmd.end
        continue
      }
    }
    if (c === '{') {
      depth++
      buf += c
      i++
      continue
    }
    if (c === '}') {
      depth = Math.max(0, depth - 1)
      buf += c
      i++
      continue
    }
    if (c === '&' && depth === 0) {
      cells.push(buf)
      buf = ''
      i++
      continue
    }
    buf += c
    i++
  }
  cells.push(buf)
  return cells
}

const ALIGN_CLASS: Record<string, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
}

/** `inner` starts after `\begin{tabular}`, and **may still carry the column spec** (`{lcr}` / `{width}{lcr}`) */
export function renderTable(inner: string, ctx: Ctx): string {
  let rest = inner
  let spec = ''
  const first = readGroup(rest, skipWhitespace(rest, 0))
  if (first) {
    spec = first.value
    rest = rest.slice(first.end)
    // tabular* / tabularx carry two groups, 'width + column spec'; the second group is the column spec.
    const second = readGroup(rest, skipWhitespace(rest, 0))
    if (second && /^[lcrpmb|@{}>\s*]+$/.test(second.value.trim())) {
      spec = second.value
      rest = rest.slice(second.end)
    }
  }
  const columns = parseColumnSpec(spec)
  const rows = splitRows(rest)
  if (!rows.length) return ''
  const headerRows = rows.length > 1 && rows[1].ruleBefore ? 1 : 0
  const colCount = Math.max(columns.length, ...rows.map((row) => row.cells.length))

  const renderRow = (cells: string[], tag: 'th' | 'td', extra: string): string => {
    const tds = cells.map((cell, index) => {
      const align = ALIGN_CLASS[columns[index] ?? 'left']
      const multi = /^\\multicolumn\s*\{(\d+)\}\s*\{[^{}]*\}\s*\{([\s\S]*)\}$/.exec(cell.trim())
      const span = multi ? Number(multi[1]) : 1
      const content = (multi ? multi[2] : cell).trim()
      return `<${tag} colspan="${span}" class="latex-td ${align} px-2.5 py-1.5 align-top ${extra} [&>p]:my-0 [&>p+p]:mt-1">${renderInline(content, ctx)}</${tag}>`
    })
    const filler = colCount - cells.length
    for (let n = 0; n < filler; n++) tds.push(`<${tag} class="latex-td px-2.5 py-1.5"></${tag}>`)
    return `<tr class="latex-tr">${tds.join('')}</tr>`
  }

  const head = headerRows
    ? `<thead>${rows
        .slice(0, headerRows)
        .map((row) => renderRow(row.cells, 'th', 'border-b border-line-strong/70 font-semibold text-ink-strong'))
        .join('')}</thead>`
    : ''
  const bodyRows = rows
    .slice(headerRows)
    .map((row) => renderRow(row.cells, 'td', 'border-b border-line/50 text-ink'))
    .join('')

  return `<div class="latex-table-wrap my-3 overflow-x-auto"><table class="latex-table w-full min-w-max border-collapse text-[12.5px] leading-[1.7]">${head}<tbody>${bodyRows}</tbody></table></div>`
}
