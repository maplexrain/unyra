import { Vim, vim } from '@replit/codemirror-vim'
import { triggerShortcutAction } from './shortcuts'
import { foldCurrentScope, unfoldCurrentScope, foldAll, unfoldAll } from './cmFoldScope'
import { openVimPage } from './vimPage'
import { toggleEditorPreview, swapEditorPreview } from '../components/learn/editor/previewBus'
import { toggleAgentPanel, sendAgentMessage } from './agentFocus'
import { toggleExplorer } from './explorerFocus'
import { EditorView } from '@codemirror/view'
import { executeOpenTarget } from './vimOpenTargets'
import { normalizeWebInput } from '../learn/webUrl'
import { t } from '../i18n'

export interface SyncResult {
  ok: boolean
  message?: string
}

export interface VimEditorBridge {
  onSave?: (force?: boolean) => Promise<boolean | void> | boolean | void
  /**
   * Manually realign the current file with disk (re-read from disk).
   * By default unsaved drafts are not overwritten: returns ok:false when there is a draft; only :sync!
   * may discard the draft.
   */
  onSync?: (force?: boolean) => Promise<SyncResult> | SyncResult
  onClose?: (force?: boolean) => void
  /** opts.skipDirty: tabs with unsaved changes are closed no (skipped), rather than interrupting with a confirmation */
  onCloseOthers?: (force?: boolean, opts?: { skipDirty?: boolean }) => void
  onNewTab?: () => void
  onNextTab?: () => void
  onPrevTab?: () => void
  onSplit?: (direction: 'horizontal' | 'vertical') => void
  onReload?: () => void
  getView?: () => EditorView | null
  onSetWrap?: (enable: boolean) => void
  isWrapEnabled?: () => boolean
}

export interface GlobalTabOperations {
  closeTab?: (force?: boolean) => void
  /** opts.skipDirty: tabs with unsaved changes are closed no (skipped), rather than interrupting with a confirmation */
  closeOtherTabs?: (force?: boolean, opts?: { skipDirty?: boolean }) => void
  openTab?: (ref: import('../learn/types').TabRef) => void
  openTerminalTab?: (shell?: import('../learn/types/tabs').ShellKind) => void
  newTab?: () => void
  nextTab?: () => void
  prevTab?: () => void
  setPure?: (pure: boolean) => void
  isPure?: () => boolean
  togglePure?: () => void
  openWebTab?: (url: string) => void
  switchToEdit?: () => { success: boolean; message?: string }
  switchToView?: () => { success: boolean; message?: string }
  markSelection?: () => { success: boolean; message?: string }
  commentSelection?: () => { success: boolean; message?: string }
  knowSelection?: () => { success: boolean; message?: string }
  studySelection?: () => { success: boolean; message?: string }
  askSelection?: (query?: string) => { success: boolean; message?: string }
}

let activeBridge: VimEditorBridge | null = null
let globalTabOps: GlobalTabOperations | null = null

/**
 * Register the currently active editor bridge object (provides direct save, close, split support)
 */
export function setVimEditorBridge(bridge: VimEditorBridge | null): void {
  activeBridge = bridge
}

export function getVimEditorBridge(): VimEditorBridge | null {
  return activeBridge
}

/**
 * Register the workspace's global Tab operation interface (for dispatch by non-editing pages such as structure view, mind map)
 */
export function setGlobalTabOperations(ops: GlobalTabOperations | null): void {
  globalTabOps = ops
}

export function getGlobalTabOperations(): GlobalTabOperations | null {
  return globalTabOps
}

/**
 * Auto-correct scroll so the caret line sits near the vertical middle of the view (CodeMirror scrollIntoView center)
 */
export function scrollCursorToCenter(view?: EditorView | null): boolean {
  if (!view) return false
  try {
    const pos = view.state?.selection?.main?.head ?? 0
    if (typeof EditorView.scrollIntoView === 'function') {
      view.dispatch({
        effects: EditorView.scrollIntoView(pos, { y: 'center' }),
      })
      return true
    }
    return false
  } catch {
    return false
  }
}

