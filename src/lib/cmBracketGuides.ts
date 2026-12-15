import { getIndentUnit, matchBrackets } from '@codemirror/language'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  type PluginValue,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'
import { combineConfig, type Extension, Facet, RangeSetBuilder, type Line, type EditorState } from '@codemirror/state'

/**
 * IntelliJ IDEA-style vertical indent guides and cross-line pair highlighting (Vertical Indent &
 * Scope Guides):
 *
 * Core design rules (strictly aligned with the classic IntelliJ IDEA behavior):
 * 1. Pure vertical lines (Vertical Guides): draw the line only in the leading whitespace
 *    columns at line start, perfectly straight, zero corner radius;
 * 2. Never cross text: the guide width on each line stays strictly within the leading
 *    whitespace, no extra line overlays the text area;
 * 3. Strictly left-aligned to the parent's base column: the block guide lines align to the
 *    column of the opening bracket keyword (outer function aligns to column 0, a for loop
 *    to column 2);
 * 4. Thin and restrained, never overpowering: line width strictly 1px; inactive state is a
 *    faint gray dotted line, active state a sky-blue solid line, no glaring glow;
 * 5. No line for same-line pairs: single-line tokens (e.g. import { foo } from 'bar') share
 *    the same start/end line and produce no cross-line highlight;
 * 6. Active scope guide: when the cursor is inside a cross-line block or on a paired bracket,
 *    the guide line on the left of that block highlights across the whole block.
 */

export interface IndentGuideConfig {
  highlightActiveBlock?: boolean
  hideFirstIndent?: boolean
  thickness?: number
}

const indentGuideFacet = Facet.define<IndentGuideConfig, Required<IndentGuideConfig>>({
  combine(configs) {
    return combineConfig(configs, {
      highlightActiveBlock: true,
      hideFirstIndent: false, // keep the first indent slot visible so the guide shows the full nesting level
      thickness: 1,
    })
  },
})

export interface CrossLinePair {
  openPos: number
  closePos: number
  startLine: number
  endLine: number
  isActive: boolean
}

const MAX_ENCLOSING_LOOKBACK = 120

/**
 * Helper to detect cross-line paired brackets around the current viewport (kept for backward
 * compatibility and tests)
 */
export function findCrossLineBracketPairs(view: EditorView): CrossLinePair[] {
  const { state } = view
  const doc = state.doc
  if (doc.length === 0) return []

  const pairs: CrossLinePair[] = []
  const seenOpenPos = new Set<number>()
  const head = state.selection.main.head

  const vp = view.viewport
  const vpStartLine = doc.lineAt(vp.from).number
  const vpEndLine = doc.lineAt(vp.to).number

  const curLine = doc.lineAt(head).number
  const minScanLine = Math.max(1, Math.min(vpStartLine - 10, curLine - MAX_ENCLOSING_LOOKBACK))
  const maxScanLine = Math.min(doc.lines, vpEndLine + 10)

  for (let l = minScanLine; l <= maxScanLine; l++) {
    const line = doc.line(l)
    const text = line.text
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      if (ch === '{' || ch === '[' || ch === '(') {
        const openPos = line.from + i
        if (seenOpenPos.has(openPos)) continue

        const match = matchBrackets(state, openPos, 1)
        if (match && match.matched && match.end) {
          seenOpenPos.add(openPos)
          const closePos = match.end.from
          const startLine = doc.lineAt(openPos).number
          const endLine = doc.lineAt(closePos).number

          if (startLine !== endLine) {
            const isActive = head >= openPos && head <= match.end.to
            pairs.push({
              openPos,
              closePos,
              startLine,
              endLine,
              isActive,
            })
          }
        }
      }
    }
  }

  return pairs
}

/** Count the effective indent columns of a string's leading whitespace (tabs and spaces) */
function numColumns(str: string, tabSize: number): number {
  let col = 0
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    if (ch === ' ' || ch === '\u00A0') {
      col += 1
    } else if (ch === '\t') {
      col += tabSize - (col % tabSize)
    } else if (ch === '\r') {
      continue
    } else {
      break
    }
  }
  return col
}

interface IndentLineEntry {
  line: Line
  level: number
  empty: boolean
  activeLevel?: number
}

function getVisibleLines(view: EditorView, state: EditorState): Set<Line> {
  const lines = new Set<Line>()
  for (const { from, to } of view.visibleRanges) {
    let pos = from
    while (pos <= to) {
      const line = state.doc.lineAt(pos)
      if (!lines.has(line)) {
        lines.add(line)
      }
      pos = line.to + 1
    }
  }
  return lines
}

/**
 * Analyzer mapping viewport line indent levels to the current active block
 */
class IndentationMap {
  private map = new Map<number, IndentLineEntry>()
  private lines: Set<Line>
  private state: EditorState
  private unitWidth: number

