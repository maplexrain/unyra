import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Annotation, Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap, placeholder as cmPlaceholder, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { AlignLeft, Loader2, RefreshCw } from 'lucide-react'
import {
  createRestoredEditorState,
  debouncedSaveEditorHistory,
  flushEditorHistory,
  loadEditorHistory,
} from '../../lib/cmHistoryPersistence'
import {
  syntaxHighlighting,
  indentOnInput,
  indentUnit,
  bracketMatching,
  LanguageDescription,
  foldGutter,
  foldKeymap,
  foldEffect,
  unfoldEffect,
} from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages as codeLanguages } from '@codemirror/language-data'
import { countSourceWords } from '../../lib/wordCount'
import { useSourceFormat } from './useSourceFormat'
import { installVimPromptBridge } from '../../lib/commandBarFocus'
import { getAppearance, setAppearance, clampEditorScale, SCALE_ZOOM_STEP, SCALE_HUD_MS } from '../../lib/appearance'
import { markdownEditorTheme, markdownHighlight } from '../../lib/cmMarkdown'
import { smoothCursor } from '../../lib/cmSmoothCursor'
import { scopeHighlight } from '../../lib/cmScopeHighlight'
import { bracketPairGuides } from '../../lib/cmBracketGuides'
import { vimActiveSearchMatchHighlight } from '../../lib/cmSearchHighlight'
import { vim, Vim } from '@replit/codemirror-vim'
import { isVimEnabled, subscribeVimEnabled } from '../../lib/vimSettings'
import { onVimModeChanged } from '../../lib/imeSwitch'
import { loadAndApplyVimrc } from '../../lib/vimConfig'
import { registerVimExCommands, setVimEditorBridge, type SyncResult } from '../../lib/vimCommands'
import { foldCurrentScope, unfoldCurrentScope } from '../../lib/cmFoldScope'
import { bindingOf, comboFromEvent, formatCombo } from '../../lib/shortcuts'
import { takeSourceReveal, subscribeSourceReveal, type SourceReveal } from '../../lib/docReveal'
import { useDocScroll } from '../../lib/docScroll'
import { sameEditorText } from '../../lib/editorText'
import { EditorCursorBindingContext } from './editor/LiveSplitPreview'
import { PreviewSelectionLinkContext } from './editor/selectionLink'
import { t } from '../../i18n'

/**
 * Source view: edit the document source directly. The editor is **CodeMirror 6** —
 * lightweight (bundled per module; only the language parsers used enter the bundle), fully
 * local (not one line of code goes over the network), with ready-made highlighting for
 * markdown and dozens of languages. The previous hand-written contenteditable kept
 * bouncing back on browser details like 'what node a line break should be'; these are
 * exactly the problems a mature editor is built to solve, so we do not reinvent them.
 *
 * Colors all live on the `--color-code-*` CSS variable group (same palette as body code
 * blocks, see styles/code.css): switching theme only swaps variables, and the document in
 * the editor need not be re-parsed.
 *
 * The component itself **holds no content**: value comes from above, onChange hands it back
 * to above (the parent records it in the draft area, see learn/drafts). Only a mismatch
 * between value and the editor is an external change (draft discarded, external file
 * changed); only then is the whole text replaced. Ctrl+S is not handled here: it is an
 * action registered in the shortcut registry (see learn.save in lib/shortcuts).
 */

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error'

/** Transaction mark used to flag real committed folds and skip the collapse-animation interception */
const skipFoldAnim = Annotation.define<boolean>()

/**
 * Mark applied when the parent syncs `value` into the editor.
 *
 * `docChanged` in `updateListener` cannot tell apart 'the user typed' and 'the parent
 * pushed new body down'; without this mark, external sync (disk read, external file change,
 * baseline update after save) would be treated as a user edit and handed back to
 * `onChange`, conjuring a draft out of thin air — a CRLF file showing 'unsaved' as soon as
 * opened is exactly this path. Only transactions carrying this mark are skipped;
 * programmatic but user-initiated changes such as formatting and Vim commands carry no
 * mark and still count as edits.
 */
const externalDocSync = Annotation.define<boolean>()

const STATE_TEXT: Record<SaveState, string> = {
  saved: 'Saved',
  dirty: 'Unsaved',
  saving: 'Saving…',
  error: 'Save failed',
}

const STATE_TONE: Record<SaveState, string> = {
  saved: 'text-ink-faint',
  dirty: 'text-warn-deep',
  saving: 'text-ink-faint',
  error: 'text-seal-deep',
}

