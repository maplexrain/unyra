/**
 * LaTeX formulas → KaTeX. Only a 'one-layer translation', no layout:
 *
 * 1. KaTeX recognizes a **subset** of LaTeX math mode; in top-level environments it only knows
 *    `aligned` / `gathered` / `alignedat` / `split`, not `align` / `gather` / `multline` /
 *    `eqnarray` — multi-line formulas in papers almost all use the latter, so swap environment names
 *    first, then hand to KaTeX.
 * 2. Numbering and reference keys (`\label` / `\tag` / `\nonumber`) are not part of the formula;
 *    KaTeX errors on them, so strip them before KaTeX; numbering is recorded by render.ts itself.
 * 3. Errors do not throw: throwOnError is off; what truly cannot render falls back to source, never
 *    taking the whole document down with a white screen.
 */
import katex from 'katex'
import { KATEX_CHAR_MACROS, markKatexSource } from '../markdown'
import { escapeHtml } from './scanner'

/** Formula environment that occupies its own line (content goes to KaTeX, wrapped in a centered block outside) */
export const DISPLAY_MATH_ENVS = new Set([
  'equation',
  'equation*',
  'align',
  'align*',
  'alignat',
  'alignat*',
  'flalign',
  'flalign*',
  'gather',
  'gather*',
  'multline',
  'multline*',
  'eqnarray',
  'eqnarray*',
  'displaymath',
])

/** Numbered formula environment (the starred variant is unnumbered) */
export const NUMBERED_MATH_ENVS = new Set([
  'equation',
  'align',
  'alignat',
  'flalign',
  'gather',
  'multline',
  'eqnarray',
])

/** LaTeX environment name → KaTeX top-level environment name. Unlisted ones go to KaTeX verbatim (it knows matrix / cases itself) */
const MATH_ENV_ALIASES: Record<string, string> = {
  align: 'aligned',
  'align*': 'aligned',
  alignat: 'alignedat',
  'alignat*': 'alignedat',
  flalign: 'aligned',
  'flalign*': 'aligned',
  eqnarray: 'aligned',
  'eqnarray*': 'aligned',
  gather: 'gathered',
  'gather*': 'gathered',
  multline: 'gathered',
  'multline*': 'gathered',
}

/** Common macros KaTeX does not know; replaced with equivalent spellings */
const MATH_MACROS: Record<string, string> = {
  ...KATEX_CHAR_MACROS,
  '\\bm': '\\boldsymbol{#1}',
  '\\operatorname*': '\\operatorname*{#1}',
}

export function normalizeMathEnv(tex: string): string {
  return tex.replace(/\\(begin|end)\{([a-zA-Z*]+)\}/g, (whole, kind: string, name: string) => {
    const alias = MATH_ENV_ALIASES[name]
    return alias ? `\\${kind}{${alias}}` : whole
  })
}

/**
 * Strip numbering-related commands. `\label` has already been registered by the caller before
 * arriving (otherwise references get no number); here it only matters that KaTeX does not see them.
 */
export function cleanMathSource(tex: string): string {
  return tex
    .replace(/\\label\s*\{[^{}]*\}/g, '')
    .replace(/\\(nonumber|notag|allowdisplaybreaks)(\s*\[\d+\])?/g, '')
    .replace(/\\intertext\s*\{[^{}]*\}/g, '')
    .replace(/\\tag\*?\s*\{[^{}]*\}/g, '')
    .replace(/\\hfill/g, '')
}

/** The number inside `\tag{...}`: use it as the formula number if present, otherwise null */
export function takeMathTag(tex: string): { body: string; tag: string | null } {
  const m = /\\tag\*?\s*\{([^{}]*)\}/.exec(tex)
  return { body: m ? tex.replace(m[0], '') : tex, tag: m ? m[1].trim() : null }
}

/** One piece of math source → KaTeX HTML (inline / display two variants) */
export function renderLatexMath(tex: string, displayMode: boolean): string {
  const clean = normalizeMathEnv(cleanMathSource(tex))
  try {
    return markKatexSource(
      katex.renderToString(clean, {
        displayMode,
        throwOnError: false,
        // Same set as formulas in the note body: strict off (Chinese / emoji inside formulas is normal),
        // same character macros; a broken formula falls back to red source instead of throwing
        strict: 'ignore',
        macros: { ...MATH_MACROS },
        // The app only produces HTML; MathML is added only on export / super-doc leaving the app, by data-tex.
        output: 'html',
      }),
      clean,
    )
  } catch {
    return `<code class="latex-math-raw rounded bg-line/40 px-1 py-0.5 font-mono text-[0.92em] text-ink-soft">${escapeHtml(tex.trim())}</code>`
  }
}
