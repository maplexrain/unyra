/**
 * The **invocation channel** for the global command input bar (GlobalVimCommandBar), and
 * the **takeover bridge** for the editor Vim command line.
 *
 * Why this layer exists: there is now only one command input (the GlobalVimCommandBar
 * mounted on App) — pressing `:` in an edit page or Shift+: in a non-edit page summons
 * it. But the command bar is a React component while `:` has two summoners (the window
 * keyboard listener and the vim extension in the editor), which can't reach component
 * state — so this goes over the same module-level line as agentFocus / explorerFocus.
 *
 * The editor half (installVimPromptBridge): after @replit/codemirror-vim receives `:`,
 * its showPrompt calls `cm.openDialog(template, callback, options)` to open its own
 * `.cm-vim-panel`. Here we **override the instance method on the view** to take over
 * this step (the `/` search prompt still falls back to the native panel):
 * - Enter: hand the text back to vim's callback → processCommand → the Ex commands we
 *   registered run (execution and cleanup are self-contained; the command bar doesn't
 *   run them twice);
 * - Cancel (Esc / backspace on empty input): reuse vim's own onKeyDown to go through its
 *   Esc branch (pushInput + clearInputState + close panel + focus back to editor),
 *   leaving no stuck command-line state.
 */
import type { EditorView } from '@codemirror/view'
import { findSearchMatches } from './browseVimSearch'

/** Parameters carried when summoning the command bar */
export interface CommandBarOpenOpts {
  /** Mode marker: ':' command mode, '/' forward search, '?' reverse search */
  mode?: ':' | '/' | '?'
  /** Prefilled command text (used when the vim prompt carries a value: visual mode's '<,'>, repeat prefix) */
  prefill?: string
  /**
   * Present = the editor Vim command line is waiting for input (the command bar is in
   * 'prompt mode'): on Enter the command bar **doesn't run it itself**; the final text
   * goes back to it (input: string = run, undefined = cancel).
   */
  onFinish?: (input?: string) => void
  /** Live input sync callback: real-time highlight and scroll positioning for incremental search (incsearch) on each keypress */
  onQueryChange?: (input: string) => void
}

let opener: ((opts?: CommandBarOpenOpts) => void) | null = null

/** Register the summon implementation (injected by GlobalVimCommandBar); pass null to unregister */
export function setGlobalCommandBarOpener(fn: ((opts?: CommandBarOpenOpts) => void) | null): void {
  opener = fn
}

/** Summon the global command bar; skip silently if nobody listens (in theory App's resident presence guarantees one) */
export function openGlobalCommandBar(opts?: CommandBarOpenOpts): void {
  opener?.(opts)
}

/** Detect whether the template is a colon command line or a search prompt */
function getPromptMode(template: unknown): ':' | '/' | '?' | null {
  const text =
    typeof (template as { textContent?: string } | null | undefined)?.textContent === 'string'
      ? (template as { textContent: string }).textContent.trim()
      : ''
  if (text.startsWith(':')) return ':'
  if (text.startsWith('/')) return '/'
  if (text.startsWith('?')) return '?'
  return null
}

/** Minimal event vimKeyFromEvent recognizes as Esc (e_stop only touches preventDefault / stopPropagation) */
function fakeEscapeEvent(): KeyboardEvent {
  const e = { key: 'Escape', preventDefault() {}, stopPropagation() {} }
  return e as unknown as KeyboardEvent
}

/** Search mode pinyin matching: extract the hanzi matched by pinyin in the document and combine them into an extended regex */
function expandPinyinForSearch(docText: string, input: string): string {
  const query = input.trim()
  if (!query) return input
  try {
    const spans = findSearchMatches(docText, query)
    const chineseTerms = Array.from(
      new Set(
        spans
          .map((s) => docText.slice(s.start, s.end))
          .filter((t) => /[\u4e00-\u9fa5]/.test(t))
      )
    )
    if (chineseTerms.length > 0) {
      const escaped = chineseTerms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      return '(?:' + [query, ...escaped].join('|') + ')'
    }
  } catch {
    // Fall back to the original input
  }
  return input
}

/**
 * Install the command-line takeover bridge on the editor's view. Skip if already
 * installed (idempotent); exit quietly too when the view has no vim adapter instance
 * (no vim() extension mounted).
 */
export function installVimPromptBridge(view: EditorView): void {
  const cm = (view as unknown as { cm?: Record<string, unknown> }).cm
  if (!cm || typeof cm.openDialog !== 'function') return
  const slot = cm as { openDialog?: unknown; __mojiPromptBridge?: boolean }
  if (slot.__mojiPromptBridge) return
  const nativeOpenDialog = (cm.openDialog as (
    template: unknown,
    callback?: (input?: string) => void,
    options?: VimDialogOptions,
  ) => unknown).bind(cm)
  slot.__mojiPromptBridge = true
  slot.openDialog = (template: unknown, callback?: (input?: string) => void, options?: VimDialogOptions): unknown => {
    const promptMode = getPromptMode(template)
    // Non-Vim command or search prompts (e.g. certain confirmation dialogs) go through the native panel
    if (!promptMode) {
      return nativeOpenDialog(template, callback, options)
    }
    let done = false
    const finish = (input?: string): void => {
      if (done) return
      done = true
      if (typeof input === 'string' && callback) {
        let finalInput = input
        if (promptMode === '/' || promptMode === '?') {
          const docText = view.state.doc.toString()
          finalInput = expandPinyinForSearch(docText, input)
        }

        // Hand back to vim: processCommand runs our registered Ex commands or the search
        try {
          callback(finalInput)
        } catch {
          // vim itself falls back on bad input; we don't swallow the context here
        }
        try {
          view.focus()
        } catch {
          // If focus can't go back, let it go
        }
        return
      }
      // Cancel: reuse vim's own onKeyDown through the Esc branch (clear command-line state, close panel), then return focus to the editor
      try {
        options?.onKeyDown?.(fakeEscapeEvent(), '', () => {})
      } catch {
        // Same as above: the cancel path doesn't throw
      }
      try {
        view.focus()
      } catch {
        // Same as above
      }
    }

    // Live incremental search callback: notify Vim to highlight and scroll as the user input changes
    const onQueryChange = (input: string): void => {
      if (promptMode === '/' || promptMode === '?') {
        const docText = view.state.doc.toString()
        const expanded = expandPinyinForSearch(docText, input)
        try {
          const fakeEvt = { key: 'a', preventDefault() {}, stopPropagation() {} } as unknown as KeyboardEvent
          options?.onKeyUp?.(fakeEvt, expanded, () => {})
        } catch {
          // Tolerance for incremental sync
        }
      }
    }

    openGlobalCommandBar({
      mode: promptMode,
      prefill: typeof options?.value === 'string' ? options.value : '',
      onFinish: finish,
      onQueryChange,
    })
    // The native panel's close return value is unused inside vim
    return () => {}
  }
}

/** Options vim's showPrompt passes to openDialog (the fields this bridge uses) */
interface VimDialogOptions {
  value?: string
  onKeyDown?: (e: KeyboardEvent, input: string, close: (newVal?: string) => void) => boolean | void
  onKeyUp?: (e: KeyboardEvent, input: string, close: (newVal?: string) => void) => boolean | void
  onClose?: (dialog: unknown) => void
  bottom?: boolean
  selectValueOnOpen?: boolean
}