/**
 * Palette and theme live in lib/cmMarkdown: code body and line-number divider keep a
 * comfortable 14px padding. Reserving space for the left floating tool strip (DocFloat) is
 * **not done in the editor** — the old approach widened the gutter with gutterLeft:50,
 * which after a split swap (edit on the right) became an ownerless empty column; now the
 * reserved space lives uniformly on GroupBody's body box (pl-[50px], same condition
 * whether the strip renders), and the editor only handles the body.
 */
const editorTheme = markdownEditorTheme({ top: 14, bottom: 24, left: 14, right: 24 })

/** Language configured on demand by extension (markdown inline code blocks also highlight individually); other extensions fall back to the language-data table */
const langComp = new Compartment()
const readOnlyComp = new Compartment()
const vimComp = new Compartment()
const wrapComp = new Compartment()

function getVimExtensions(enabled: boolean): Extension[] {
  if (!enabled) return []
  return [vim(), vimActiveSearchMatchHighlight()]
}

function getInitialLanguageExtensions(ext?: string): Extension[] {
  if (!ext || /\.(md|markdown)$/i.test(ext)) return [markdown({ base: markdownLanguage, codeLanguages })]
  const desc = LanguageDescription.matchFilename(codeLanguages, 'x' + ext)
  if (desc?.support) return [desc.support]
  return []
}

async function languageExtensions(ext?: string): Promise<Extension[]> {
  if (!ext || /\.(md|markdown)$/i.test(ext)) return [markdown({ base: markdownLanguage, codeLanguages })]
  const desc = LanguageDescription.matchFilename(codeLanguages, 'x' + ext)
  if (!desc) return []
  const support = await desc.load().catch(() => null)
  return support ? [support] : []
}

interface Props {
  value: string
  onChange: (next: string) => void
  /** Save status (maintained by the parent: only it knows where the content went and whether it was saved) */
  state: SaveState
  /** Reason for save failure (shown when state is error) */
  error?: string
  /** The bottom-left caption: which file this is */
  label: string
  /** Extension (with dot, e.g. '.py'): the syntax-highlight language is chosen by it; unrecognized means plain text */
  ext?: string
  /** Read-only (e.g. while waiting for the super mentor to write this section) */
  readOnly?: boolean
  placeholder?: string
  /** Body font-size factor, shared with the preview view (see docScale in lib/appearance) */
  scale?: number
  /** Last edit position (px): restored once on mount, see lib/docScroll */
  scrollTop?: number
  /** Scroll-position reporting (kept separately from preview: edit position and reading position are two different things) */
  onScrollTop?: (top: number) => void
  /**
   * Claim voucher for 'reveal source' (see lib/docReveal): when 'reveal source' is chosen
   * via right-click in the preview, the parent first sets down 'which section is selected'
   * before switching to this view; on editor mount it claims and selects by it. Entering
   * via the manual 'source' button leaves the slot empty, claims null, and behaves exactly
   * as before.
   */
  revealKey?: string
  /** Allows host actions triggered by Vim colon commands, such as tab close and split */
  onCloseTab?: (force?: boolean) => void
  onCloseOtherTabs?: (force?: boolean, opts?: { skipDirty?: boolean }) => void
  onNewTab?: () => void
  onSplitView?: (direction: 'horizontal' | 'vertical') => void
  onCustomSave?: (force?: boolean) => Promise<boolean | void> | boolean | void
  /**
   * Manually align the current file with disk (re-read from disk). With no draft, load the
   * disk version directly; with a draft, refuse by default and discard it only when
   * force=true (:sync!).
   */
  onSync?: (force?: boolean) => Promise<SyncResult> | SyncResult
  /** Dedicated key for persisting undo history (e.g. absolute file path or tabKey) */
  historyKey?: string
}

/**
 * The shortcut for folding / expanding the current code block is **not hard-coded in
 * CodeMirror**: after the binding changes in the settings panel, each keypress here reads
 * the current combination from the registry (bindingOf), so the old combination stops
 * working at once.
 *
 * Why not the global useShortcut: a split screen can open multiple SourceEditors at once,
 * while lib/shortcuts handlers keep only one subscription per id; placing it on each
 * EditorView's DOM handler lets the focused pane fold itself without competing with other
 * editors for registration.
 */
const foldShortcutHandler = EditorView.domEventHandlers({
  keydown: (event, view) => {
    if (event.defaultPrevented || event.isComposing) return false
    // Take over only combinations with Ctrl / Alt / Meta: bare keys and Shift+keys are editor input, must not be stolen.
    if (!event.ctrlKey && !event.altKey && !event.metaKey) return false
    const combo = comboFromEvent(event)
    if (!combo) return false
    const comboText = formatCombo(combo)
    if (comboText === bindingOf('source.foldCurrent')) {
      event.preventDefault()
      foldCurrentScope(view)
      return true
    }
    if (comboText === bindingOf('source.unfoldCurrent')) {
      event.preventDefault()
      unfoldCurrentScope(view)
      return true
    }
    return false
  },
})

