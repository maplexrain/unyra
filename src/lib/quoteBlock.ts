/**
 * quote fence: parse ```quote code blocks in the document into source-reference components.
 *
 * Syntax example:
 * ```quote
 * This is plain text
 * @E:/demo/index.html(10-34){
 *   mark(15:5, 16:7)
 * }
 * The code snippet above comes from xxx
 * ```
 *
 * Syntax notes:
 * - Plain text inside the block: shown as normal descriptive text;
 * - Lines starting with @: source-reference directive `@<filePath>(<startLine>-<endLine>)[{ <markRules> }]`;
 * - Line numbers start at 1 (closed interval; supports 10-34, 10~34, 10至34, 10到34, or a single number 10);
 * - Multiple mark rules inside { ... }: `mark(line1:col1, line2:col2)`;
 *   highlights the given row/column range (background highlight follows the theme), combined with
 *   source-file syntax highlighting;
 * - Style spec: the component and all its inner elements are strictly square-cornered (rounded-none),
 *   adapting to the theme color.
 *
 * The implementation is split by responsibility into ./quoteBlock/ (types / host / guide / parse /
 * render / hydrate); this file only forwards the original exports through the facade (original
 * names and order), callers need no change.
 */

// Shared types, constants and basic helpers
export {
  DEFAULT_MARK_TEMPLATE,
  formatSectionsBadge,
  escapeHtml,
  QUOTE_LANG,
} from './quoteBlock/types'
export type {
  QuoteMappingRule,
  QuoteSection,
  QuoteReference,
  QuoteItem,
  ParsedQuoteBlock,
  QuoteBlockHost,
} from './quoteBlock/types'

// Host (QuoteBlockHost) global state
export {
  setQuoteBlockHost,
  quoteBlockHost,
  subscribeQuoteBlockHost,
} from './quoteBlock/host'

// Source parsing: template sanitization / coordinates and rules / fence parsing
export {
  sanitizeTemplate,
  parseMappingRule,
  parseQuoteBlock,
} from './quoteBlock/parse'

// Rendering: language sniffing / line rules and highlight / placeholder container HTML
export {
  detectLanguageFromPath,
  applyRulesToLine,
  renderQuotedLines,
  quoteBlock,
} from './quoteBlock/render'

// DOM mounting and interaction
export { hydrateQuotes } from './quoteBlock/hydrate'

// Teaching agent syntax guide
export { QUOTE_SYNTAX_GUIDE } from './quoteBlock/guide'
