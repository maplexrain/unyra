/**
 * Typora-style WYSIWYG Markdown live preview editor (Live Preview Editor)
 *
 * Core design:
 * 1. Fully move past the traditional block popup / card editing experience, back
 *    to the single-canvas continuous editing of Typora and Obsidian Live Preview:
 *    the whole note sits before the eyes as a rendered typeset document; click
 *    anywhere to place the cursor and type, press Enter, delete.
 * 2. Syntax markers smartly hide/show (Typora's core interaction):
 *    - When the cursor leaves a heading, bold, italic, inline code, or quote
 *      block, the syntax symbols (e.g. #, **, *, `, >) fade out smoothly,
 *      presenting a clean typeset look;
 *    - When the cursor enters that element or line, the markers reappear so
 *      Markdown syntax can be edited directly.
 * 3. Strictly follow the global square-corner convention (rounded-none); no
 *    rounded-corner class names.
 */

import { memo, useEffect, useRef } from 'react'
import { Annotation, Compartment, EditorState, RangeSetBuilder } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  placeholder as cmPlaceholder,
  type ViewUpdate,
} from '@codemirror/view'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown'
import { languages as codeLanguages } from '@codemirror/language-data'
import { syntaxTree } from '@codemirror/language'
import { markdownHighlight } from '../../../lib/cmMarkdown'
import { normalizeEditorText, sameEditorText } from '../../../lib/editorText'
import { t } from '../../../i18n'

// 1. Line-level decoration plugin: heading font size, quote left border, code block background, horizontal divider and list layout
export const typoraLinePlugin = ViewPlugin.fromClass(
  class {
    decorations = Decoration.none
    constructor(view: EditorView) {
      this.decorations = this.build(view)
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) {
        this.decorations = this.build(u.view)
      }
    }
    build(view: EditorView) {
      const { state } = view
      const builder = new RangeSetBuilder<Decoration>()
      const tree = syntaxTree(state)

      for (let i = 1; i <= state.doc.lines; i++) {
        const line = state.doc.line(i)
        const nonSpace = line.text.search(/\S/)
        if (nonSpace < 0) continue

        // Collect leading non-space chars and trailing char positions, walk up the syntax-tree ancestors to determine block type
        const checkPositions = [line.from + nonSpace, Math.max(line.from + nonSpace, line.to - 1)]
        let headingLevel = 0
        let isQuote = false
        let isHr = false
        let isCode = false
        let isListItem = false
        let listDepth = 0

        for (const pos of checkPositions) {
          let cur: any = tree.resolveInner(pos, 1)
          let currentListDepth = 0
          while (cur && cur.name !== 'Document') {
            if (!headingLevel) {
              if (cur.name === 'ATXHeading1' || cur.name === 'SetextHeading1') headingLevel = 1
              else if (cur.name === 'ATXHeading2' || cur.name === 'SetextHeading2') headingLevel = 2
              else if (cur.name === 'ATXHeading3') headingLevel = 3
              else if (cur.name === 'ATXHeading4') headingLevel = 4
              else if (cur.name === 'ATXHeading5') headingLevel = 5
              else if (cur.name === 'ATXHeading6') headingLevel = 6
            }
            if (cur.name === 'Blockquote') isQuote = true
            if (cur.name === 'HorizontalRule') isHr = true
            if (cur.name === 'FencedCode' || cur.name === 'CodeBlock') isCode = true
            if (cur.name === 'ListItem') isListItem = true
            if (cur.name === 'BulletList' || cur.name === 'OrderedList') currentListDepth++
            cur = cur.parent
          }
          if (currentListDepth > listDepth) listDepth = currentListDepth
        }

        const classes: string[] = []
        if (headingLevel) classes.push('cm-typora-h' + headingLevel)
        if (isQuote) classes.push('cm-typora-quote')
        if (isHr) classes.push('cm-typora-hr')
        if (isCode) classes.push('cm-typora-code-line')
        if (isListItem) {
          classes.push('cm-typora-list-item')
          if (listDepth > 1) {
            classes.push('cm-typora-list-l' + Math.min(listDepth, 4))
          }
        }

        if (classes.length > 0) {
          builder.add(line.from, line.from, Decoration.line({ class: classes.join(' ') }))
        }
      }
      return builder.finish()
    }
  },
  { decorations: (v) => v.decorations }
)