/** Show a Vim-style confirmation/notice notification */
function showVimNotice(cm: any, message: string): void {
  // Safety: a fallback guard for currentNotificationClose, fully preventing a .remove() error when dialog is empty
  if (cm?.state && typeof cm.state.currentNotificationClose === 'function') {
    const origClose = cm.state.currentNotificationClose
    cm.state.currentNotificationClose = () => {
      try {
        origClose()
      } catch {
        // Suppress safely
      }
    }
  }

  if (typeof cm?.openNotification === 'function') {
    try {
      // CodeMirror Vim's openNotification requires template to be a Node / HTMLElement (it runs appendChild internally)
      const el = document.createElement('span')
      el.textContent = message
      cm.openNotification(el, { bottom: true, duration: 2500 })
    } catch {
      // Fault tolerance
    }
  }
}

/** Helper to detect whether a command carries the forced-exclamation modifier (e.g. :q!, :w!) */
function isForceCommand(params: any): boolean {
  if (!params) return false
  const arg = params.argString?.trim() || ''
  const inp = params.input || ''
  return arg.startsWith('!') || inp.includes('!')
}

let registered = false

/**
 * Register the Vim command modes (Ex colon commands) deeply matched to this application:
 * - :w / :write -> save the current document/source (:w! force-save)
 * - :q / :quit -> close the current tab (:q! force-close without confirmation)
 * - :wq / :x / :xit -> save and close the current tab
 * - :tabnew / :tabe / :tabedit -> open a new tab
 * - :tabclose / :tabc -> close the current tab (:tabc! force-close)
 * - :tabonly / :tabo -> close other tabs (:tabo! force-close the others)
 * - :tabnext / :tabn / :bnext / :bn -> switch to the next tab
 * - :tabprev / :tabp / :bprev / :bp -> switch to the previous tab
 * - :split / :sp / :vsplit / :vs -> open the split live preview (same as :preview)
 * - :only -> keep only the current split
 * - :bdelete / :bd -> close the current buffer tab (:bd! force-close)
 * - :find -> open the find panel
 * - :replace -> open the replace panel
 * - :fold -> quickly fold the current code block (bound to Ctrl-)
 * - :unfold -> quickly unfold the current code block (bound to Ctrl=)
 * - :foldall -> fold all code blocks
 * - :unfoldall -> unfold all code blocks
 * - :help / :h -> show the common-command help tip
 */
/**
 * Optimize Vim copy: ensure every Vim copy (yank / y / yy) goes straight to the system clipboard
 */
export function setupVimSystemClipboard(): void {
  try {
    const rc = (Vim as any).getRegisterController?.()
    if (!rc || rc.__systemClipboardPatched) return
    rc.__systemClipboardPatched = true
    const origPushText = rc.pushText.bind(rc)
    rc.pushText = function (
      registerName: string | null | undefined,
      operator: string,
      text: string,
      linewise?: boolean,
      blockwise?: boolean,
    ) {
      origPushText(registerName, operator, text, linewise, blockwise)
      if (operator === 'yank' || !registerName || registerName === '"' || registerName === '+' || registerName === '*') {
        if (text && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(text).catch(() => {})
        }
      }
    }
  } catch {
    // Ignore exceptions
  }
}

/**
 * Mitigate the conflict between the system IME and Vim commands:
 * detect valid-character input to match Vim behavior; while composing in the IME, block physical
 * keyboard keys from firing Vim commands by mistake
 */
export function setupVimImeProtection(): void {
  try {
    const vimAny = Vim as any
    if (vimAny.vimKeyFromEvent && !vimAny.__imeProtectionPatched) {
      vimAny.__imeProtectionPatched = true
      const origVimKey = vimAny.vimKeyFromEvent.bind(vimAny)
      vimAny.vimKeyFromEvent = function (e: KeyboardEvent, vimState: unknown) {
        if (
          e.isComposing ||
          e.keyCode === 229 ||
          e.key === 'Process' ||
          e.key === 'Unidentified' ||
          e.key === 'Dead'
        ) {
          return ''
        }
        return origVimKey(e, vimState)
      }
    }

    // Also defend the codemirror-vim ViewPlugin keydown handler
    const ext = typeof vim === 'function' ? (vim() as any[]) : []
    const vp = ext.find((x) => x && x.domEventHandlers)
    if (vp?.domEventHandlers && !vp.domEventHandlers.__imePatched) {
      vp.domEventHandlers.__imePatched = true
      const origKeydown = vp.domEventHandlers.keydown
      vp.domEventHandlers.keydown = function (e: KeyboardEvent, view: any) {
        if (
          e.isComposing ||
          e.keyCode === 229 ||
          e.key === 'Process' ||
          e.key === 'Unidentified' ||
          e.key === 'Dead'
        ) {
          this.lastKeydown = 'Process'
          this.useNextTextInput = true
          return
        }
        return origKeydown.call(this, e, view)
      }
    }
  } catch {
    // Ignore exceptions
  }
}