  constructor(
    lines: Set<Line>,
    state: EditorState,
    unitWidth: number,
  ) {
    this.lines = lines
    this.state = state
    this.unitWidth = unitWidth
    for (const line of this.lines) {
      this.add(line)
    }
    this.findAndSetActiveLines()
  }

  get(lineNo: number): IndentLineEntry | undefined {
    return this.map.get(lineNo)
  }

  private set(line: Line, level: number): IndentLineEntry {
    const empty = !line.text.trim().length
    const entry: IndentLineEntry = { line, level, empty }
    this.map.set(line.number, entry)
    return entry
  }

  private add(line: Line): IndentLineEntry {
    if (this.map.has(line.number)) {
      return this.map.get(line.number)!
    }

    if (!line.length || !line.text.trim().length) {
      if (line.number === 1) {
        return this.set(line, 0)
      }
      const prev = this.closestNonEmpty(line.number, -1)
      const next = this.closestNonEmpty(line.number, 1)
      if (prev.level >= next.level) {
        return this.set(line, prev.level)
      }
      if (next.level > prev.level) {
        return this.set(line, prev.level + 1)
      }
      return this.set(line, next.level)
    }

    const col = numColumns(line.text, this.state.tabSize)
    const level = Math.floor(col / this.unitWidth)
    return this.set(line, level)
  }

  private closestNonEmpty(startLineNo: number, dir: -1 | 1): { level: number } {
    let l = startLineNo + dir
    while (dir === -1 ? l >= 1 : l <= this.state.doc.lines) {
      if (this.map.has(l)) {
        const entry = this.map.get(l)!
        if (!entry.empty) return entry
      }
      const line = this.state.doc.line(l)
      if (line.text.trim().length) {
        const col = numColumns(line.text, this.state.tabSize)
        return { level: Math.floor(col / this.unitWidth) }
      }
      l += dir
    }
    return { level: 0 }
  }

  /**
   * Pinpoint the cross-line block under the cursor and highlight its base guide line on the
   * left (left-aligned to the parent)
   */
  private findAndSetActiveLines() {
    const head = this.state.selection.main.head
    const curLine = this.state.doc.lineAt(head)

    // 1. Try precise bracket pairing first: the cursor is on or next to a bracket character
    const bracketPositions = [head, head - 1]
    for (const bPos of bracketPositions) {
      if (bPos >= 0 && bPos <= this.state.doc.length) {
        const match = matchBrackets(this.state, bPos, 1)
        if (match && match.matched && match.end) {
          const startLine = this.state.doc.lineAt(Math.min(bPos, match.end.from))
          const endLine = this.state.doc.lineAt(Math.max(bPos, match.end.from))
          if (startLine.number !== endLine.number) {
            // Block alignment base column: take the leading-indent columns of the opening-bracket line (align the bracket and keyword to the left, not against the inner code)
            const startCol = numColumns(startLine.text, this.state.tabSize)
            const targetActiveCol = Math.floor(startCol / this.unitWidth)
            this.markActiveSpan(startLine.number, endLine.number, targetActiveCol)
            return
          }
        }
      }
    }

    // 2. Heuristic scope analysis (classic IntelliJ IDEA mechanism): based on the current line's indent depth
    let curEntry = this.get(curLine.number)
    if (!curEntry) {
      curEntry = this.add(curLine)
    }

    if (curEntry.level <= 0) {
      // Current line is at root level or empty: check whether the next line opens a block
      if (curLine.number < this.state.doc.lines) {
        const nextCol = numColumns(this.state.doc.line(curLine.number + 1).text, this.state.tabSize)
        const nextLevel = Math.floor(nextCol / this.unitWidth)
        if (nextLevel > 0) {
          this.scanAndSetActive(curLine.number, 0)
        }
      }
      return
    }

    // Current line is inside an indented block: its guide line aligns to the parent's start column (level - 1)
    const targetActiveCol = curEntry.level - 1
    this.scanAndSetActive(curLine.number, targetActiveCol)
  }

  private scanAndSetActive(lineNo: number, targetCol: number) {
    // Scan upward to find the block's start line (an indent level <= targetCol reaches the outer boundary)
    let blockStart = lineNo
    for (let l = lineNo; l >= 1; l--) {
      const line = this.state.doc.line(l)
      if (line.text.trim().length === 0) continue
      const lvl = Math.floor(numColumns(line.text, this.state.tabSize) / this.unitWidth)
      if (lvl <= targetCol) {
        blockStart = l
        break
      }
      blockStart = l
    }

    // Scan downward to find the block's closing line
    let blockEnd = lineNo
    for (let l = lineNo; l <= this.state.doc.lines; l++) {
      const line = this.state.doc.line(l)
      if (line.text.trim().length === 0) continue
      const lvl = Math.floor(numColumns(line.text, this.state.tabSize) / this.unitWidth)
      if (lvl <= targetCol) {
        blockEnd = l
        break
      }
      blockEnd = l
    }

    if (blockStart !== blockEnd) {
      this.markActiveSpan(blockStart, blockEnd, targetCol)
    }
  }