// 2. Inline layout style plugin: bold, italic, inline code, strikethrough, hyperlink, etc.
export const typoraInlinePlugin = ViewPlugin.fromClass(
  class {
    decorations = Decoration.none
    constructor(view: EditorView) {
      this.decorations = this.build(view)
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) {
        this.decorations = this.build(u.view)
      }
    }
    build(view: EditorView) {
      const { state } = view
      const builder = new RangeSetBuilder<Decoration>()
      const tree = syntaxTree(state)
      const items: { from: number; to: number; cls: string }[] = []

      tree.iterate({
        enter(node) {
          if (node.name === 'StrongEmphasis') {
            items.push({ from: node.from, to: node.to, cls: 'cm-typora-bold' })
          } else if (node.name === 'Emphasis') {
            items.push({ from: node.from, to: node.to, cls: 'cm-typora-italic' })
          } else if (node.name === 'InlineCode') {
            items.push({ from: node.from, to: node.to, cls: 'cm-typora-inline-code' })
          } else if (node.name === 'Strikethrough') {
            items.push({ from: node.from, to: node.to, cls: 'cm-typora-strike' })
          } else if (node.name === 'Link') {
            items.push({ from: node.from, to: node.to, cls: 'cm-typora-link' })
          }
        },
      })

      // Guarantee strict ordered insertion front to back
      items.sort((a, b) => a.from - b.from || b.to - a.to)
      for (const item of items) {
        if (item.from < item.to) {
          builder.add(item.from, item.to, Decoration.mark({ class: item.cls }))
        }
      }
      return builder.finish()
    }
  },
  { decorations: (v) => v.decorations }
)

/** Native widget for unordered-list bullets: avoids baseline misalignment and sinking caused by CSS pseudo-elements and zero font size */
export class BulletWidget extends WidgetType {
  readonly depth: number
  readonly from: number

  constructor(depth: number, from: number) {
    super()
    this.depth = depth
    this.from = from
  }
  eq(other: BulletWidget) {
    return this.depth === other.depth && this.from === other.from
  }
  toDOM(view: EditorView) {
    const span = document.createElement('span')
    const depthCls = this.depth === 2 ? 'cm-typora-bullet-l2' : this.depth >= 3 ? 'cm-typora-bullet-l3' : ''
    span.className = `cm-typora-bullet ${depthCls}`.trim()
    span.textContent = this.depth === 2 ? '◦' : this.depth >= 3 ? '▪' : '•'
    span.setAttribute('aria-hidden', 'true')
    span.onmousedown = (e) => {
      e.preventDefault()
      view.dispatch({ selection: { anchor: this.from } })
      view.focus()
    }
    return span
  }
  ignoreEvent() {
    return true
  }
}

/** Native widget for task-list checkboxes: square-corner design, supports toggling the check state by mouse click directly */
export class TaskWidget extends WidgetType {
  readonly checked: boolean
  readonly pos: number

  constructor(checked: boolean, pos: number) {
    super()
    this.checked = checked
    this.pos = pos
  }
  eq(other: TaskWidget) {
    return this.checked === other.checked && this.pos === other.pos
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('span')
    wrap.className = `cm-typora-task ${this.checked ? 'cm-typora-task-checked' : 'cm-typora-task-unchecked'}`
    wrap.setAttribute('role', 'checkbox')
    wrap.setAttribute('aria-checked', String(this.checked))
    wrap.textContent = this.checked ? '✓' : ''
    wrap.onmousedown = (e) => {
      if (view.state.readOnly) return
      e.preventDefault()
      const replacement = this.checked ? '[ ]' : '[x]'
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 3, insert: replacement },
      })
    }
    return wrap
  }
  ignoreEvent() {
    return true
  }
}

