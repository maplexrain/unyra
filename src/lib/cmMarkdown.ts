/**
 * **Appearance** for the source editor (CodeMirror 6): Markdown syntax highlight
 * colors + editor theme.
 *
 * Moved out of components/learn/SourceEditor (which keeps only wiring): the essay
 * window (components/learn/essay) also needs an input box with Markdown highlight, and
 * the two must use the **same** palette — the same Markdown in document source and in
 * the essay with two different palettes looks like two apps.
 *
 * Colors all land on the `--color-code-*` variable group (same palette as body code
 * blocks, see styles/code.css): switching theme only swaps variables; the editor text
 * needn't be re-parsed.
 */

import { HighlightStyle } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'

/** Syntax highlight colors: tag → `--color-code-*` (mapping to .tok-* verbatim, see styles/code.css) */
export const markdownHighlight = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--color-code-comment)', fontStyle: 'italic' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--color-code-string)' },
  { tag: [tags.number, tags.bool, tags.atom], color: 'var(--color-code-number)' },
  {
    tag: [
      tags.keyword,
      tags.modifier,
      tags.operatorKeyword,
      tags.definitionKeyword,
      tags.controlKeyword,
      tags.moduleKeyword,
    ],
    color: 'var(--color-code-keyword)',
  },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--color-code-function)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--color-code-type)' },
  { tag: tags.variableName, color: 'var(--color-code-variable)' },
  { tag: tags.tagName, color: 'var(--color-code-tag)' },
  { tag: [tags.standard(tags.variableName), tags.standard(tags.name)], color: 'var(--color-code-builtin)' },
  { tag: tags.meta, color: 'var(--color-code-meta)' },
  { tag: [tags.operator, tags.punctuation, tags.separator, tags.bracket], color: 'var(--color-code-punct)' },
  { tag: tags.invalid, color: 'var(--color-code-invalid)' },
])

/**
 * IntelliJ IDEA-style monospace code font stack:
 * JetBrains Mono first, falling back to Cascadia Code / Fira Code / Consolas.
 */
export const IDEA_MONO_FONT =
  "'JetBrains Mono', 'Cascadia Code', 'Fira Code', 'Cascadia Mono', Consolas, 'Sarasa Mono SC', Menlo, Monaco, monospace"

/**
 * Editor theme: transparent background (follows the panel), app font; padding is
 * supplied by the caller.
 *
 * Padding must be configurable: the document source view's body side margins follow the
 * `doc-measure` column (top 20 / bottom 20 / left 10 / right 22), while the essay
 * window is a small panel where the same margins look too airy.
 */