  private markActiveSpan(startLineNo: number, endLineNo: number, activeLevel: number) {
    for (let l = startLineNo; l <= endLineNo; l++) {
      const entry = this.get(l)
      if (entry) {
        entry.activeLevel = activeLevel
      }
    }
  }
}

/**
 * Build the CSS background gradient of the pure straight-corner vertical indent guide (plain
 * standard CSS repeating-linear-gradient, never crosses text)
 */
function createGradient(markerVar: string, thickness: number, indentWidth: number, colIndex: number) {
  const gradient = `repeating-linear-gradient(to right, var(${markerVar}) 0 ${thickness}px, transparent ${thickness}px ${indentWidth}ch)`
  return `${gradient} ${colIndex * indentWidth}ch/${indentWidth}ch no-repeat`
}

function makeBackgroundCSS(
  entry: IndentLineEntry,
  indentWidth: number,
  hideFirstIndent: boolean,
  thickness: number,
): string {
  const { level, activeLevel } = entry
  if (level <= 0) return ''

  const bgs: string[] = []

  // Walk every leading indent slot on this line (0 to level - 1)
  for (let col = 0; col < level; col++) {
    const isActive = activeLevel !== undefined && activeLevel === col
    // If hideFirstIndent is set, the inactive column 0 is hidden; but an active column 0 always highlights
    if (col === 0 && hideFirstIndent && !isActive) {
      continue
    }

    const colorVar = isActive ? '--indent-guide-active-color' : '--indent-guide-base-color'
    bgs.push(createGradient(colorVar, thickness, indentWidth, col))
  }

  return bgs.join(', ')
}

class IndentGuidesPlugin implements PluginValue {
  decorations: DecorationSet = Decoration.none
  private view: EditorView
  private unitWidth: number

  constructor(view: EditorView) {
    this.view = view
    this.unitWidth = getIndentUnit(view.state) || 2
    this.generate(view.state)
  }

  update(update: ViewUpdate) {
    const unitWidth = getIndentUnit(update.state) || 2
    const unitWidthChanged = unitWidth !== this.unitWidth
    if (unitWidthChanged) {
      this.unitWidth = unitWidth
    }

    if (
      update.docChanged ||
      update.viewportChanged ||
      update.selectionSet ||
      unitWidthChanged ||
      update.geometryChanged
    ) {
      this.generate(update.state)
    }
  }

  private generate(state: EditorState) {
    const builder = new RangeSetBuilder<Decoration>()
    const lines = getVisibleLines(this.view, state)
    const { hideFirstIndent, thickness } = state.facet(indentGuideFacet)
    const map = new IndentationMap(lines, state, this.unitWidth)

    for (const line of lines) {
      const entry = map.get(line.number)
      if (!entry || entry.level <= 0) continue

      const bgStyle = makeBackgroundCSS(entry, this.unitWidth, hideFirstIndent, thickness)
      if (!bgStyle) continue

      builder.add(
        line.from,
        line.from,
        Decoration.line({
          class: 'cm-indent-guide-line',
          attributes: {
            style: `--indent-guides: ${bgStyle};`,
          },
        }),
      )
    }

    this.decorations = builder.finish()
  }
}

/** IntelliJ IDEA-style theme: restrained and immersive, ultra-thin 1px, plain right-angle verticals, no glow shadow */
const indentGuidesTheme = EditorView.baseTheme({
  '&light': {
    '--indent-guide-base-color': 'color-mix(in srgb, var(--color-ink, #0f172a) 10%, transparent)',
    '--indent-guide-active-color': 'color-mix(in srgb, var(--color-seal, #0284c7) 65%, transparent)',
  },
  '&dark': {
    '--indent-guide-base-color': 'color-mix(in srgb, var(--color-ink, #cdd6f4) 10%, transparent)',
    '--indent-guide-active-color': 'color-mix(in srgb, var(--color-seal, #38bdf8) 60%, transparent)',
  },
  '.cm-line': {
    position: 'relative',
  },
  // Indent guide pseudo-element layer: absolute-positioned in the leading area left of the code line, rendered by a plain CSS gradient, never crosses text, zero corner radius
  '.cm-indent-guide-line::before': {
    content: '""',
    position: 'absolute',
    top: 0,
    left: '6px', // fixed to left: 6px
    right: 0,
    bottom: 0,
    background: 'var(--indent-guides)',
    pointerEvents: 'none',
    zIndex: '-1',
  },
})

/**
 * Export the IntelliJ IDEA-style vertical indent guides and current paired-block highlight
 * extension
 */
export function bracketPairGuides(config?: IndentGuideConfig): Extension {
  return [
    config ? indentGuideFacet.of(config) : [],
    indentGuidesTheme,
    ViewPlugin.fromClass(IndentGuidesPlugin, {
      decorations: (v) => v.decorations,
    }),
  ]
}