// 3. Marker hide/show plugin (Typora core interaction): when the cursor is not resting on it, hide the Markdown markers and render typeset; when the cursor reaches it, the marker appears in place
export const typoraDelimiterPlugin = ViewPlugin.fromClass(
  class {
    decorations = Decoration.none
    constructor(view: EditorView) {
      this.decorations = this.build(view)
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet) {
        this.decorations = this.build(u.view)
      }
    }
    build(view: EditorView) {
      const { state } = view
      const builder = new RangeSetBuilder<Decoration>()
      const tree = syntaxTree(state)
      const sel = state.selection.main
      const items: { from: number; to: number; deco: Decoration }[] = []

      tree.iterate({
        enter(node) {
          if (
            node.name === 'HeaderMark' ||
            node.name === 'EmphasisMark' ||
            node.name === 'CodeMark' ||
            node.name === 'QuoteMark'
          ) {
            const isLineScope = node.name === 'HeaderMark' || node.name === 'QuoteMark'
            const parent = node.node.parent

            let from = node.from
            let to = node.to
            if (isLineScope && state.sliceDoc(to, to + 1) === ' ') {
              to += 1
            }

            let isActive = false
            if (isLineScope) {
              // Key: headings and quotes expand only when the cursor touches the marker area (line start to marker end);
              // while moving the cursor or typing inside the heading body, the marker stays hidden and the whole line does not shift horizontally
              isActive = sel.empty
                ? sel.from <= to && sel.from >= from
                : sel.from <= to && sel.to >= from
            } else if (parent) {
              isActive = sel.from <= parent.to && sel.to >= parent.from
            }

            items.push({
              from,
              to,
              deco: isActive
                ? Decoration.mark({ class: 'cm-typora-mark-active' })
                : Decoration.replace({}),
            })
          } else if (node.name === 'HorizontalRule') {
            const line = state.doc.lineAt(node.from)
            const isActive = sel.from <= line.to && sel.to >= line.from
            items.push({
              from: node.from,
              to: node.to,
              deco: Decoration.mark({ class: isActive ? 'cm-typora-hr-text-active' : 'cm-typora-hr-text-hidden' }),
            })
          } else if (node.name === 'ListMark') {
            const parent = node.node.parent
            const grandParent = parent?.parent
            const isOrdered = grandParent?.name === 'OrderedList'
            const hasTask = (parent?.getChildren('Task').length ?? 0) > 0

            let from = node.from
            let to = node.to
            if (state.sliceDoc(to, to + 1) === ' ') {
              to += 1
            }

            // Show the source when the cursor enters the marker area or the selection covers the marker; otherwise keep the clean typeset render
            const isMarkActive = sel.empty
              ? sel.from < to && sel.from >= from
              : sel.from < to && sel.to > from

            if (isMarkActive) {
              items.push({ from, to, deco: Decoration.mark({ class: 'cm-typora-mark-active' }) })
            } else {
              if (hasTask) {
                // Task-list row: the leading - marker folds into a placeholder directly; TaskMarker renders the checkbox
                items.push({ from, to, deco: Decoration.replace({}) })
              } else if (isOrdered) {
                // Ordered-list row: keep the number, highlight the ordinal
                items.push({ from, to, deco: Decoration.mark({ class: 'cm-typora-ordered-mark' }) })
              } else {
                // Unordered-list row: replace with the native BulletWidget at the nesting depth, shown as a bullet
                let depth = 1
                let p = grandParent?.parent
                while (p && p.name !== 'Document') {
                  if (p.name === 'BulletList' || p.name === 'OrderedList') depth++
                  p = p.parent
                }
                items.push({
                  from,
                  to,
                  deco: Decoration.replace({ widget: new BulletWidget(depth, from) }),
                })
              }
            }
          } else if (node.name === 'TaskMarker') {
            let from = node.from
            let to = node.to
            if (state.sliceDoc(to, to + 1) === ' ') {
              to += 1
            }

            const isMarkActive = sel.empty
              ? sel.from < to && sel.from >= from
              : sel.from < to && sel.to > from

            if (isMarkActive) {
              items.push({ from, to, deco: Decoration.mark({ class: 'cm-typora-mark-active' }) })
            } else {
              const rawText = state.sliceDoc(node.from, node.to).toLowerCase()
              const isChecked = rawText.includes('x')
              items.push({
                from,
                to,
                deco: Decoration.replace({ widget: new TaskWidget(isChecked, node.from) }),
              })
            }
          } else if (node.name === 'Link') {
            // Hyperlink [text](url): when inactive with the cursor outside, hide [ and ](url), keep text only; expand fully when active
            const isLinkActive = sel.from <= node.to && sel.to >= node.from
            if (!isLinkActive) {
              const text = state.sliceDoc(node.from, node.to)
              const closingBracket = text.indexOf('](')
              if (closingBracket !== -1) {
                // Hide the first [
                items.push({ from: node.from, to: node.from + 1, deco: Decoration.replace({}) })
                // Hide ](...)
                items.push({ from: node.from + closingBracket, to: node.to, deco: Decoration.replace({}) })
              }
            }
          }
        },
      })

      items.sort((a, b) => a.from - b.from || b.to - a.to)
      for (const item of items) {
        if (item.from < item.to) {
          builder.add(item.from, item.to, item.deco)
        }
      }
      return builder.finish()
    }
  },
  { decorations: (v) => v.decorations }
)