export function markdownEditorTheme(pad: {
  top: number
  bottom: number
  left: number
  right: number
  gutterLeft?: number
}): Extension {
  return EditorView.theme({
    '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--color-ink)' },
    '.cm-scroller': {
      overflow: 'auto',
      fontFamily: IDEA_MONO_FONT,
      lineHeight: '1.75',
      WebkitFontSmoothing: 'antialiased',
      position: 'relative',
    },
    '.cm-content': {
      paddingTop: pad.top + 'px',
      paddingBottom: pad.bottom + 'px',
      paddingLeft: pad.left + 'px',
      paddingRight: pad.right + 'px',
      caretColor: 'transparent !important',
      fontFamily: IDEA_MONO_FONT,
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-placeholder': { color: 'var(--color-ink-faint)' },
    // Modern professional-IDE text selection style: a clean, light translucent glowing overlay; syntax highlight stays 100% intact, visually light and not oppressive
    '.cm-selectionBackground': {
      backgroundColor: 'color-mix(in srgb, var(--color-seal, #38bdf8) 14%, rgba(56, 189, 248, 0.15)) !important',
      borderRadius: '2px',
    },
    '&.cm-focused .cm-selectionBackground': {
      backgroundColor: 'color-mix(in srgb, var(--color-seal, #38bdf8) 18%, rgba(56, 189, 248, 0.20)) !important',
    },
    // Native selection pseudo-element: fully transparent background (left to the underlying cm-selectionBackground to render),
    // Force color: currentColor to lock each token's own syntax-highlight color; never turned white by any global selection style
    '.cm-content ::selection, .cm-content *::selection, .cm-editor ::selection, .cm-editor *::selection': {
      backgroundColor: 'transparent !important',
      color: 'currentColor !important',
      WebkitTextFillColor: 'currentColor !important',
    },
    // Fully hide the native caret, drag caret, and static fat-cursor; the smooth virtual cursor owns rendering exclusively, absolutely avoiding double-caret overlap
    '.cm-cursor, .cm-dropCursor, .cm-fat-cursor': {
      display: 'none !important',
      opacity: '0 !important',
      visibility: 'hidden !important',
      width: '0 !important',
      border: 'none !important',
      outline: 'none !important',
      boxShadow: 'none !important',
      pointerEvents: 'none !important',
    },
    // Left line-number gutter — IntelliJ IDEA style
    // Background: per user request 2026-12-14 'the line-number sidebar in edit mode needs a background color' — the number column is an edge of the
    // editor; a one-shade-lighter paper color separates it from the body, but don't make an opaque block that overwhelms the body.
    '.cm-gutters': {
      backgroundColor: 'color-mix(in srgb, var(--color-paper-deep) 55%, transparent)',
      color: 'var(--color-ink-faint)',
      borderRight: '1px solid color-mix(in srgb, var(--color-line) 40%, transparent)',
      paddingLeft: (pad.gutterLeft ?? 0) + 'px',
      userSelect: 'none',
      fontFamily: IDEA_MONO_FONT,
    },
    // Number cell: applies only to the lineNumbers gutter, keeping a moderate breathing gap on the right, never polluting the fold gutter
    '.cm-lineNumbers .cm-gutterElement': {
      padding: '0 8px 0 10px !important',
      minWidth: '38px !important',
      textAlign: 'right !important',
      fontSize: '11.5px',
      letterSpacing: '-0.3px',
      fontFamily: IDEA_MONO_FONT,
      fontVariantNumeric: 'tabular-nums',
      opacity: '0.45',
      color: 'var(--color-ink-faint)',
      boxSizing: 'border-box',
      lineHeight: 'inherit',
      // Smooth transition for line-number style changes, 300ms (responding to caret movement and scope enter/leave)
      transition:
        'color 300ms cubic-bezier(0.2, 0, 0.2, 1), opacity 300ms cubic-bezier(0.2, 0, 0.2, 1), transform 300ms cubic-bezier(0.2, 0, 0.2, 1), font-weight 300ms ease',
    },
    // Code block fold gutter — compact, embedded between the number column and right border, centered slightly left, never on a line or out of bounds
    '.cm-foldGutter': {
      width: '18px',
      minWidth: '18px',
      padding: '0',
      userSelect: 'none',
      cursor: 'default',
    },
    '.cm-foldGutter .cm-gutterElement': {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: '18px !important',
      minWidth: '18px !important',
      padding: '0 !important',
      marginLeft: '0 !important',
      marginRight: '0 !important',
      marginBottom: '0 !important',
      textAlign: 'center !important',
      cursor: 'pointer',
      color: 'var(--color-seal, #38bdf8)',
      backgroundColor: 'transparent !important',
      transform: 'none !important',
      boxSizing: 'border-box',
    },
    // Fold icon and smooth rotation animation: collapsed points right (0deg), expanded down (90deg), 200ms smooth transition
    '.cm-fold-marker': {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: '14px',
      height: '14px',
      borderRadius: '2px',
      cursor: 'pointer',
      color: 'var(--color-seal, #38bdf8)',
      backgroundColor: 'transparent !important',
      // Shift left 2px to fully clear the right border line, showing the small arrow fully extended
      transform: 'translateX(-2px)',
      transition: 'opacity 0.15s ease, color 0.15s ease, transform 0.15s ease',
    },
    '.cm-fold-marker .cm-fold-chevron': {
      display: 'block',
      transformOrigin: 'center center',
    },
    // Expanded-state marker clearly visible at rest (0.85), small arrow down, with a smooth rotation animation on trigger
    '.cm-fold-marker-open': {
      opacity: '0.85',
    },
    '.cm-fold-marker-open .cm-fold-chevron': {
      animation: 'cm-fold-chevron-to-down 200ms cubic-bezier(0.2, 0.8, 0.25, 1) forwards',
    },
    '.cm-gutters:hover .cm-fold-marker-open': {
      opacity: '1',
    },
    '.cm-fold-marker:hover': {
      opacity: '1 !important',
      color: 'var(--color-seal, #38bdf8) !important',
      transform: 'translateX(-2px) scale(1.2)',
      backgroundColor: 'transparent !important',
    },
    '.cm-fold-marker:active': {
      transform: 'translateX(-2px) scale(0.9)',
    },
    // Collapsed-state marker stays prominent, small arrow right (0deg)
    '.cm-fold-marker-folded': {
      opacity: '1 !important',
      color: 'var(--color-seal, #38bdf8) !important',
      backgroundColor: 'transparent !important',
    },
    '.cm-fold-marker-folded .cm-fold-chevron': {
      animation: 'cm-fold-chevron-to-right 200ms cubic-bezier(0.2, 0.8, 0.25, 1) forwards',
    },
    '@keyframes cm-fold-chevron-to-down': {
      '0%': { transform: 'rotate(0deg)' },
      '100%': { transform: 'rotate(90deg)' },
    },
    '@keyframes cm-fold-chevron-to-right': {
      '0%': { transform: 'rotate(90deg)' },
      '100%': { transform: 'rotate(0deg)' },
    },
    // Trailing fold placeholder capsule (...): with a polished pop transition; click to expand in one step
    '.cm-foldPlaceholder': {
      display: 'inline-flex',
      alignItems: 'center',
      backgroundColor: 'color-mix(in srgb, var(--color-seal, #38bdf8) 14%, var(--color-card)) !important',
      color: 'var(--color-seal, #38bdf8) !important',
      border: '1px solid color-mix(in srgb, var(--color-seal, #38bdf8) 35%, transparent) !important',
      borderRadius: '4px',
      padding: '0 6px',
      margin: '0 4px',
      fontSize: '11px',
      lineHeight: '1.4',
      fontFamily: IDEA_MONO_FONT,
      cursor: 'pointer',
      letterSpacing: '1px',
      userSelect: 'none',
      boxShadow: '0 1px 3px color-mix(in srgb, var(--color-seal, #38bdf8) 10%, transparent)',
      transition: 'all 0.16s ease',
      animation: 'cm-fold-pill-in 180ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
    },
    '.cm-foldPlaceholder:hover': {
      backgroundColor: 'color-mix(in srgb, var(--color-seal, #38bdf8) 24%, var(--color-card)) !important',
      borderColor: 'var(--color-seal, #38bdf8) !important',
      boxShadow: '0 0 8px color-mix(in srgb, var(--color-seal, #38bdf8) 35%, transparent)',
      transform: 'scale(1.04)',
    },
    '.cm-foldPlaceholder:active': {
      transform: 'scale(0.96)',
    },
    '@keyframes cm-fold-pill-in': {
      '0%': {
        opacity: '0',
        transform: 'scale(0.82)',
      },
      '100%': {
        opacity: '1',
        transform: 'scale(1)',
      },
    },
    // Line-number style for the current code-block scope: color swapped to light ink against the current line, slightly clearer than an ordinary line but paler than the current line, immersive without stealing focus
    '.cm-lineNumbers .cm-scope-gutter': {
      color: 'var(--color-ink-strong) !important',
      opacity: '0.65 !important',
      fontWeight: '500 !important',
      transform: 'scale(1.02)',
      transformOrigin: 'right center',
    },
    // Ensure the fold column isn't affected by magnification or background color under scope highlight
    '.cm-foldGutter .cm-scope-gutter': {
      backgroundColor: 'transparent !important',
      transform: 'none !important',
    },
    // IDEA style: the current line's number is the core focus, color swapped to a striking sky-blue highlight, noticeably enlarged and fully bold
    '.cm-lineNumbers .cm-activeLineGutter': {
      color: 'var(--color-seal, #38bdf8) !important',
      backgroundColor: 'transparent !important',
      opacity: '1 !important',
      fontWeight: '700 !important',
      transform: 'scale(1.16)',
      transformOrigin: 'right center',
    },
    // Ensure the fold column is never affected by magnification or background color on the current line
    '.cm-foldGutter .cm-activeLineGutter': {
      backgroundColor: 'transparent !important',
      transform: 'none !important',
    },
    // Whole-line banded background highlight for the current line (deeper contrast, forming a clear layer with the scope emphasis)
    '.cm-activeLine': {
      backgroundColor: 'color-mix(in srgb, var(--color-ink) 7.5%, transparent) !important',
    },
    // Slight background emphasis on the code block under the caret (current scope) (paler than the current line, soft and immersive)
    '.cm-scope-active-line': {
      backgroundColor: 'color-mix(in srgb, var(--color-ink) 2.8%, transparent)',
      transition: 'background-color 140ms ease',
    },
    // Vim mode support: the static fat-cursor is fully transparent and invisible; cmSmoothCursor owns the smooth block caret and movement trail
    '.cm-fat-cursor': {
      opacity: '0 !important',
      backgroundColor: 'transparent !important',
      color: 'transparent !important',
      border: 'none !important',
      outline: 'none !important',
      boxShadow: 'none !important',
      pointerEvents: 'none !important',
    },
    '&:not(.cm-focused) .cm-fat-cursor': {
      opacity: '0 !important',
      backgroundColor: 'transparent !important',
      outline: 'none !important',
    },
    '.cm-panels:has(.cm-vim-panel input), .cm-panels-bottom:has(.cm-vim-panel input)': {
      position: 'static !important',
      height: '0 !important',
      minHeight: '0 !important',
      border: 'none !important',
      backgroundColor: 'transparent !important',
      overflow: 'visible !important',
      pointerEvents: 'none !important',
    },
    // Ordinary Vim bottom status display (notification bar when there's no input box)
    '.cm-vim-panel': {
      backgroundColor: 'var(--color-card, #1e1e2e) !important',
      color: 'var(--color-ink, #cdd6f4) !important',
      fontFamily: IDEA_MONO_FONT,
      fontSize: '12px',
      borderTop: '1px solid var(--color-line, rgba(255,255,255,0.1)) !important',
      padding: '4px 8px !important',
    },
    // Modern Command Palette floating command input card: horizontally centered on the page, moved vertically down to the position marked in the code-area red box (top: 120px), immersive faint-glass texture
    '.cm-vim-panel:has(input)': {
      position: 'fixed !important',
      top: '120px !important',
      bottom: 'auto !important',
      left: '50% !important',
      transform: 'translateX(-50%) !important',
      width: 'min(560px, calc(100vw - 64px)) !important',
      zIndex: '9999 !important',
      pointerEvents: 'auto !important',
      display: 'flex !important',
      alignItems: 'center !important',
      gap: '8px !important',
      padding: '8px 16px !important',
      borderRadius: '8px !important',
      backgroundColor: 'color-mix(in srgb, var(--color-card, #181825) 90%, transparent) !important',
      backdropFilter: 'blur(16px) saturate(180%) !important',
      WebkitBackdropFilter: 'blur(16px) saturate(180%) !important',
      border: '1px solid color-mix(in srgb, var(--color-seal, #38bdf8) 50%, var(--color-line, rgba(255,255,255,0.15))) !important',
      boxShadow:
        '0 20px 48px -4px rgba(0,0,0,0.65), 0 0 20px color-mix(in srgb, var(--color-seal, #38bdf8) 30%, transparent) !important',
      color: 'var(--color-ink, #cdd6f4) !important',
      fontFamily: IDEA_MONO_FONT,
      fontSize: '13.5px !important',
      animation: 'cm-vim-panel-pop 160ms cubic-bezier(0.16, 1, 0.3, 1)',
    },
    '.cm-vim-panel:has(input) > *': {
      display: 'flex !important',
      alignItems: 'center !important',
      width: '100% !important',
      gap: '6px !important',
    },
    '@keyframes cm-vim-panel-pop': {
      from: {
        opacity: 0,
        transform: 'translate(-50%, -12px) scale(0.97)',
      },
      to: {
        opacity: 1,
        transform: 'translate(-50%, 0) scale(1)',
      },
    },
    '.cm-vim-panel input': {
      flex: '1 1 auto',
      width: '100%',
      fontFamily: IDEA_MONO_FONT,
      fontSize: '13.5px',
      color: 'var(--color-ink, #cdd6f4) !important',
      backgroundColor: 'transparent !important',
      outline: 'none !important',
      border: 'none !important',
      caretColor: 'var(--color-seal, #38bdf8) !important',
      letterSpacing: '0.02em',
    },
    // Shared highlight style for all Vim regex search matches: low-saturation faint-glow background and soft border
    '.cm-searchMatch': {
      backgroundColor: 'color-mix(in srgb, var(--color-seal, #38bdf8) 22%, transparent) !important',
      borderRadius: '2px !important',
      outline: '1px solid color-mix(in srgb, var(--color-seal, #38bdf8) 45%, transparent) !important',
      transition: 'background-color 100ms ease, outline 100ms ease',
    },
    // Active match (the focused target when pressing n for next / N for previous): glowing outer highlight frame and translucent background
    '.cm-searchMatch.cm-searchMatch-selected, .cm-searchMatch-selected': {
      backgroundColor: 'color-mix(in srgb, var(--color-seal, #38bdf8) 55%, transparent) !important',
      outline: '1.5px solid var(--color-seal, #38bdf8) !important',
      boxShadow: '0 0 10px color-mix(in srgb, var(--color-seal, #38bdf8) 60%, transparent) !important',
      zIndex: 2,
    },
  })
}