export default function SourceEditor({
  value,
  onChange,
  state,
  error,
  label,
  ext,
  readOnly = false,
  placeholder,
  scale = 1,
  scrollTop,
  onScrollTop,
  revealKey,
  onCloseTab,
  onCloseOtherTabs,
  onNewTab,
  onSplitView,
  onCustomSave,
  onSync,
  historyKey,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  /** Selection channel for split preview (see editor/selectionLink); null in single-pane edit */
  const previewSelectionLink = useContext(PreviewSelectionLinkContext)
  const [vimActive, setVimActive] = useState<boolean>(() => isVimEnabled())
  const [syncing, setSyncing] = useState(false)
  const bridgeActionsRef = useRef({ onCloseTab, onCloseOtherTabs, onNewTab, onSplitView, onCustomSave, onSync })
  useEffect(() => {
    bridgeActionsRef.current = { onCloseTab, onCloseOtherTabs, onNewTab, onSplitView, onCustomSave, onSync }
  }, [onCloseTab, onCloseOtherTabs, onNewTab, onSplitView, onCustomSave, onSync])

  /*
   * After selecting text in the split preview → scroll the edit pane to the same section
   * and select it. Only dispatch selection + scrollIntoView, **no focus**: the user is
   * still selecting words in the reading pane; if focus were stolen, the next drag
   * selection breaks. The edit pane selecting its own text does not go through this channel.
   */
  useEffect(() => {
    if (!previewSelectionLink) return
    return previewSelectionLink.subscribe((span) => {
      const view = viewRef.current
      if (!view) return
      const len = view.state.doc.length
      const anchor = Math.max(0, Math.min(span.start, len))
      const head = Math.max(0, Math.min(span.end, len))
      if (head <= anchor) return
      view.dispatch({ selection: { anchor, head }, scrollIntoView: true })
    })
  }, [previewSelectionLink])
  /** Latest value passed in from above: in updateListener only 'the user actually changed something' is handed out */
  const valueRef = useRef(value)
  const changeRef = useRef(onChange)
  const labelRef = useRef(label)
  const extRef = useRef(ext)
  const readOnlyRef = useRef(readOnly)
  const { formatting, formatNote, canFormat, handleFormat, formatActionRef } = useSourceFormat({
    viewRef,
    ext,
    label,
    readOnly,
    extRef,
    labelRef,
    readOnlyRef,
  })
  useEffect(() => {
    changeRef.current = onChange
  }, [onChange])
  useEffect(() => {
    labelRef.current = label
    extRef.current = ext
    readOnlyRef.current = readOnly
  }, [label, ext, readOnly])

  /**
   * The single entry for manual sync (shared by the button and :sync). The bridge object is
   * registered once at editor mount, so a ref keeps the latest callback here, avoiding
   * capturing an undefined onSync at mount.
   */
  const runSync = useCallback(
    async (force = false): Promise<SyncResult> => {
      if (!bridgeActionsRef.current.onSync) {
        return { ok: false, message: t('Sync is not supported for this file') }
      }
      setSyncing(true)
      try {
        return await bridgeActionsRef.current.onSync(force)
      } catch {
        return { ok: false, message: t('Sync failed') }
      } finally {
        setSyncing(false)
      }
    },
    [],
  )
  const runSyncRef = useRef(runSync)
  useEffect(() => {
    runSyncRef.current = runSync
  }, [runSync])

  // Two-pane live preview cursor position binding
  const onCursorRatio = useContext(EditorCursorBindingContext)
  const cursorRatioRef = useRef(onCursorRatio)
  useEffect(() => {
    cursorRatioRef.current = onCursorRatio
  }, [onCursorRatio])

  /**
   * The one-off 'reveal source' request (see lib/docReveal): **claimed once at mount, this
   * same copy used thereafter**.
   *
   * Why claim during render, with a done sentinel:
   * - Must know before useDocScroll that 'this time we arrived via reveal' — that time
   *   **must not** restore the last edit position, otherwise the next frame yanks the
   *   selection just scrolled into view back to the old place;
   * - Under StrictMode the effect runs twice (unmount and rebuild the editor once); the
   *   request in the slot is gone after being claimed, so the second pass would get null
   *   and drop the selection on the spot. The sentinel lets both passes get the same copy.
   */
  const revealRef = useRef<{ taken: boolean; value: SourceReveal | null }>({ taken: false, value: null })
  if (!revealRef.current.taken) {
    revealRef.current.taken = true
    revealRef.current.value = revealKey ? takeSourceReveal(revealKey) : null
  }
  const reveal = revealRef.current.value

  /**
   * The callback returning the scroll element must be **stable**: useDocScroll takes it as
   * an effect dependency; an arrow written fresh each render would make the scroll listener
   * detach and reattach repeatedly — and on detach a position report is also resent,
   * equal to writing to disk for nothing. The view persists until unmount (language changes
   * go through a compartment reconfigure, not an instance rebuild), and scrollDOM stays the
   * same throughout.
   */
  const getScrollEl = useCallback((): HTMLElement | null => viewRef.current?.scrollDOM ?? null, [])
  // Edit position and reading position are kept separately (keys split by the parent): sharing one slot, switching views would yank each other.
  // The reveal-source arrival does not restore the old position — the landing point is selected and scrolled to by the effect below
  useDocScroll(getScrollEl, reveal ? undefined : scrollTop, onScrollTop, true)

  // Mount: create the view; unmount: destroy it
  useEffect(() => {
    const foldingKeys = new Set<string>()
    const effectiveHistKey = historyKey || label || ''
    const savedHistory = effectiveHistKey ? loadEditorHistory(effectiveHistKey) : null

    const editorExtensions = [
      history(),
      foldShortcutHandler,
      keymap.of([
            indentWithTab,
            {
              key: 'Shift-Alt-f',
              run: () => {
                formatActionRef.current()
                return true
              },
            },
            ...closeBracketsKeymap,
            ...foldKeymap,
            ...defaultKeymap,
            // Remove the non-standard Mod-u (undoSelection) key binding bundled with CodeMirror's history extension,
            // to fully prevent Ctrl+U from colliding with standard Vim half-page scrolling and being misfired as undo
            ...historyKeymap.filter((k) => k.key !== 'Mod-u' && k.key !== 'Alt-u'),
          ]),
          // Highlight the left code line numbers and the current cursor row background
          lineNumbers(),
          highlightActiveLineGutter(),
          // Code block folding: supports HTML tags, JS/TS functions, classes, objects, Markdown sections, and other multilingual block folding; injects smooth transition effects
          foldGutter({
            markerDOM(open) {
              const el = document.createElement('span')
              el.className = `cm-fold-marker ${open ? 'cm-fold-marker-open' : 'cm-fold-marker-folded'}`
              el.setAttribute('aria-hidden', 'true')
              el.setAttribute('title', t(open ? 'Collapse code block' : 'Expand code block'))
              el.innerHTML =
                '<svg class="cm-fold-chevron" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4l4 4-4 4" /></svg>'
              return el
            },
          }),
          // Intercept the block fold action: run a smooth upward collapse fade before removing the code lines, eliminating the snap of an instant collapse
          EditorState.transactionFilter.of((tr) => {
            if (tr.annotation(skipFoldAnim) || tr.docChanged) return tr
            const foldEff = tr.effects.find((e) => e.is(foldEffect))
            if (!foldEff) return tr

            const { from, to } = foldEff.value
            const key = `${from}:${to}`
            if (foldingKeys.has(key)) return []

            const view = viewRef.current
            if (!view) return tr

            const doc = tr.startState.doc
            if (from >= doc.length) return tr

            foldingKeys.add(key)
            const startLine = doc.lineAt(from).number
            const endLine = doc.lineAt(to).number

            // Run a smooth upward shrink-fade animation on rows about to fold within the visible viewport
            let maxDuration = 160
            try {
              const totalLines = Math.min(endLine, startLine + 35)
              for (let l = startLine + 1; l <= totalLines; l++) {
                try {
                  const line = doc.line(l)
                  const dom = view.domAtPos(line.from)
                  const el = ((dom.node.nodeType === 1 ? dom.node : dom.node.parentElement) as HTMLElement | null)?.closest?.('.cm-line') as HTMLElement | null
                  if (el) {
                    el.animate(
                      [
                        { opacity: 1, transform: 'translateY(0) scaleY(1)', transformOrigin: 'top center' },
                        { opacity: 0, transform: 'translateY(-8px) scaleY(0.9)', transformOrigin: 'top center' },
                      ],
                      {
                        duration: 160,
                        delay: Math.min((l - startLine - 1) * 6, 60),
                        easing: 'cubic-bezier(0.25, 1, 0.5, 1)',
                        fill: 'forwards',
                      },
                    )
                  }
                } catch {
                  // Skip nodes outside the viewport
                }
              }
            } catch {
              maxDuration = 0
            }

            // After the collapse animation finishes, formally commit the fold transaction carrying the skip-animation mark
            window.setTimeout(() => {
              foldingKeys.delete(key)
              const v = viewRef.current
              if (!v) return
              if (from <= v.state.doc.length && to <= v.state.doc.length) {
                v.dispatch({
                  effects: foldEffect.of({ from, to }),
                  annotations: skipFoldAnim.of(true),
                })
              }
            }, maxDuration)

            return []
          }),
          // Professional selection drawing layer: renders a smooth glowing selection under the text, preserving each token's syntax highlight intact
          drawSelection(),
          // Layered highlight for the code block (current scope) and the current cursor row background
          scopeHighlight(),
          highlightActiveLine(),
          // Smoothly moving virtual cursor animation
          smoothCursor(),
          // Symbol auto-completion (typing ( [ { " ' ` brings the other half, skipping and deleting in pairs) and bracket-pair highlight
          closeBrackets(),
          bracketMatching(),
          // Draw coherent helper connecting lines for paired symbols across lines ({} [] ()); same-line pairs are excluded automatically
          bracketPairGuides(),
          // Auto-indent: a line break inherits the previous line's indentation; where the language has syntax, indent by it; indent unit is two spaces
          indentOnInput(),
          indentUnit.of('  '),
          // Text files wrap **by default** (user convention 2026-12-14: long lines should not be hidden by horizontal scroll);
          // :nowrap / :wrap can still be toggled live; neither direction changes the file content
          wrapComp.of(EditorView.lineWrapping),
          vimComp.of(getVimExtensions(isVimEnabled())),
          readOnlyComp.of([]),
          langComp.of(getInitialLanguageExtensions(ext)),
          cmPlaceholder(placeholder ?? ''),
          syntaxHighlighting(markdownHighlight),
          editorTheme,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const next = update.state.doc.toString()
              valueRef.current = next
              // Only document changes 'not synced in from above' count as user edits; otherwise a disk-read sync
              // writes out a draft and shows 'unsaved' on the tab.
              const fromUser = update.transactions.some(
                (tr) => tr.docChanged && !tr.annotation(externalDocSync),
              )
              if (fromUser) {
                changeRef.current(next)
                if (effectiveHistKey) {
                  debouncedSaveEditorHistory(effectiveHistKey, update.state)
                }
                // If the file currently edited is .vimrc, apply the latest config live
                if (label.endsWith('.vimrc') || label.endsWith('_vimrc') || ext === '.vimrc') {
                  loadAndApplyVimrc(next).catch(() => {})
                }
              }
            }
            // Live cursor position bound to and synced with the preview
            if (update.selectionSet || update.docChanged) {
              if (cursorRatioRef.current) {
                const pos = update.state.selection.main.head
                const line = update.state.doc.lineAt(pos)
                const totalLines = update.state.doc.lines
                const ratio = (line.number - 1) / Math.max(1, totalLines - 1)
                let text = line.text
                if (!text.trim() && line.number > 1) {
                  for (let prev = line.number - 1; prev >= Math.max(1, line.number - 5); prev--) {
                    const pl = update.state.doc.line(prev)
                    if (pl.text.trim()) {
                      text = pl.text
                      break
                    }
                  }
                }
                cursorRatioRef.current(ratio, {
                  lineNumber: line.number,
                  lineText: text,
                  totalLines,
                })
              }
            }
            // Listen for block expand actions, injecting a waterfall-level smooth reveal and downward-shift animation into the newly shown code rows
            for (const tr of update.transactions) {
              for (const effect of tr.effects) {
                if (effect.is(unfoldEffect)) {
                  const { from, to } = effect.value
                  requestAnimationFrame(() => {
                    const view = viewRef.current
                    if (!view) return
                    const startLine = view.state.doc.lineAt(from).number
                    const endLine = view.state.doc.lineAt(to).number
                    for (let l = startLine + 1; l <= Math.min(endLine, startLine + 35); l++) {
                      try {
                        const line = view.state.doc.line(l)
                        const dom = view.domAtPos(line.from)
                        const el = ((dom.node.nodeType === 1 ? dom.node : dom.node.parentElement) as HTMLElement | null)?.closest?.('.cm-line') as HTMLElement | null
                        if (el) {
                          el.animate(
                            [
                              { opacity: 0, transform: 'translateY(-6px)' },
                              { opacity: 1, transform: 'translateY(0)' },
                            ],
                            {
                              duration: 220,
                              delay: Math.min((l - startLine - 1) * 12, 100),
                              easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
                              fill: 'both',
                            },
                          )
                        }
                      } catch {
                        // Silently skip row nodes outside the viewport
                      }
                    }
                  })
                }
              }
            }
          }),
        ]

    const initState = createRestoredEditorState(valueRef.current, editorExtensions, savedHistory)

    const view = new EditorView({
      parent: hostRef.current ?? undefined,
      state: initState,
    })
    viewRef.current = view
    view.focus()
    // ':' in the editor goes to the global command bar (the only command input); '/' search hints remain the native panel
    installVimPromptBridge(view)

    /*
     * IME auto-switch (see lib/imeSwitch): follows Vim mode changes — entering
     * normal/visual mode switches back to English direct input, returning to insert mode
     * restores the original IME. The listener attaches to this editor's cm adapter; when
     * Vim is turned on midway (compartment reconfigure), the cm may be the later-built
     * one, so it is re-recognized on every toggle.
     */
    type VimCm = {
      on?: (event: string, fn: (ev?: unknown) => void) => void
      off?: (event: string, fn: (ev?: unknown) => void) => void
      state?: { vim?: { insertMode?: boolean } }
    }
    let imeCm: VimCm | null = null
    const imeModeHandler = (rawEv?: unknown) => {
      const ev = rawEv as { mode?: string } | undefined
      const mode = ev?.mode
      // IME auto-switch: normal/visual mode switches to English direct input, insert mode restores the original IME (lib/imeSwitch).
      // Note: **never dispatch here** — the mode event fires mid CM update; a nested dispatch would crash the plugin
      // (hard-won lesson, see the note in lib/imeSwitch)
      const typing = mode
        ? mode === 'insert' || mode === 'replace'
        : !!imeCm?.state?.vim?.insertMode
      onVimModeChanged(typing)
    }
    const attachImeModeListener = () => {
      const cm = (viewRef.current as unknown as { cm?: VimCm } | null)?.cm ?? null
      if (!cm || typeof cm.on !== 'function' || cm === imeCm) return
      if (imeCm && typeof imeCm.off === 'function') {
        try {
          imeCm.off('vim-mode-change', imeModeHandler)
        } catch {
          // Safe fallback
        }
      }
      imeCm = cm
      try {
        cm.on('vim-mode-change', imeModeHandler)
      } catch {
        // Safe fallback
      }
    }
    attachImeModeListener()
    /*
     * 'Reveal source': select that source section and scroll it into view. The user may
     * start typing right after; the cursor should land on the section he wants to edit
     * (claim rules, see the revealRef note above).
     */
    if (reveal) {
      const len = view.state.doc.length
      const from = Math.max(0, Math.min(reveal.start, len))
      const to = Math.max(from, Math.min(reveal.end, len))
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true })
      view.focus()
    }
    // Enhance Vim paging scroll with a smooth transition animation (Ctrl+U / Ctrl+D / Ctrl+F / Ctrl+B)
    const patchSmoothVimScroll = (v: EditorView) => {
      const cm = (v as any).cm
      if (cm && !cm.__smoothScrollPatched) {
        cm.__smoothScrollPatched = true
        let smoothTimer: number | null = null

        // Suppress the instant synchronous scrollIntoView jump during smooth paging
        const origScrollIntoView = cm.scrollIntoView?.bind(cm)
        cm.scrollIntoView = (pos?: any, margin?: any) => {
          if (cm.__isSmoothScrolling) {
            return
          }
          origScrollIntoView?.(pos, margin)
        }

        const origScrollTo = cm.scrollTo?.bind(cm)
        cm.scrollTo = (x: number | null, y: number | null) => {
          const scroller = v.scrollDOM
          if (!scroller) {
            origScrollTo?.(x, y)
            return
          }

          if (y != null) {
            cm.__isSmoothScrolling = true
            if (smoothTimer !== null) window.clearTimeout(smoothTimer)
            smoothTimer = window.setTimeout(() => {
              cm.__isSmoothScrolling = false
              smoothTimer = null
            }, 300)

            const startY = scroller.scrollTop
            const diff = y - startY
            if (Math.abs(diff) > 2) {
              const startTime = performance.now()
              const duration = 240
              const animStep = (now: number) => {
                const elapsed = now - startTime
                const progress = Math.min(elapsed / duration, 1)
                // cubic-bezier easeOut: 1 - (1 - progress)^3
                const ease = 1 - Math.pow(1 - progress, 3)
                scroller.scrollTop = startY + diff * ease
                if (progress < 1) {
                  requestAnimationFrame(animStep)
                }
              }
              requestAnimationFrame(animStep)
            } else {
              scroller.scrollTop = y
            }
          }

          if (x != null) {
            scroller.scrollLeft = x
          }
        }
      }
    }

    patchSmoothVimScroll(view)

    // Register the app-level Vim colon command and mount the current editor's action bridge
    // Wrap by default (see wrapComp in the protocol); Vim j/k follow screen lines: gj/gk
    let isWrapped = true
    registerVimExCommands()
    /**
     * Wrap state and Vim j/k are bound together: when wrapping, 'next line' = next screen
     * line (gj/gk); when not wrapping, back to real line numbers. Mount and :wrap /
     * :nowrap share this copy, avoiding writing it twice in two places.
     */
    const mapVimWrapKeys = (enable: boolean) => {
      if (!isVimEnabled()) return
      if (enable) {
        Vim.noremap('j', 'gj', 'normal')
        Vim.noremap('k', 'gk', 'normal')
        Vim.noremap('j', 'gj', 'visual')
        Vim.noremap('k', 'gk', 'visual')
      } else {
        try {
          Vim.unmap('j', 'normal')
          Vim.unmap('k', 'normal')
          Vim.unmap('j', 'visual')
          Vim.unmap('k', 'visual')
        } catch {}
      }
    }
    // Wrap by default: attach gj/gk first; when the user enables Vim it also 'follows screen lines'
    mapVimWrapKeys(true)

    setVimEditorBridge({
      getView: () => viewRef.current,
      onSave: (force) => bridgeActionsRef.current.onCustomSave?.(force),
      onSync: (force) => runSyncRef.current(force),
      onClose: (force) => bridgeActionsRef.current.onCloseTab?.(force),
      onCloseOthers: (force, opts) => bridgeActionsRef.current.onCloseOtherTabs?.(force, opts),
      onNewTab: () => bridgeActionsRef.current.onNewTab?.(),
      onSplit: (direction) => bridgeActionsRef.current.onSplitView?.(direction),
      onSetWrap: (enable) => {
        isWrapped = enable
        const v = viewRef.current
        if (v) {
          v.dispatch({
            effects: wrapComp.reconfigure(enable ? EditorView.lineWrapping : []),
          })
          mapVimWrapKeys(enable)
        }
      },
      isWrapEnabled: () => isWrapped,
    })

    // If Vim is already on at initial mount, load and execute ~/.vimrc immediately
    if (isVimEnabled()) {
      patchSmoothVimScroll(view)
      loadAndApplyVimrc().catch(() => {})
    }

    const unsubVim = subscribeVimEnabled((enabled) => {
      setVimActive(enabled)
      const v = viewRef.current
      if (!v) return
      v.dispatch({
        effects: vimComp.reconfigure(getVimExtensions(enabled)),
      })
      if (enabled) {
        patchSmoothVimScroll(v)
        loadAndApplyVimrc().catch(() => {})
      }
      // When Vim turns on midway, the cm is the later-built one: re-recognize the IME listener
      attachImeModeListener()
    })

    return () => {
      if (effectiveHistKey) {
        flushEditorHistory(effectiveHistKey)
      }
      if (imeCm && typeof imeCm.off === 'function') {
        try {
          imeCm.off('vim-mode-change', imeModeHandler)
        } catch {
          // Safe fallback
        }
      }
      if (isWrapped && isVimEnabled()) {
        try {
          Vim.unmap('j', 'normal')
          Vim.unmap('k', 'normal')
          Vim.unmap('j', 'visual')
          Vim.unmap('k', 'visual')
        } catch {
          // Fallback
        }
      }
      setVimEditorBridge(null)
      unsubVim()
      view.destroy()
      viewRef.current = null
    }
    // value / onChange / placeholder all go through refs or initial values: this effect runs only once in its lifetime
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Listen for the live reveal broadcast (supports jumping again for already mounted instances)
  useEffect(() => {
    return subscribeSourceReveal((key, rev) => {
      if (revealKey && key === revealKey && viewRef.current) {
        const view = viewRef.current
        const len = view.state.doc.length
        const from = Math.max(0, Math.min(rev.start, len))
        const to = Math.max(from, Math.min(rev.end, len))
        view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true })
        view.focus()
      }
    })
  }, [revealKey])

  // External change (draft discarded, external file swapped): replace the whole text only when it mismatches the editor's current content.
  // A difference of CRLF / LF alone does not count as a mismatch: CodeMirror is internally LF already; replaying it would pollute the undo stack,
  // and be mistaken for user input by updateListener (see externalDocSync).
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (sameEditorText(value, view.state.doc.toString())) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: externalDocSync.of(true),
    })
  }, [value])

  // Read-only: go through a compartment reconfigure, no instance rebuild
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: readOnlyComp.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
    })
  }, [readOnly])

  // Language: loaded by extension (async — language parsers are local on-demand ESM packages)
  useEffect(() => {
    let alive = true
    void languageExtensions(ext).then((extensions) => {
      if (!alive) return
      viewRef.current?.dispatch({ effects: langComp.reconfigure(extensions) })
    })
    return () => {
      alive = false
    }
  }, [ext])

  // Font-size factor: written directly on the root element, shared with the preview setting
  useEffect(() => {
    const view = viewRef.current
    if (view) view.dom.style.fontSize = Math.round(14.04 * scale * 10) / 10 + 'px'
  }, [scale])

  const [zoomPct, setZoomPct] = useState(() => Math.round((scale ?? 1) * 100))
  const [zoomHud, setZoomHud] = useState(false)
  const zoomTimer = useRef<number | null>(null)

  useEffect(() => {
    setZoomPct(Math.round((scale ?? 1) * 100))
  }, [scale])

  // Ctrl + wheel adjusts the edit-mode source font size
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 3 : 100
      const notches = Math.max(-3, Math.min(3, -e.deltaY / unit))
      if (!notches) return
      const prev = getAppearance().editorScale
      const next = clampEditorScale(prev * SCALE_ZOOM_STEP ** notches)
      if (next !== prev) {
        setAppearance({ ...getAppearance(), editorScale: next })
      }
      setZoomPct(Math.round(next * 100))
      setZoomHud(true)
      if (zoomTimer.current !== null) window.clearTimeout(zoomTimer.current)
      zoomTimer.current = window.setTimeout(() => {
        zoomTimer.current = null
        setZoomHud(false)
      }, SCALE_HUD_MS)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      if (zoomTimer.current !== null) window.clearTimeout(zoomTimer.current)
    }
  }, [])

  const chars = countSourceWords(value)

  return (
    <div className="print-flat relative flex min-h-0 flex-1 flex-col bg-card moji-tab-transition">
      {/*         Word count, VIM indicator, and save status: absolutely pinned to **its own row at         the editor bottom** (was top-right; moved below per user convention 2026-11-14). The         editor's cm-content bottom padding of 24px leaves exactly this row — when the body         scrolls to the bottom, the last line stays above it, never covered. Save status         moved together with the word count — the two are the same reading ('how big this doc         is now, and saved or not'), harder to find when split apart. Edit mode counts source         characters, not the rendered visible word count.       */}
      <div
        title={label}
        className="no-print pointer-events-none absolute inset-x-0 bottom-0 z-20 flex h-6 items-center justify-end gap-1.5 border-t border-line/40 bg-card/85 px-3 text-[11px] text-ink-faint backdrop-blur-xs select-none"
      >
        {canFormat && (
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void handleFormat()}
            disabled={formatting}
            title={t('Format source (Shift+Alt+F)')}
            className="pointer-events-auto mr-auto flex h-[18px] items-center gap-1 rounded border border-line/60 bg-paper/60 px-1.5 text-[10.5px] text-ink-soft transition hover:border-line-strong hover:bg-line/30 hover:text-ink disabled:opacity-50"
          >
            {formatting ? <Loader2 size={10} className="animate-spin" /> : <AlignLeft size={10} />}
            {formatting ? t('Formatting…') : t('Format')}
          </button>
        )}
        {formatNote && (
          <span className={formatNote.tone === 'warn' ? 'mr-1 text-warn-deep' : 'mr-1 text-ink-faint'}>
            {t(formatNote.text)}
          </span>
        )}
        {onSync && (
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void runSync(false)}
            disabled={syncing}
            title={t('Reload current file from disk (:sync; :sync! discards unsaved changes)')}
            aria-label={t('Sync current file')}
            className="pointer-events-auto flex h-[18px] items-center gap-1 rounded border border-line/60 bg-paper/60 px-1.5 text-[10.5px] text-ink-soft transition hover:border-line-strong hover:bg-line/30 hover:text-ink disabled:opacity-50"
          >
            {syncing ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
            {syncing ? t('Syncing…') : t('Sync')}
          </button>
        )}
        {vimActive && (
          <>
            <span className="font-mono text-[11px] font-bold text-seal select-none">VIM</span>
            <span className="h-3 w-px bg-line-strong/60" />
          </>
        )}
        <span className="tabular-nums">{t('{0} characters', chars)}</span>
        <span className="h-3 w-px bg-line-strong/60" />
        <span
          className={STATE_TONE[state]}
          title={state === 'error' ? error : t(STATE_TEXT[state])}
        >
          {t(STATE_TEXT[state])}
        </span>
      </div>

      {/*
        Body padding goes through .cm-content (see editorTheme): top/bottom and left/right share the same scale.
        The floating button row in the top-right may overlap the first line — it is transparent and takes no layout space.
      */}
      <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden" />
      {/* Font-size ratio hint at the bottom-right (one layer above the status bar; keep it from overlapping) */}
      <div
        aria-hidden={!zoomHud}
        className={
          'pointer-events-none absolute bottom-7 right-5 z-20 flex items-center gap-1.5 rounded-full border border-line-strong/80 bg-card/90 px-3 py-1 shadow-md backdrop-blur transition-opacity duration-200 select-none ' +
          (zoomHud ? 'opacity-100' : 'opacity-0')
        }
      >
        <span className="text-[13px] font-medium tabular-nums text-ink-strong">{zoomPct}%</span>
      </div>

    </div>
  )
}