/** Layout theme and square-corner convention for Typora live preview */
const typoraTheme = EditorView.theme({
  '&': {
    height: 'auto',
    backgroundColor: 'transparent',
    color: 'var(--color-ink)',
    fontFamily: 'inherit',
    lineHeight: '1.8',
  },
  '.cm-scroller': {
    overflow: 'visible',
    fontFamily: 'inherit',
    lineHeight: '1.8',
  },
  '.cm-content': {
    paddingTop: '6px',
    paddingBottom: '32px',
    paddingLeft: '0',
    paddingRight: '0',
    caretColor: 'var(--color-seal)',
    maxWidth: '100%',
    fontSize: 'calc(14.5px * var(--doc-scale, 1))',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-placeholder': {
    color: 'var(--color-ink-faint)',
    fontStyle: 'italic',
    fontSize: '13px',
  },
  '.cm-selectionBackground': {
    backgroundColor: 'color-mix(in srgb, var(--color-seal) 22%, transparent) !important',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--color-seal)',
    borderLeftWidth: '2px',
  },
  '.cm-line': {
    padding: '1.5px 0',
    marginTop: '0 !important',
    marginBottom: '0 !important',
  },

  /* Heading system (large-heading layout) */
  '.cm-typora-h1': {
    fontSize: '1.85em !important',
    fontWeight: '700 !important',
    lineHeight: '1.3',
    color: 'var(--color-ink-strong)',
    paddingTop: '0.7em',
    paddingBottom: '0.25em',
  },
  '.cm-typora-h1 span': {
    fontSize: 'inherit !important',
    lineHeight: 'inherit',
  },
  '.cm-typora-h2': {
    fontSize: '1.45em !important',
    fontWeight: '650 !important',
    lineHeight: '1.35',
    color: 'var(--color-ink-strong)',
    paddingTop: '0.55em',
    paddingBottom: '0.2em',
    borderBottom: '1px solid color-mix(in srgb, var(--color-line) 60%, transparent)',
  },
  '.cm-typora-h2 span': {
    fontSize: 'inherit !important',
    lineHeight: 'inherit',
  },
  '.cm-typora-h3': {
    fontSize: '1.22em !important',
    fontWeight: '600 !important',
    lineHeight: '1.4',
    color: 'var(--color-ink-strong)',
    paddingTop: '0.45em',
    paddingBottom: '0.15em',
  },
  '.cm-typora-h3 span': {
    fontSize: 'inherit !important',
    lineHeight: 'inherit',
  },
  '.cm-typora-h4': {
    fontSize: '1.08em !important',
    fontWeight: '600 !important',
    paddingTop: '0.35em',
    paddingBottom: '0.15em',
    color: 'var(--color-ink-strong)',
  },
  '.cm-typora-h4 span': {
    fontSize: 'inherit !important',
    lineHeight: 'inherit',
  },
  '.cm-typora-h5': {
    fontSize: '1em !important',
    fontWeight: '600 !important',
    color: 'var(--color-ink-strong)',
  },
  '.cm-typora-h6': {
    fontSize: '0.92em !important',
    fontWeight: '600 !important',
    color: 'var(--color-ink-soft)',
  },

  /* Quote block style */
  '.cm-typora-quote': {
    borderLeft: '3px solid var(--color-seal)',
    paddingLeft: '14px',
    fontStyle: 'italic',
    color: 'var(--color-ink-soft)',
    backgroundColor: 'color-mix(in srgb, var(--color-paper-deep) 35%, transparent)',
  },

  /* Horizontal divider: hide the markdown source --- by default, present a clean line; editing markers surface when the cursor moves in */
  '.cm-typora-hr': {
    position: 'relative',
    minHeight: '1.6em',
    lineHeight: '1.6em',
    paddingTop: '0.55em',
    paddingBottom: '0.55em',
    margin: '0',
    cursor: 'text',
  },
  '.cm-typora-hr::after': {
    content: '""',
    position: 'absolute',
    left: '0',
    right: '0',
    top: '50%',
    transform: 'translateY(-50%)',
    height: '1px',
    backgroundColor: 'var(--color-line)',
    pointerEvents: 'none',
  },
  '.cm-typora-hr-text-hidden': {
    display: 'inline-block',
    fontSize: '0 !important',
    lineHeight: '0 !important',
    color: 'transparent !important',
    opacity: '0 !important',
    width: '0 !important',
    height: '0 !important',
    overflow: 'hidden',
    userSelect: 'none',
    pointerEvents: 'none',
  },
  '.cm-typora-hr-text-active': {
    position: 'relative',
    zIndex: '2',
    display: 'inline-block',
    fontFamily: 'var(--font-code, monospace)',
    fontSize: '0.78em',
    padding: '1px 8px',
    backgroundColor: 'var(--color-paper-deep)',
    color: 'var(--color-seal)',
    border: '1px solid var(--color-line)',
    borderRadius: '0px',
    userSelect: 'none',
    lineHeight: '1.4',
  },

  /* List item and nesting layout */
  '.cm-typora-list-item': {
    paddingLeft: '0.25em',
  },
  '.cm-typora-list-l2': {
    paddingLeft: '1.5em',
  },
  '.cm-typora-list-l3': {
    paddingLeft: '2.75em',
  },
  '.cm-typora-list-l4': {
    paddingLeft: '4em',
  },

  /* Unordered-list bullet native widget layout */
  '.cm-typora-bullet': {
    display: 'inline-block',
    color: 'var(--color-seal)',
    fontWeight: '700',
    width: '1.25em',
    textAlign: 'left',
    userSelect: 'none',
    lineHeight: 'inherit',
    verticalAlign: 'baseline',
  },
  '.cm-typora-bullet-l2': {
    fontSize: '0.9em',
    color: 'var(--color-seal)',
  },
  '.cm-typora-bullet-l3': {
    fontSize: '0.85em',
    color: 'var(--color-ink-soft)',
  },

  /* Ordered-list ordinal */
  '.cm-typora-ordered-mark': {
    display: 'inline-block',
    minWidth: '1.3em',
    color: 'var(--color-seal)',
    fontWeight: '600',
    fontVariantNumeric: 'tabular-nums',
  },

  /* Task-list checkbox widget (strictly follow the site-wide square-corner convention rounded-none / borderRadius: 0px) */
  '.cm-typora-task': {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '14px',
    height: '14px',
    marginRight: '0.55em',
    verticalAlign: 'middle',
    userSelect: 'none',
    cursor: 'pointer',
    boxSizing: 'border-box',
    lineHeight: '1',
    fontSize: '10px',
    fontWeight: '700',
  },
  '.cm-typora-task-unchecked': {
    border: '1.5px solid var(--color-ink-soft)',
    borderRadius: '0px',
    backgroundColor: 'transparent',
    color: 'transparent',
  },
  '.cm-typora-task-checked': {
    border: '1.5px solid var(--color-seal)',
    borderRadius: '0px',
    backgroundColor: 'var(--color-seal)',
    color: 'var(--color-paper, #ffffff)',
  },

  /* Code block row background and monospace font */
  '.cm-typora-code-line': {
    fontFamily: 'var(--font-code, monospace)',
    backgroundColor: 'color-mix(in srgb, var(--color-paper-deep) 70%, transparent)',
    paddingLeft: '14px',
    paddingRight: '14px',
    fontSize: '0.9em',
  },

  /* Inline styles */
  '.cm-typora-bold': {
    fontWeight: '700',
    color: 'var(--color-ink-strong)',
  },
  '.cm-typora-italic': {
    fontStyle: 'italic',
  },
  '.cm-typora-inline-code': {
    fontFamily: 'var(--font-code, monospace)',
    backgroundColor: 'var(--color-paper-deep)',
    border: '1px solid var(--color-line)',
    borderRadius: '0px !important',
    padding: '1px 5px',
    fontSize: '0.88em',
    color: 'var(--color-seal-deep, var(--color-ink))',
  },
  '.cm-typora-strike': {
    textDecoration: 'line-through',
    opacity: '0.65',
  },
  '.cm-typora-link': {
    color: 'var(--color-seal)',
    textDecoration: 'underline',
    textUnderlineOffset: '3px',
  },

  /* Marker hide/show control */
  '.cm-typora-mark-hidden': {
    display: 'inline-block',
    width: '0 !important',
    height: '0 !important',
    fontSize: '0 !important',
    lineHeight: '0 !important',
    opacity: '0 !important',
    overflow: 'hidden !important',
    verticalAlign: 'middle !important',
    pointerEvents: 'none !important',
  },
  '.cm-typora-mark-active': {
    fontFamily: 'var(--font-code, monospace)',
    fontSize: '0.82em',
    opacity: '0.55',
    color: 'var(--color-seal)',
    userSelect: 'none',
  },
})