export function registerVimExCommands(): void {
  setupVimSystemClipboard()
  setupVimImeProtection()
  if (registered) return
  registered = true

  // 1. :w / :write save the file
  Vim.defineEx('write', 'w', (cm, params) => {
    const force = isForceCommand(params)
    if (activeBridge?.onSave) {
      void activeBridge.onSave(force)
      showVimNotice(cm, t('[Saved]'))
      return
    }
    const ok = triggerShortcutAction('learn.save')
    showVimNotice(cm, ok ? t('[Saved]') : t('[Save failed]'))
  })

  // 2. :sync / :sync! manually sync with disk (re-read, not save)
  Vim.defineEx('sync', 'sync', (cm, params) => {
    const force = isForceCommand(params)
    if (!activeBridge?.onSync) {
      showVimNotice(cm, t('[Sync is not supported for the current file]'))
      return
    }
    void Promise.resolve(activeBridge.onSync(force))
      .then((res) => {
        showVimNotice(cm, res?.message ?? (res?.ok ? t('[Synced]') : t('[Not synced]')))
      })
      .catch(() => {
        showVimNotice(cm, t('[Sync failed]'))
      })
  })

  // 3. :q / :quit close the current tab (supports :q! force-quit)
  Vim.defineEx('quit', 'q', (_cm, params) => {
    const force = isForceCommand(params)
    if (globalTabOps?.closeTab) {
      globalTabOps.closeTab(force)
      return
    }
    if (activeBridge?.onClose) {
      activeBridge.onClose(force)
      return
    }
    triggerShortcutAction('learn.closeTab')
  })

  // 3. :wq save and close
  Vim.defineEx('wq', 'wq', (_cm, params) => {
    const force = isForceCommand(params)
    if (activeBridge?.onSave) {
      void activeBridge.onSave(force)
    } else {
      triggerShortcutAction('learn.save')
    }
    if (activeBridge?.onClose) {
      activeBridge.onClose(force)
    } else {
      triggerShortcutAction('learn.closeTab')
    }
  })

  // 4. :x / :xit save and close
  Vim.defineEx('xit', 'x', (_cm, params) => {
    const force = isForceCommand(params)
    if (activeBridge?.onSave) {
      void activeBridge.onSave(force)
    } else {
      triggerShortcutAction('learn.save')
    }
    if (activeBridge?.onClose) {
      activeBridge.onClose(force)
    } else {
      triggerShortcutAction('learn.closeTab')
    }
  })

  // 5. :tabnew / :tabedit / :tabe / :new open a blank file tab
  Vim.defineEx('tabedit', 'tabe', (cm) => {
    if (activeBridge?.onNewTab) {
      activeBridge.onNewTab()
      showVimNotice(cm, t('[New blank file]'))
      return
    }
    showVimNotice(cm, t('[New blank file]'))
  })
  Vim.defineEx('tabnew', 'tabnew', (cm) => {
    if (activeBridge?.onNewTab) {
      activeBridge.onNewTab()
      showVimNotice(cm, t('[New blank file]'))
      return
    }
    showVimNotice(cm, t('[New blank file]'))
  })
  Vim.defineEx('new', 'new', (cm) => {
    if (activeBridge?.onNewTab) {
      activeBridge.onNewTab()
      showVimNotice(cm, t('[New blank file]'))
      return
    }
    showVimNotice(cm, t('[New blank file]'))
  })

  // 6. :tabclose / :tabc close the tab (:tabc! force-close)
  Vim.defineEx('tabclose', 'tabc', (_cm, params) => {
    const force = isForceCommand(params)
    if (activeBridge?.onClose) {
      activeBridge.onClose(force)
      return
    }
    triggerShortcutAction('learn.closeTab')
  })

  // 7. :tabonly / :tabo close other tabs (without !, skips tabs with unsaved changes, no confirmation)
  Vim.defineEx('tabonly', 'tabo', (cm, params) => {
    const force = isForceCommand(params)
    const opts = force ? undefined : { skipDirty: true }
    if (globalTabOps?.closeOtherTabs) {
      globalTabOps.closeOtherTabs(force, opts)
      showVimNotice(cm, t('[Other tabs closed]'))
      return
    }
    if (activeBridge?.onCloseOthers) {
      activeBridge.onCloseOthers(force, opts)
      showVimNotice(cm, t('[Other tabs closed]'))
      return
    }
    showVimNotice(cm, t('[Close other tabs]'))
  })

  // 8. :tabnext / :tabn / :bnext / :bn next tab
  Vim.defineEx('tabnext', 'tabn', (cm) => {
    if (globalTabOps?.nextTab) {
      globalTabOps.nextTab()
      showVimNotice(cm, t('[Next tab]'))
      return
    }
    if (activeBridge?.onNextTab) {
      activeBridge.onNextTab()
      showVimNotice(cm, t('[Next tab]'))
    }
  })
  Vim.defineEx('bnext', 'bn', (cm) => {
    if (globalTabOps?.nextTab) {
      globalTabOps.nextTab()
      showVimNotice(cm, t('[Next tab]'))
      return
    }
    if (activeBridge?.onNextTab) {
      activeBridge.onNextTab()
      showVimNotice(cm, t('[Next tab]'))
    }
  })

  // 9. :tabprevious / :tabp / :bprev / :bp previous tab
  Vim.defineEx('tabprevious', 'tabp', (cm) => {
    if (globalTabOps?.prevTab) {
      globalTabOps.prevTab()
      showVimNotice(cm, t('[Previous tab]'))
      return
    }
    if (activeBridge?.onPrevTab) {
      activeBridge.onPrevTab()
      showVimNotice(cm, t('[Previous tab]'))
    }
  })
  Vim.defineEx('bprev', 'bp', (cm) => {
    if (globalTabOps?.prevTab) {
      globalTabOps.prevTab()
      showVimNotice(cm, t('[Previous tab]'))
      return
    }
    if (activeBridge?.onPrevTab) {
      activeBridge.onPrevTab()
      showVimNotice(cm, t('[Previous tab]'))
    }
  })

  // 10. :split / :sp horizontal split
  Vim.defineEx('split', 'sp', (cm) => {
    if (activeBridge?.onSplit) {
      activeBridge.onSplit('horizontal')
      showVimNotice(cm, t('[Horizontal split]'))
    }
  })

  // 11. :vsplit / :vs vertical split
  Vim.defineEx('vsplit', 'vs', (cm) => {
    if (activeBridge?.onSplit) {
      activeBridge.onSplit('vertical')
      showVimNotice(cm, t('[Vertical split]'))
    }
  })

  // 12. :only keep the editor column (collapse the split preview)
  Vim.defineEx('only', 'on', (cm) => {
    toggleEditorPreview(false)
    showVimNotice(cm, t('[Editor pane only]'))
  })

  // 13. :bdelete / :bd close the current buffer/tab
  Vim.defineEx('bdelete', 'bd', (_cm, params) => {
    const force = isForceCommand(params)
    if (activeBridge?.onClose) {
      activeBridge.onClose(force)
      return
    }
    triggerShortcutAction('learn.closeTab')
  })

  // 14. :vim / :cheat open the Vim command reference
  Vim.defineEx('vim', 'vim', (cm) => {
    openVimPage()
    showVimNotice(cm, t('[Opening Vim command reference]'))
  })
  Vim.defineEx('cheat', 'ch', (cm) => {
    openVimPage()
    showVimNotice(cm, t('[Opening Vim command reference]'))
  })

  // 15. :find find
  Vim.defineEx('find', 'find', () => {
    triggerShortcutAction('doc.find')
  })

  // 16. :replace replace
  Vim.defineEx('replace', 'replace', () => {
    triggerShortcutAction('doc.replace')
  })

  // 17. :fold fold the current code block (Ctrl-)
  Vim.defineEx('fold', 'fold', (cm) => {
    const view = activeBridge?.getView?.() || cm?.cm6
    if (view) {
      const ok = foldCurrentScope(view)
      showVimNotice(cm, ok ? t('[Code block folded]') : t('[No foldable code block]'))
    }
  })

  // 18. :unfold unfold the current code block (Ctrl=)
  Vim.defineEx('unfold', 'unfold', (cm) => {
    const view = activeBridge?.getView?.() || cm?.cm6
    if (view) {
      const ok = unfoldCurrentScope(view)
      showVimNotice(cm, ok ? t('[Code block unfolded]') : t('[No unfoldable code block]'))
    }
  })

  // 19. :foldall fold all
  Vim.defineEx('foldall', 'foldall', (cm) => {
    const view = activeBridge?.getView?.() || cm?.cm6
    if (view) {
      foldAll(view)
      showVimNotice(cm, t('[All code blocks folded]'))
    }
  })

  // 20. :unfoldall unfold all
  Vim.defineEx('unfoldall', 'unfoldall', (cm) => {
    const view = activeBridge?.getView?.() || cm?.cm6
    if (view) {
      unfoldAll(view)
      showVimNotice(cm, t('[All code blocks unfolded]'))
    }
  })

  // 21. :help help
  Vim.defineEx('help', 'h', (cm) => {
    showVimNotice(
      cm,
      t(':w Save | :q Close (:q! force quit) | :preview Preview | :resources Explorer | :tabo Close others | :cheat Command reference | Ctrl-/= Fold/unfold'),
    )
  })

  // 22. :preview / :prev toggle the built-in two-column live compare preview in the editing page; a switch argument swaps editor and preview positions
  Vim.defineEx('preview', 'prev', (cm, params) => {
    const arg = params?.argString?.trim().toLowerCase() || ''
    if (arg === 'switch') {
      swapEditorPreview()
      showVimNotice(cm, t('[Editor and preview swapped]'))
      return
    }
    toggleEditorPreview()
    showVimNotice(cm, t('[Split preview toggled]'))
  })

  // 23. :resources / :res toggle the left explorer slim bar ↔ full bar
  Vim.defineEx('resources', 'res', (cm) => {
    const expanded = toggleExplorer()
    showVimNotice(
      cm,
      expanded === null ? t('[No explorer available]') : expanded ? t('[Explorer expanded]') : t('[Explorer collapsed]'),
    )
  })

  // 23. :agent / :ag quickly toggle the mentor panel; an optional argument sends a message directly
  Vim.defineEx('agent', 'ag', (cm, params) => {
    const rawArg = params?.argString?.trim() || ''
    if (rawArg) {
      sendAgentMessage(rawArg)
      showVimNotice(cm, t('[Message sent to tutor: {0}]', rawArg.slice(0, 16)))
    } else {
      toggleAgentPanel()
    }
  })

  // 24. :center / :zz vertically center the caret line
  Vim.defineEx('center', 'ce', (cm) => {
    const view: EditorView | null = cm?.cm6 ?? activeBridge?.getView?.()
    if (view && scrollCursorToCenter(view)) {
      showVimNotice(cm, t('[Cursor line centered]'))
    }
  })
  Vim.defineEx('zz', 'zz', (cm) => {
    const view: EditorView | null = cm?.cm6 ?? activeBridge?.getView?.()
    if (view && scrollCursorToCenter(view)) {
      showVimNotice(cm, t('[Cursor line centered]'))
    }
  })

  // 24. :focus / :fo return focus to the editor (only editing pages have an editor; other pages have nothing to focus)
  Vim.defineEx('focus', 'fo', (cm) => {
    const view = activeBridge?.getView?.()
    if (view) {
      view.focus()
      showVimNotice(cm, t('[Focus returned to the editor]'))
      return
    }
    showVimNotice(cm, t('[No editor available]'))
  })

  // 25. :edit / :e switch to edit mode
  Vim.defineEx('edit', 'e', (cm) => {
    if (globalTabOps?.switchToEdit) {
      const res = globalTabOps.switchToEdit()
      if (res.message) showVimNotice(cm, res.message)
    }
  })

  // 25b. :view / :read / :browse / :noedit switch to browse mode
  const onView = (cm: any) => {
    if (globalTabOps?.switchToView) {
      const res = globalTabOps.switchToView()
      if (res.message) showVimNotice(cm, res.message)
    }
  }
  Vim.defineEx('view', 'vi', onView)
  Vim.defineEx('read', 'rea', onView)
  Vim.defineEx('browse', 'brow', onView)
  Vim.defineEx('noedit', 'noe', onView)

  // 25c. :wrap / :nowrap toggle auto-wrap on and off
  const onWrap = (cm: any) => {
    if (activeBridge?.onSetWrap) {
      activeBridge.onSetWrap(true)
      showVimNotice(cm, t('[Word wrap enabled]'))
    } else {
      showVimNotice(cm, t('[Word wrap setting is not supported in the current environment]'))
    }
  }
  const onNoWrap = (cm: any) => {
    if (activeBridge?.onSetWrap) {
      activeBridge.onSetWrap(false)
      showVimNotice(cm, t('[Word wrap disabled]'))
    } else {
      showVimNotice(cm, t('[Word wrap setting is not supported in the current environment]'))
    }
  }
  Vim.defineEx('wrap', 'wra', onWrap)
  Vim.defineEx('nowrap', 'now', onNoWrap)

  // 26. :browser / :web open the browser tab
  const onBrowser = (cm: any, params: any) => {
    const rawUrl = params?.argString?.trim() || ''
    const url = rawUrl ? normalizeWebInput(rawUrl) : ''
    if (globalTabOps?.openWebTab) {
      globalTabOps.openWebTab(url)
      showVimNotice(cm, url ? t('[Opened web page: {0}]', url.slice(0, 20)) : t('[Browser tab opened]'))
    }
  }
  Vim.defineEx('browser', 'brow', onBrowser)
  Vim.defineEx('web', 'web', onBrowser)

  // 27. :open / :o open the target
  Vim.defineEx('open', 'o', (cm, params) => {
    const arg = params?.argString?.trim() || ''
    const res = executeOpenTarget(arg)
    if (res.message) showVimNotice(cm, res.message)
  })

  // 30. Browse-mode selection-exclusive commands (:mark, :comment, :know, :study, :ask)
  Vim.defineEx('mark', 'mark', (cm) => {
    if (globalTabOps?.markSelection) {
      const res = globalTabOps.markSelection()
      if (res.message) showVimNotice(cm, res.message)
    }
  })
  Vim.defineEx('comment', 'comment', (cm) => {
    if (globalTabOps?.commentSelection) {
      const res = globalTabOps.commentSelection()
      if (res.message) showVimNotice(cm, res.message)
    }
  })
  Vim.defineEx('know', 'know', (cm) => {
    if (globalTabOps?.knowSelection) {
      const res = globalTabOps.knowSelection()
      if (res.message) showVimNotice(cm, res.message)
    }
  })
  Vim.defineEx('study', 'study', (cm) => {
    if (globalTabOps?.studySelection) {
      const res = globalTabOps.studySelection()
      if (res.message) showVimNotice(cm, res.message)
    }
  })
  Vim.defineEx('ask', 'ask', (cm, params) => {
    const q = params?.argString?.trim() || ''
    if (globalTabOps?.askSelection) {
      const res = globalTabOps.askSelection(q)
      if (res.message) showVimNotice(cm, res.message)
    }
  })

  // 31. Vim normal-mode keys: zz, z. auto-correct scroll so the caret line sits near the vertical middle
  try {
    Vim.noremap('zz', ':center<CR>', 'normal')
    Vim.noremap('z.', ':center<CR>', 'normal')
  } catch {
    // Fault tolerance
  }
}

export { executeVimCommand } from './vimExecutor'
