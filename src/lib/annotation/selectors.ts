/** What this file owns: the definition of 'what counts as text' in the body — non-text holes, placeholders during term extraction, and block-level tags that need a space added. */

/**
 * These structures do not count as 'text' in the rendered body: typeset formula glyphs differ from
 * the LaTeX source (and carry hidden MathML text), and text inside graphics/images/styles is not body
 * text either. They neither participate in matching nor occupy a space during term extraction (see
 * selectionTerm).
 *
 * Links, inline code, and code blocks are **not** in this list: they render as plain text, so
 * annotations still show normally on top. a / code were excluded earlier, with the result that a
 * selection crossing the middle of a link could not be annotated at all.
 */
export const HOLE_SELECTOR =
  '.katex, .katex-display, .moji-plot, svg, style, script, noscript, template'

/** Elements that occupy a placeholder space during term extraction: the non-text ones above, plus images and line breaks */
export const SPACER_SELECTOR = `${HOLE_SELECTOR}, img, br, hr`

/** Block-level structures: add a space between terms when selecting across blocks, so the terms still read as two passages */
export const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE',
  'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P',
  'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
])