const readOnlyComp = new Compartment()

/** Mark 'external body synced from above', distinguishing it from user input (see updateListener) */
const externalDocSync = Annotation.define<boolean>()

interface Props {
  content: string
  onChange?: (next: string) => void
  readOnly?: boolean
  placeholder?: string
}

export const TyporaLiveEditor = memo(function TyporaLiveEditor({
  content,
  onChange,
  readOnly = false,
  placeholder,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const valueRef = useRef(content)
  const changeRef = useRef(onChange)
  changeRef.current = onChange

  // Initialize the CodeMirror 6 live preview view
  useEffect(() => {
    if (!hostRef.current) return

    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: valueRef.current,
        extensions: [
          history(),
          keymap.of([indentWithTab, ...closeBracketsKeymap, ...markdownKeymap, ...defaultKeymap, ...historyKeymap]),
          closeBrackets(),
          bracketMatching(),
          indentOnInput(),
          indentUnit.of('  '),
          EditorView.lineWrapping,
          readOnlyComp.of(EditorState.readOnly.of(readOnly)),
          markdown({ base: markdownLanguage, codeLanguages }),
          cmPlaceholder(placeholder ?? t('Write a note… (WYSIWYG live editing, Markdown supported)')),
          syntaxHighlighting(markdownHighlight),
          typoraLinePlugin,
          typoraInlinePlugin,
          typoraDelimiterPlugin,
          typoraTheme,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const next = update.state.doc.toString()
              valueRef.current = next
              // External content sync is not user editing; cannot send onChange back to generate a fake draft
              const fromUser = update.transactions.some(
                (tr) => tr.docChanged && !tr.annotation(externalDocSync),
              )
              if (fromUser) changeRef.current?.(next)
            }
          }),
        ],
      }),
    })

    viewRef.current = view

    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [placeholder])

  // Respond to read-only state change
  useEffect(() => {
    if (viewRef.current) {
      viewRef.current.dispatch({
        effects: readOnlyComp.reconfigure(EditorState.readOnly.of(readOnly)),
      })
    }
  }, [readOnly])

  // Respond to external content change (e.g. draft undo, external write)
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    // If it matches the latest local value (CRLF / LF difference still counts as match), the parent re-rendered due to internal typing,
    // do not dispatch again: that would break the selection and be treated as a user edit.
    if (sameEditorText(content, valueRef.current)) return
    const currentDoc = view.state.doc.toString()
    const normContent = normalizeEditorText(content)
    if (sameEditorText(normContent, currentDoc)) {
      valueRef.current = normContent
      return
    }
    valueRef.current = normContent
    const prevSel = view.state.selection.main
    const safeAnchor = Math.min(prevSel.anchor, normContent.length)
    const safeHead = Math.min(prevSel.head, normContent.length)
    view.dispatch({
      changes: { from: 0, to: currentDoc.length, insert: normContent },
      selection: { anchor: safeAnchor, head: safeHead },
      annotations: externalDocSync.of(true),
    })
  }, [content])

  return (
    <div
      ref={hostRef}
      className="typora-live-editor w-full min-h-[360px] select-text outline-none rounded-none"
    />
  )
})
